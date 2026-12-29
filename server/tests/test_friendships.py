import unittest
from contextlib import contextmanager
from unittest.mock import patch

from services import friendship_service


class FriendshipListTests(unittest.TestCase):
    def list_for_user_1(self, *rows):
        class Cursor:
            def execute(self, sql, params):
                pass

            def fetchall(self):
                return [dict(zip(("id", "requester_id", "addressee_id", "status"), row)) for row in rows]

        @contextmanager
        def get_cursor(*args, **kwargs):
            yield Cursor()

        with patch.object(friendship_service, "get_cursor", get_cursor):
            groups = friendship_service.list_friendships(user_id=1)
        return {name: [row["id"] for row in group] for name, group in groups.items()}

    def test_a_declined_request_disappears(self):
        self.assertEqual(self.list_for_user_1((5, 2, 1, "pending")), {"incoming": [5], "outgoing": [], "accepted": []})
        self.assertEqual(self.list_for_user_1((5, 2, 1, "declined")), {"incoming": [], "outgoing": [], "accepted": []})

    def test_a_friend_is_listed_once(self):
        self.assertEqual(self.list_for_user_1((5, 2, 1, "accepted"), (6, 1, 2, "accepted")), {"incoming": [], "outgoing": [], "accepted": [6]})


if __name__ == "__main__":
    unittest.main()
