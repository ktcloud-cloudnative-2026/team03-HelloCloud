import os
import unittest
from unittest.mock import patch
from uuid import UUID

from livekit import api

from application import app, grants, recording_key, room_egress, room_name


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
