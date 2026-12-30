import unittest
from contextlib import contextmanager
from unittest.mock import patch

from services import trip_social_service


class FakeCursor:
    """Just enough of the two tables to follow a like through."""

    def __init__(self):
        self.likes = set()
        self.count = 4  # likes from before they were tracked per person
        self.row = None

    def execute(self, sql, params):
        if "INSERT INTO trip_likes" in sql:
            self.row = None if params in self.likes else {"trip_id": params[1]}
            self.likes.add(params)
        elif "DELETE FROM trip_likes" in sql:
            self.row = {"trip_id": params[1]} if params in self.likes else None
            self.likes.discard(params)
        elif "UPDATE trips" in sql:
            self.count = max(self.count + params[0], 0)
            self.row = {"like_count": self.count}
        else:
            self.row = {"like_count": self.count}

    def fetchone(self):
        return self.row


class TripLikeTests(unittest.TestCase):
    def test_each_person_counts_once(self):
        cursor = FakeCursor()

        @contextmanager
        def get_cursor(*args, **kwargs):
            yield cursor

        def like(user_id, liked):
            return trip_social_service.set_trip_like(trip_id=5, user_id=user_id, liked=liked)

        with patch.object(trip_social_service, "get_cursor", get_cursor), patch.object(trip_social_service, "get_trip", return_value={"trip_id": 5}):
            self.assertEqual(like(1, True), 5)
            self.assertEqual(like(1, True), 5)
            self.assertEqual(like(2, True), 6)
            self.assertEqual(like(1, False), 5)
            self.assertEqual(like(1, False), 5)

    def test_hidden_trips_cannot_be_liked(self):
        with patch.object(trip_social_service, "get_trip", return_value=None):
            with self.assertRaises(trip_social_service.TripNotFoundError):
                trip_social_service.set_trip_like(trip_id=5, user_id=1, liked=True)


if __name__ == "__main__":
    unittest.main()
