import unittest
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

from services import auth_service, trip_service

ROW = {"user_id": 7, "name": "Sam", "email": "sam@example.com", "bio": None, "verified": True, "college": None, "profile_image_url": None}


def cursor_returning(row):
    cursor = MagicMock()
    cursor.fetchone.return_value = row
    cursor.fetchall.return_value = [row]

    @contextmanager
    def get_cursor(*args, **kwargs):
        yield cursor

    return get_cursor


class ProfilePrivacyTests(unittest.TestCase):
    def profile_seen_by(self, viewer_user_id):
        with patch.object(trip_service, "get_cursor", cursor_returning(ROW)), patch.object(trip_service, "list_user_trips", return_value=[]):
            return trip_service.get_user_profile(user_id=7, viewer_user_id=viewer_user_id)["user"]

    def test_only_the_owner_sees_their_email(self):
        self.assertEqual(self.profile_seen_by(7)["email"], "sam@example.com")
        self.assertIsNone(self.profile_seen_by(8)["email"])
        self.assertIsNone(self.profile_seen_by(None)["email"])

    def test_user_search_never_returns_emails(self):
        with patch.object(auth_service, "get_cursor", cursor_returning(ROW)):
            self.assertNotIn("email", auth_service.search_users("sam")[0])


if __name__ == "__main__":
    unittest.main()
