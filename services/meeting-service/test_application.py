import unittest
from uuid import UUID

from application import grants, room_name


class AccessGrantTest(unittest.TestCase):
    def test_token_only_grants_access_to_the_specific_room(self):
        meeting = UUID("b4a0433d-a63a-45f9-bd86-dae7cd7d8f17")
        permitted = grants(meeting)
        self.assertEqual(permitted.room, room_name(meeting))
        self.assertTrue(permitted.room_join)
        self.assertFalse(permitted.room_admin)
        self.assertIn("screen_share", permitted.can_publish_sources)
