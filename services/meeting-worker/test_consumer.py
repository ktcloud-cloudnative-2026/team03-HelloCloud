import os
from io import BytesIO
import unittest
from unittest.mock import patch
from unittest.mock import MagicMock
from uuid import UUID

with patch.dict("sys.modules", {"whisper_worker": MagicMock()}):
    import consumer


class ConsumerTest(unittest.TestCase):
    def test_success_marks_done_and_deletes_recording(self):
        meeting_id = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        payload = {"meetingId": str(meeting_id), "audioPath": f"meeting-audio/idcn-{meeting_id}.ogg"}
        db = MagicMock()
        db.execute.side_effect = [MagicMock(fetchone=lambda: (True,)),
                                  MagicMock(fetchone=lambda: ("PENDING", 0))] + [MagicMock()] * 2
        connection = MagicMock()
        connection.return_value.__enter__.return_value = db
        s3 = MagicMock()
        stream = BytesIO(b"recording")
        s3.get_object.return_value = {"Body": stream}
        with (patch.dict(os.environ, {"DB_URL": "postgresql://fixture"}),
              patch.object(consumer, "connect", connection),
              patch.object(consumer, "transcribe", return_value={"text": "hello"})):
            self.assertTrue(consumer.process(object(), s3, "bucket", payload))
        self.assertTrue(any("transcript_status = 'DONE'" in call.args[0] for call in db.execute.call_args_list))
        s3.delete_object.assert_called_once_with(Bucket="bucket", Key=payload["audioPath"])

    def test_final_failure_deletes_recording(self):
        meeting_id = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        payload = {"meetingId": str(meeting_id), "audioPath": f"meeting-audio/idcn-{meeting_id}.ogg"}
        for status, attempts in (("PENDING", 2), ("FAILED", 3)):
            with self.subTest(status=status):
                db = MagicMock()
                db.execute.side_effect = [MagicMock(fetchone=lambda: (True,)),
                                          MagicMock(fetchone=lambda: (status, attempts))] + [MagicMock()] * 3
                connection = MagicMock()
                connection.return_value.__enter__.return_value = db
                s3 = MagicMock()
                if status == "PENDING":
                    s3.get_object.side_effect = RuntimeError("transcription input failed")
                with patch.dict(os.environ, {"DB_URL": "postgresql://fixture"}), patch.object(consumer, "connect", connection):
                    self.assertTrue(consumer.process(object(), s3, "bucket", payload))
                s3.delete_object.assert_called_once_with(Bucket="bucket", Key=payload["audioPath"])

    def test_cleanup_failure_retries_failed_recording(self):
        meeting_id = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        payload = {"meetingId": str(meeting_id), "audioPath": f"meeting-audio/idcn-{meeting_id}.ogg"}
        db = MagicMock()
        db.execute.side_effect = [MagicMock(fetchone=lambda: (True,)),
                                  MagicMock(fetchone=lambda: ("FAILED", 3)), MagicMock()]
        connection = MagicMock()
        connection.return_value.__enter__.return_value = db
        s3 = MagicMock()
        s3.delete_object.side_effect = RuntimeError("storage unavailable")
        with patch.dict(os.environ, {"DB_URL": "postgresql://fixture"}), patch.object(consumer, "connect", connection):
            with self.assertRaises(RuntimeError):
                consumer.process(object(), s3, "bucket", payload)

    def test_once_exits_after_acknowledging_one_recording(self):
        payload = {"meetingId": "fixture", "audioPath": "fixture"}
        settings = {
            "REDIS_URL": "redis://localhost:6379",
            "MEETING_S3_ENDPOINT": "http://localhost:8333",
            "MEETING_S3_BUCKET": "fixture",
            "MEETING_S3_ACCESS_KEY": "fixture-access",
            "MEETING_S3_SECRET_KEY": "fixture-secret",
        }
        with (
            patch.dict(os.environ, settings),
            patch.object(consumer.Redis, "from_url") as from_url,
            patch.object(consumer.boto3, "client") as s3,
            patch.object(consumer, "load_model") as load_model,
            patch.object(consumer, "process", return_value=True) as process,
        ):
            queue = from_url.return_value
            queue.xautoclaim.return_value = ("0-0", [], [])
            queue.xreadgroup.side_effect = [[(consumer.STREAM, [("1-0", payload)])]]
            consumer.main(once=True)

        process.assert_called_once_with(load_model.return_value, s3.return_value, "fixture", payload)
        queue.xack.assert_called_once_with(consumer.STREAM, consumer.GROUP, "1-0")
