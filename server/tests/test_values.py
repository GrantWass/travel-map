import unittest
from decimal import Decimal

from services.values import as_float


class AsFloatTests(unittest.TestCase):
    def test_numbers_and_numeric_text(self):
        for value in (Decimal("12.5"), 12.5, "12.5", " 12.5 "):
            self.assertEqual(as_float(value), 12.5)
        self.assertEqual(as_float(0), 0.0)

    def test_anything_else_is_none(self):
        for value in (None, "", "  ", "cheap", []):
            self.assertIsNone(as_float(value))


if __name__ == "__main__":
    unittest.main()
