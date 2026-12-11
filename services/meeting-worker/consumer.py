import argparse
import logging
import os
from pathlib import Path
from shutil import copyfileobj
import socket
import time
from tempfile import TemporaryDirectory
from uuid import UUID

import boto3
from botocore.config import Config
from psycopg import connect
from redis import Redis, ResponseError

from whisper_worker import load_model, transcribe


STREAM = "meeting-audio"
GROUP = "whisper"


def process(model, s3, storage_bucket, payload):
    meeting_id = UUID(payload["meetingId"])
    key = payload["audioPath"]
    prefix = f"meeting-audio/idcn-{meeting_id}"
    if key not in (f"{prefix}.ogg", f"{prefix}.mp4"):
        raise ValueError("Recording key does not match meeting ID")
    with connect(os.environ["DB_URL"], autocommit=True) as db:
        acquired = db.execute(
            "select pg_try_advisory_lock(hashtextextended(%s, 29524))", (str(meeting_id),),
        ).fetchone()[0]
        if not acquired:
            return False
        record = db.execute(
            "select transcript_status, transcript_attempts from meetings where id = %s",
            (meeting_id,),
        ).fetchone()
        if not record:
            return True
        status, attempts = record
        if status is None:
            return True
        if status == "DONE":
            s3.delete_object(Bucket=storage_bucket, Key=key)
            return True
        if status == "FAILED" or attempts >= 3:
            db.execute("update meetings set transcript_status = 'FAILED' where id = %s", (meeting_id,))
            s3.delete_object(Bucket=storage_bucket, Key=key)
            return True

        db.execute(
            """update meetings set transcript_status = 'RUNNING', transcript_attempts = transcript_attempts + 1
               where id = %s""", (meeting_id,),
        )
        try:
            with TemporaryDirectory(prefix="meeting-audio-") as directory:
                path = Path(directory, Path(key).name)
                contents = s3.get_object(Bucket=storage_bucket, Key=key)
                with path.open("wb") as audio, contents["Body"] as stream:
                    copyfileobj(stream, audio, length=1024 * 1024)
                text = transcribe(model, path)["text"]
            db.execute(
                "update meetings set transcript = %s, transcript_status = 'DONE' where id = %s",
                (text, meeting_id),
            )
        except Exception:
            db.execute(
                "update meetings set transcript_status = %s where id = %s",
                ("FAILED" if attempts >= 2 else "PENDING", meeting_id),
            )
            logging.exception("Meeting transcription failed for %s", meeting_id)
            if attempts < 2:
                raise
            s3.delete_object(Bucket=storage_bucket, Key=key)
            return True
        s3.delete_object(Bucket=storage_bucket, Key=key)
    return True


def main(once=False):
    logging.basicConfig(level=logging.INFO)
    queue = Redis.from_url(os.environ["REDIS_URL"], decode_responses=True, socket_timeout=8)
    try:
        queue.xgroup_create(STREAM, GROUP, "0", mkstream=True)
    except ResponseError as already_exists:
        if not str(already_exists).startswith("BUSYGROUP"):
            raise
    consumer = socket.gethostname()
    region = os.getenv("MEETING_S3_REGION", "us-east-1")
    s3 = boto3.client(
        "s3", endpoint_url=os.environ["MEETING_S3_ENDPOINT"], region_name=region,
        aws_access_key_id=os.environ["MEETING_S3_ACCESS_KEY"],
        aws_secret_access_key=os.environ["MEETING_S3_SECRET_KEY"],
        config=Config(s3={"addressing_style": "path"}),
    )
    bucket = os.environ["MEETING_S3_BUCKET"]
    model = load_model()
    cursor = "0-0"
    while True:
        cursor, recovered, _ = queue.xautoclaim(STREAM, GROUP, consumer, 600_000, cursor, count=1)
        incoming = recovered
        if not incoming:
            available = queue.xreadgroup(GROUP, consumer, {STREAM: ">"}, count=1, block=5000)
            incoming = available[0][1] if available else []
        for message_id, payload in incoming:
            try:
                if process(model, s3, bucket, payload):
                    queue.xack(STREAM, GROUP, message_id)
                    if once:
                        return
            except (KeyError, ValueError):
                logging.warning("Discarding malformed meeting audio task")
                queue.xack(STREAM, GROUP, message_id)
            except Exception:
                time.sleep(1)
                state = queue.pipeline()
                state.xadd(STREAM, payload)
                state.xack(STREAM, GROUP, message_id)
                state.execute()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Process queued meeting recordings")
    parser.add_argument("--once", action="store_true", help="Exit after acknowledging one recording")
    main(once=parser.parse_args().once)
