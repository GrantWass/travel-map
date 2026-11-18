import unittest

from services.plan_journeys_service import validate_journey_fields


class JourneyValidationTests(unittest.TestCase):
    def test_every_mode_is_accepted(self):
        for mode in ("flight", "drive", "ferry", "bus", "train"):
            values = validate_journey_fields({"mode": mode.upper(), "origin_label": "A", "destination_label": "B"})
            self.assertEqual(values["mode"], mode)

    def test_unknown_mode_and_empty_journeys_are_rejected(self):
        with self.assertRaises(ValueError):
            validate_journey_fields({"mode": "rocket", "origin_label": "A"})
        with self.assertRaises(ValueError):
            validate_journey_fields({"mode": "bus"})

    def test_coordinates_are_optional_but_checked(self):
        values = validate_journey_fields({"mode": "ferry", "origin_label": "Anacortes", "origin_latitude": None})
        self.assertIsNone(values["origin_latitude"])
        with self.assertRaises(ValueError):
            validate_journey_fields({"mode": "drive", "origin_label": "A", "origin_latitude": 91})

    def test_links_must_be_http(self):
        with self.assertRaises(ValueError):
            validate_journey_fields({"mode": "flight", "origin_code": "SFO", "link_url": "javascript:alert(1)"})

    def test_partial_updates_skip_required_checks(self):
        self.assertEqual(validate_journey_fields({"notes": " seat 4A "}, partial=True), {"notes": "seat 4A"})

    def test_unknown_fields_cannot_reach_sql(self):
        values = validate_journey_fields({"mode": "bus", "origin_label": "A", "owner_user_id": 99, "journey_id": 1})
        self.assertNotIn("owner_user_id", values)
        self.assertNotIn("journey_id", values)

    def test_travelers_are_trimmed_and_deduplicated(self):
        values = validate_journey_fields({"travelers": [" Sam ", "sam", "Alex", ""]}, partial=True)
        self.assertEqual(values["travelers"].adapted, ["Sam", "Alex"])


if __name__ == "__main__":
    unittest.main()
