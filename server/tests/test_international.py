import unittest
from routes.trips import _parse_optional_bounding_box
from services.trip_service import _append_bounding_box_filter, TripValidationError


class InternationalBoundsTests(unittest.TestCase):
    def test_dateline_query_preserves_visibility_and_searches_both_sides(self):
        bounds = _parse_optional_bounding_box(dict(min_lat='-25', max_lat='0', min_lng='170', max_lng='-170'))
        sql, params = _append_bounding_box_filter('t.visibility = %s', ('public',), bounds)
        self.assertEqual(params, ('public', 170.0, -25.0, 0.0, -25.0, -170.0, 0.0))
        self.assertIn('(t.visibility = %s) AND', sql)
        self.assertIn(' OR ', sql)
        self.assertEqual(sql.count('ST_MakeEnvelope'), 2)

    def test_regular_world_regions(self):
        for box in [(-40, -10, 110, 155), (30, 50, 125, 145), (-90, 90, -180, 180)]:
            args = dict(zip(('min_lat', 'max_lat', 'min_lng', 'max_lng'), map(str, box)))
            bounds = _parse_optional_bounding_box(args)
            sql, params = _append_bounding_box_filter('TRUE', (), bounds)
            self.assertEqual(params, (box[2], box[0], box[3], box[1]))
            self.assertEqual(sql.count('ST_MakeEnvelope'), 1)

    def test_invalid_bounds_are_rejected(self):
        for key, value in [('min_lat', 'nan'), ('max_lat', 'inf'), ('min_lng', '181'), ('max_lng', '-181')]:
            args = dict(min_lat='-20', max_lat='20', min_lng='170', max_lng='-170')
            args[key] = value
            with self.assertRaises(TripValidationError):
                _parse_optional_bounding_box(args)


if __name__ == '__main__':
    unittest.main()
