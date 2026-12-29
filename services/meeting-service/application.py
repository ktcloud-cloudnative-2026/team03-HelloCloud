import asyncio
from contextlib import asynccontextmanager
from datetime import timedelta
import logging
import os
from urllib.parse import quote
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from aiohttp import ClientTimeout
import httpx
import jwt
from livekit import api
from psycopg import AsyncConnection, OperationalError
from psycopg.rows import dict_row
from pydantic import BaseModel, Field
from redis.asyncio import Redis


class CreateMeeting(BaseModel):
    orgId: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    title: str = Field(min_length=1, max_length=120)


def room_name(meeting_id: UUID) -> str:
    return f"idcn-{meeting_id}"


def recording_key(name: str) -> str:
    return f"meeting-audio/{name}.ogg"


def grants(meeting_id: UUID) -> api.VideoGrants:
    return api.VideoGrants(
        room_join=True, room=room_name(meeting_id), can_publish=True, can_subscribe=True,
        can_publish_sources=["camera", "microphone", "screen_share", "screen_share_audio"],
    )


async def connect_startup_database():
    for attempt in range(1, 13):
        try:
            return await AsyncConnection.connect(
                os.environ["DB_URL"], row_factory=dict_row, connect_timeout=5,
            )
        except OperationalError as error:
            # libpq can report authentication failure without a SQLSTATE during connect.
            if (
                attempt == 12
                or error.sqlstate not in (None, "57P03")
                or "authentication failed" in str(error).lower()
            ):
                raise
            logging.getLogger(__name__).warning(
                "PostgreSQL unavailable during startup (%s, SQLSTATE %s, attempt %d/12), retrying in 5s",
                type(error).__name__, error.sqlstate or "unavailable", attempt,
            )
            await asyncio.sleep(5)


@asynccontextmanager
async def database():
    async with await AsyncConnection.connect(os.environ["DB_URL"], row_factory=dict_row) as connection:
        yield connection


@asynccontextmanager
async def lifespan(app):
    issuer = os.environ["OIDC_ISSUER_URI"]
    app.state.issuer = issuer
    app.state.keys = jwt.PyJWKClient(
        issuer + "/protocol/openid-connect/certs", timeout=2,
        headers={"User-Agent": "idcn-meeting-service"},
    )
    app.state.redis = Redis.from_url(os.environ["REDIS_URL"]) if os.getenv("REDIS_URL") else None
    async with httpx.AsyncClient(timeout=1.0) as client:
        app.state.http = client
        async with await connect_startup_database() as connection:
            await connection.execute("select pg_advisory_xact_lock(29523)")
            await connection.execute("""
                create table if not exists meetings (
                    id uuid primary key, org_id bigint not null, title varchar(120) not null,
                    creator varchar(64) not null, created_at timestamptz not null default now(),
                    ended_at timestamptz, room_created boolean not null default false,
                    transcript_status varchar(12), transcript text
                );
                alter table meetings add column if not exists transcript_attempts integer not null default 0;
                alter table meetings add column if not exists transcript_queued_at timestamptz;
                create index if not exists meetings_org on meetings (org_id, created_at desc);
                create table if not exists meeting_participants (
                    meeting_id uuid references meetings(id) on delete cascade,
                    user_id varchar(64), primary key (meeting_id, user_id)
                );
            """)
        recovery = asyncio.create_task(recover_pending_transcripts()) if app.state.redis else None
        membership_monitor = (
            asyncio.create_task(monitor_membership()) if os.getenv("MEETING_MEMBERSHIP_TOKEN") else None
        )
        try:
            yield
        finally:
            if membership_monitor:
                membership_monitor.cancel()
                await asyncio.gather(membership_monitor, return_exceptions=True)
            if recovery:
                recovery.cancel()
                try:
                    await recovery
                except asyncio.CancelledError:
                    pass
    if app.state.redis:
        await app.state.redis.aclose()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
bearer = HTTPBearer(auto_error=False)


async def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
    if credentials is None:
        raise HTTPException(401, "로그인이 필요합니다.")
    token = credentials.credentials
    try:
        key = await asyncio.to_thread(app.state.keys.get_signing_key_from_jwt, token)
        claims = jwt.decode(token, key.key, algorithms=["RS256"], issuer=app.state.issuer,
                            options={"verify_aud": False, "require": ["sub", "exp"]})
    except jwt.PyJWTError as error:
        raise HTTPException(401, "로그인 토큰이 올바르지 않습니다.") from error
    allowed = os.getenv("OIDC_ALLOWED_CLIENTS", "hellocloud-web").split(",")
    if claims.get("azp") not in allowed:
        raise HTTPException(401, "로그인 토큰이 올바르지 않습니다.")
    return claims["sub"], token


async def require_member(org_id, user):
    root = os.getenv("USER_SERVICE_URL", "http://user-service")
    address = f"{root}/internal/users/orgs/{org_id}/members/{quote(user[0], safe='')}"
    try:
        response = await app.state.http.get(address, headers={"Authorization": "Bearer " + user[1]})
        if response.status_code == 401:
            raise HTTPException(401, "다시 로그인해 주세요.")
        response.raise_for_status()
        membership = response.json()
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(503, "조직 소속을 확인할 수 없습니다.") from error
    if membership.get("member") is not True:
        raise HTTPException(403, "조직 회원만 회의를 이용할 수 있습니다.")
    return membership.get("role")


async def find(connection, meeting_id, lock=False):
    where = "select * from meetings where id = %s"
    result = await connection.execute(where + (" for update" if lock else ""), (meeting_id,))
    meeting = await result.fetchone()
    if meeting is None:
        raise HTTPException(404, "회의를 찾을 수 없습니다.")
    return meeting


def public(meeting):
    return {
        "id": str(meeting["id"]), "orgId": str(meeting["org_id"]), "title": meeting["title"],
        "createdBy": meeting["creator"], "createdAt": meeting["created_at"], "endedAt": meeting["ended_at"],
    }


def livekit_config():
    names = ("LIVEKIT_API_URL", "LIVEKIT_PUBLIC_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET")
    settings = [os.getenv(name) for name in names]
    pair = os.getenv("LIVEKIT_KEY_PAIR")
    # LIVEKIT_KEYS가 여러 줄이면 서명에 사용할 키를 임의로 고르지 않는다.
    if pair and not any(settings[2:]) and len(pair.splitlines()) == 1:
        key, _, secret = pair.partition(":")
        settings[2:] = [key.strip(), secret.strip()]
    if not all(settings):
        raise HTTPException(503, "화상회의 서버 연결을 준비 중입니다.")
    return settings


async def active_member(org_id, identity):
    token = os.getenv("MEETING_MEMBERSHIP_TOKEN")
    if not token:
        raise HTTPException(503, "회의 권한 확인 설정이 필요합니다.")
    root = os.getenv("USER_SERVICE_URL", "http://user-service")
    path = f"/internal/users/orgs/{org_id}/meeting-members/{quote(identity, safe='')}"
    response = await app.state.http.get(root + path, headers={"X-Meeting-Token": token})
    response.raise_for_status()
    result = response.json()
    if not isinstance(result.get("member"), bool):
        raise ValueError("Invalid membership response")
    return result["member"]


@app.get("/internal/meetings/admit/{signal_path:path}")
async def admit(request: Request, signal_path: str):
    if signal_path.split("/", 1)[0] != "rtc":
        raise HTTPException(404)
    header = request.headers.get("authorization", "")
    query_tokens = request.query_params.getlist("access_token")
    authorization = request.headers.getlist("authorization")
    if len(query_tokens) > 1 or len(authorization) > 1:
        raise HTTPException(401, "회의 입장권이 올바르지 않습니다.")
    query_token = query_tokens[0] if query_tokens else ""
    header_token = header[7:] if header.lower().startswith("bearer ") else ""
    if header and (not header_token or (query_token and query_token != header_token)):
        raise HTTPException(401, "회의 입장권이 올바르지 않습니다.")
    token = header_token or query_token
    _, _, key, secret = livekit_config()
    try:
        claims = api.TokenVerifier(key, secret).verify(token or "")
        grant = claims.video
        if not claims.identity or not grant or not grant.room_join or not grant.room.startswith("idcn-"):
            raise ValueError("Invalid room grant")
        meeting_id = UUID(grant.room[5:])
        if room_name(meeting_id) != grant.room:
            raise ValueError("Invalid room name")
    except (jwt.PyJWTError, ValueError, TypeError, AttributeError) as error:
        raise HTTPException(401, "회의 입장권이 올바르지 않습니다.") from error
    async with database() as connection:
        meeting = await find(connection, meeting_id)
    try:
        if meeting["ended_at"] or not await active_member(meeting["org_id"], claims.identity):
            raise HTTPException(403, "회의 접근 권한이 없습니다.")
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(503, "조직 소속을 확인할 수 없습니다.") from error
    return Response(status_code=200)


async def evict_removed_members():
    address, _, key, secret = livekit_config()
    async with database() as connection:
        rows = await connection.execute("select id, org_id from meetings where room_created and ended_at is null")
        organizations = {room_name(row["id"]): row["org_id"] for row in await rows.fetchall()}
    if not organizations:
        return
    async with api.LiveKitAPI(address, key, secret, timeout=ClientTimeout(total=3)) as livekit:
        rooms = await livekit.room.list_rooms(api.ListRoomsRequest(names=list(organizations)))
        for room in rooms.rooms:
            try:
                participants = await livekit.room.list_participants(api.ListParticipantsRequest(room=room.name))
            except (api.TwirpError, TimeoutError):
                logging.getLogger(__name__).warning("Unable to list meeting participants", exc_info=True)
                continue
            for participant in participants.participants:
                if participant.kind != participant.STANDARD:
                    continue
                try:
                    if not await active_member(organizations[room.name], participant.identity):
                        await livekit.room.remove_participant(api.RoomParticipantIdentity(
                            room=room.name, identity=participant.identity,
                        ))
                except (httpx.HTTPError, ValueError, api.TwirpError, TimeoutError):
                    logging.getLogger(__name__).warning("Meeting membership reconciliation failed", exc_info=True)

async def monitor_membership():
    while True:
        try:
            await evict_removed_members()
        except Exception:
            logging.getLogger(__name__).exception("Meeting membership monitor failed")
        await asyncio.sleep(3)


def room_egress(name):
    if os.getenv("MEETING_RECORDING_ENABLED") == "false":
        return None
    names = ("MEETING_S3_ENDPOINT", "MEETING_S3_BUCKET", "MEETING_S3_ACCESS_KEY",
             "MEETING_S3_SECRET_KEY")
    settings = [os.getenv(key) for key in names]
    if not all(settings) or app.state.redis is None:
        raise HTTPException(503, "회의 녹음 설정이 준비되지 않았습니다.")
    endpoint, bucket, access, secret = settings
    storage = api.S3Upload(endpoint=endpoint, bucket=bucket, access_key=access, secret=secret,
                           region=os.getenv("MEETING_S3_REGION", "us-east-1"), force_path_style=True)
    output = api.EncodedFileOutput(
        file_type=api.EncodedFileType.OGG, filepath=recording_key(name),
        disable_manifest=True, s3=storage,
    )
    return api.RoomEgress(room=api.RoomCompositeEgressRequest(
        room_name=name, audio_only=True, file_outputs=[output],
    ))


async def queue_pending_transcripts():
    async with database() as connection:
        cursor = await connection.execute(
            """select id from meetings where transcript_status = 'PENDING'
               and transcript_queued_at is null for update skip locked""",
        )
        for row in await cursor.fetchall():
            meeting_id = row["id"]
            await app.state.redis.xadd("meeting-audio", {
                "meetingId": str(meeting_id), "audioPath": recording_key(room_name(meeting_id)),
            })
            await connection.execute(
                "update meetings set transcript_queued_at = now() where id = %s", (meeting_id,),
            )


async def recover_pending_transcripts():
    while True:
        try:
            await queue_pending_transcripts()
        except asyncio.CancelledError:
            raise
        except Exception:
            logging.exception("Failed to enqueue pending meeting transcripts")
        await asyncio.sleep(10)


@app.get("/health/liveness")
async def liveness():
    return {"status": "UP"}


@app.get("/health/readiness")
async def readiness():
    async with database() as connection:
        await connection.execute("select 1")
    return {"status": "UP"}


@app.post("/api/meetings", status_code=201)
async def create(request: CreateMeeting, user=Depends(current_user)):
    title = request.title.strip()
    if not title:
        raise HTTPException(400, "회의 이름을 입력해 주세요.")
    await require_member(request.orgId, user)
    async with database() as connection:
        cursor = await connection.execute(
            "insert into meetings(id, org_id, title, creator) values (%s, %s, %s, %s) returning *",
            (uuid4(), int(request.orgId), title, user[0]),
        )
        return public(await cursor.fetchone())


@app.get("/api/meetings")
async def meetings(orgId: int, user=Depends(current_user)):
    await require_member(orgId, user)
    async with database() as connection:
        cursor = await connection.execute(
            "select * from meetings where org_id = %s order by created_at desc limit 100", (orgId,),
        )
        return [public(row) for row in await cursor.fetchall()]


@app.get("/api/meetings/{meeting_id}/token")
async def join(meeting_id: UUID, user=Depends(current_user)):
    async with database() as connection:
        meeting = await find(connection, meeting_id, lock=True)
        await require_member(meeting["org_id"], user)
        if meeting["ended_at"]:
            raise HTTPException(409, "이미 종료한 회의입니다.")
        address, public_url, key, secret = livekit_config()
        name = room_name(meeting_id)
        egress = room_egress(name)
        async with api.LiveKitAPI(address, key, secret) as livekit:
            rooms = await livekit.room.list_rooms(api.ListRoomsRequest(names=[name]))
            if not rooms.rooms:
                await livekit.room.create_room(api.CreateRoomRequest(
                    name=name, max_participants=8, empty_timeout=300, departure_timeout=30,
                    egress=egress,
                ))
            if not meeting["room_created"]:
                await connection.execute("update meetings set room_created = true where id = %s", (meeting_id,))
            participants = await livekit.room.list_participants(api.ListParticipantsRequest(room=name))
            identities = {participant.identity for participant in participants.participants}
            if len(identities) >= 8 and user[0] not in identities:
                raise HTTPException(409, "회의 인원이 가득 찼습니다.")
        await connection.execute(
            "insert into meeting_participants(meeting_id, user_id) values (%s, %s) on conflict do nothing",
            (meeting_id, user[0]),
        )
    token = api.AccessToken(key, secret).with_identity(user[0]).with_ttl(timedelta(minutes=5))
    return {"livekitUrl": public_url, "token": token.with_grants(grants(meeting_id)).to_jwt()}


@app.post("/api/meetings/{meeting_id}/end", status_code=204)
async def end(meeting_id: UUID, user=Depends(current_user)):
    async with database() as connection:
        meeting = await find(connection, meeting_id, lock=True)
        role = await require_member(meeting["org_id"], user)
        if role != "OWNER" and meeting["creator"] != user[0]:
            raise HTTPException(403, "회의를 끝낼 권한이 없습니다.")
        if not meeting["ended_at"] and meeting["room_created"]:
            address, _, key, secret = livekit_config()
            async with api.LiveKitAPI(address, key, secret) as livekit:
                await livekit.room.delete_room(api.DeleteRoomRequest(room=room_name(meeting_id)))
        await connection.execute("update meetings set ended_at = coalesce(ended_at, now()) where id = %s",
                                 (meeting_id,))
    return Response(status_code=204)


@app.get("/api/meetings/{meeting_id}/transcript")
async def transcript(meeting_id: UUID, user=Depends(current_user)):
    async with database() as connection:
        meeting = await find(connection, meeting_id)
        await require_member(meeting["org_id"], user)
        participant = await connection.execute(
            "select 1 from meeting_participants where meeting_id = %s and user_id = %s",
            (meeting_id, user[0]),
        )
        if await participant.fetchone() is None:
            raise HTTPException(403, "회의 참여자만 전사 결과를 볼 수 있습니다.")
        return {"status": meeting["transcript_status"], "content": meeting["transcript"]}


@app.post("/internal/meetings/livekit-webhook", status_code=204)
async def webhook(request: Request):
    _, _, key, secret = livekit_config()
    raw = await request.body()
    if len(raw) > 64 * 1024:
        raise HTTPException(413, "이벤트가 너무 큽니다.")
    receiver = api.WebhookReceiver(api.TokenVerifier(key, secret))
    try:
        authorization = request.headers.get("authorization", "").removeprefix("Bearer ")
        event = receiver.receive(raw.decode(), authorization)
    except (ValueError, jwt.PyJWTError) as error:
        raise HTTPException(401, "이벤트 서명을 확인할 수 없습니다.") from error
    if event.event not in ("room_finished", "egress_ended"):
        return Response(status_code=204)
    name = event.egress_info.room_name if event.event == "egress_ended" else event.room.name
    try:
        meeting_id = UUID(name.removeprefix("idcn-"))
    except ValueError:
        return Response(status_code=204)
    if name != room_name(meeting_id):
        return Response(status_code=204)

    pending = False
    async with database() as connection:
        if event.event == "room_finished":
            await connection.execute("update meetings set ended_at = coalesce(ended_at, now()) where id = %s",
                                     (meeting_id,))
        elif event.egress_info.status != api.EgressStatus.EGRESS_COMPLETE:
            await connection.execute(
                "update meetings set transcript_status = 'FAILED' where id = %s and transcript_status is null",
                (meeting_id,),
            )
        elif app.state.redis:
            cursor = await connection.execute(
                """update meetings set transcript_status = 'PENDING'
                   where id = %s and transcript_status is null
                   returning id""", (meeting_id,),
            )
            pending = await cursor.fetchone() is not None
    if pending:
        try:
            await queue_pending_transcripts()
        except Exception as error:
            raise HTTPException(503, "전사 작업 등록이 지연되고 있습니다.") from error
    return Response(status_code=204)
