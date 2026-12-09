import os
import unittest
from unittest.mock import patch

import consumer


class ConsumerTest(unittest.TestCase):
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
            patch("consumer.Redis.from_url") as from_url,
            patch("consumer.boto3.client") as s3,
            patch("consumer.load_model") as load_model,
            patch("consumer.process", return_value=True) as process,
        ):
            queue = from_url.return_value
            queue.xautoclaim.return_value = ("0-0", [], [])
            queue.xreadgroup.side_effect = [[(consumer.STREAM, [("1-0", payload)])]]
            consumer.main(once=True)

        process.assert_called_once_with(load_model.return_value, s3.return_value, "fixture", payload)
        queue.xack.assert_called_once_with(consumer.STREAM, consumer.GROUP, "1-0")
