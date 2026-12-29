import os
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID

from fastapi import HTTPException, Request
from livekit import api
from psycopg import OperationalError
from psycopg.errors import ConnectionTimeout

from application import (
    admit, app, connect_startup_database, grants, join, livekit_config, queue_pending_transcripts, recording_key, room_egress, room_name,
)


class AccessGrantTest(unittest.TestCase):
    def test_token_only_grants_access_to_the_specific_room(self):
        meeting = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        permitted = grants(meeting)
        self.assertEqual(permitted.room, room_name(meeting))
        self.assertTrue(permitted.room_join)
        self.assertFalse(permitted.room_admin)
        self.assertIn("screen_share", permitted.can_publish_sources)

    def test_audio_egress_writes_only_the_recording_under_the_queue_key(self):
        name = room_name(UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17"))
        settings = {
            "MEETING_S3_ENDPOINT": "http://localhost:8333",
            "MEETING_S3_BUCKET": "test",
            "MEETING_S3_ACCESS_KEY": "fixture-access",
            "MEETING_S3_SECRET_KEY": "fixture-secret",
        }
        with patch.dict(os.environ, settings), patch.object(app.state, "redis", object(), create=True):
            egress = room_egress(name).room

        output, = egress.file_outputs
        self.assertTrue(egress.audio_only)
        self.assertEqual(output.file_type, api.EncodedFileType.OGG)
        self.assertEqual(output.filepath, recording_key(name))
        self.assertTrue(output.disable_manifest)

    def test_single_server_key_pair(self):
        urls = {"LIVEKIT_API_URL": "http://livekit:7880", "LIVEKIT_PUBLIC_URL": "ws://localhost"}
        with patch.dict(os.environ, {**urls, "LIVEKIT_KEY_PAIR": "test: fixture"}, clear=True):
            self.assertEqual(livekit_config()[2:], ["test", "fixture"])
        for pair in ("missing", "key: ", ": secret", "one: a\ntwo: b"):
            with self.subTest(pair=pair), patch.dict(os.environ, {**urls, "LIVEKIT_KEY_PAIR": pair}, clear=True):
                with self.assertRaises(HTTPException) as error:
                    livekit_config()
                self.assertEqual(error.exception.status_code, 503)

    def test_separate_credentials_still_work(self):
        settings = {"LIVEKIT_API_URL": "http://livekit:7880", "LIVEKIT_PUBLIC_URL": "ws://localhost",
                    "LIVEKIT_API_KEY": "test", "LIVEKIT_API_SECRET": "fixture"}
        with patch.dict(os.environ, settings, clear=True):
            self.assertEqual(livekit_config()[2:], ["test", "fixture"])

    def test_explicit_opt_out_omits_egress_from_room_request(self):
        with patch.dict(os.environ, {"MEETING_RECORDING_ENABLED": "false"}, clear=True):
            request = api.CreateRoomRequest(name="test", egress=room_egress("test"))
            self.assertFalse(request.HasField("egress"))

    def test_missing_recording_configuration_is_explicit(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(app.state, "redis", None, create=True):
            with self.assertRaises(HTTPException) as error:
                room_egress("idcn-test")
        self.assertEqual(error.exception.status_code, 503)


class RecoveryTest(unittest.IsolatedAsyncioTestCase):
    async def test_room_is_reconciled_after_database_rollback(self):
        meeting_id = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        for recorded, exists in ((False, True), (True, False)):
            with self.subTest(recorded=recorded, exists=exists):
                connection = AsyncMock()
                meeting = {"org_id": 1, "ended_at": None, "room_created": recorded}
                room = AsyncMock()
                room.list_rooms.return_value.rooms = [object()] if exists else []
                room.list_participants.return_value.participants = []
                livekit = AsyncMock()
                livekit.room = room
                database = MagicMock()
                database.return_value.__aenter__ = AsyncMock(return_value=connection)
                database.return_value.__aexit__ = AsyncMock(return_value=None)
                api_client = MagicMock()
                api_client.return_value.__aenter__ = AsyncMock(return_value=livekit)
                api_client.return_value.__aexit__ = AsyncMock(return_value=None)
                with (patch("application.database", database),
                      patch("application.find", AsyncMock(return_value=meeting)),
                      patch("application.require_member", AsyncMock()),
                      patch("application.livekit_config", return_value=["url", "public", "key", "secret"]),
                      patch("application.room_egress", return_value=api.RoomEgress()),
                      patch("application.api.LiveKitAPI", api_client),
                      patch("application.api.AccessToken") as token):
                    token.return_value.with_identity.return_value.with_ttl.return_value.with_grants.return_value.to_jwt.return_value = "jwt"
                    result = await join(meeting_id, ("user", "jwt"))
                self.assertEqual(result["token"], "jwt")
                self.assertEqual(room.create_room.await_count, 0 if exists else 1)
                self.assertEqual(any("room_created = true" in call.args[0] for call in connection.execute.await_args_list), not recorded)

    async def test_failed_redis_enqueue_remains_recoverable(self):
        meeting_id = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        connection = AsyncMock()
        connection.execute.return_value.fetchall.return_value = [{"id": meeting_id}]
        database = MagicMock()
        database.return_value.__aenter__ = AsyncMock(return_value=connection)
        database.return_value.__aexit__ = AsyncMock(return_value=None)
        redis = AsyncMock()
        redis.xadd.side_effect = [RuntimeError("redis down"), "1-0"]
        with patch("application.database", database), patch.object(app.state, "redis", redis, create=True):
            with self.assertRaises(RuntimeError):
                await queue_pending_transcripts()
            self.assertFalse(any("transcript_queued_at = now()" in call.args[0] for call in connection.execute.await_args_list))
            await queue_pending_transcripts()
        self.assertEqual(redis.xadd.await_count, 2)
        self.assertTrue(any("transcript_queued_at = now()" in call.args[0] for call in connection.execute.await_args_list))


class AdmissionTest(unittest.IsolatedAsyncioTestCase):
    async def test_previous_token_is_denied_after_membership_removal(self):
        meeting_id = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        key, secret = "fixture", "test-secret-at-least-thirty-two-bytes"
        token = api.AccessToken(key, secret).with_identity("member").with_grants(grants(meeting_id)).to_jwt()
        db = MagicMock()
        db.return_value.__aenter__ = AsyncMock()
        db.return_value.__aexit__ = AsyncMock(return_value=None)
        lookup = AsyncMock(return_value={"org_id": 7, "ended_at": None})
        check = AsyncMock(side_effect=[True, False])
        request = Request({"type": "http", "headers": [], "query_string": f"access_token={token}".encode()})
        with (patch("application.database", db), patch("application.find", lookup),
              patch("application.active_member", check),
              patch("application.livekit_config", return_value=("url", "public", key, secret))):
            self.assertEqual((await admit(request, "rtc/v1")).status_code, 200)
            with self.assertRaises(HTTPException) as error:
                await admit(request, "rtc/v1")
            self.assertEqual(error.exception.status_code, 403)
        check.assert_awaited_with(7, "member")


class StartupDatabaseTest(unittest.IsolatedAsyncioTestCase):
    async def test_retries_until_postgres_is_available(self):
        connection = object()
        with patch.dict(os.environ, {"DB_URL": "postgresql://fixture/test"}), \
                patch("application.AsyncConnection.connect", side_effect=[ConnectionTimeout(), connection]) as connect, \
                patch("application.asyncio.sleep") as sleep:
            self.assertIs(await connect_startup_database(), connection)
        self.assertEqual(connect.await_count, 2)
        self.assertEqual(connect.await_args.kwargs["connect_timeout"], 5)
        sleep.assert_awaited_once_with(5)

    async def test_stops_after_repeated_timeouts(self):
        with patch.dict(os.environ, {"DB_URL": "postgresql://fixture/test"}), \
                patch("application.AsyncConnection.connect", side_effect=ConnectionTimeout()) as connect, \
                patch("application.asyncio.sleep") as sleep:
            with self.assertRaises(ConnectionTimeout):
                await connect_startup_database()
        self.assertEqual(connect.await_count, 12)
        self.assertEqual(sleep.await_count, 11)

    async def test_does_not_retry_invalid_password(self):
        failure = OperationalError('connection failed: FATAL: password authentication failed for user "fixture"')
        self.assertIsNone(failure.sqlstate)
        with patch.dict(os.environ, {"DB_URL": "postgresql://fixture/test"}), \
                patch("application.AsyncConnection.connect", side_effect=failure) as connect, \
                patch("application.asyncio.sleep") as sleep:
            with self.assertRaisesRegex(OperationalError, "password authentication failed"):
                await connect_startup_database()
        connect.assert_awaited_once()
        sleep.assert_not_awaited()
