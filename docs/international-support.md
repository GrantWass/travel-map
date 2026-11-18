# Worldwide trips

- Fresh visits start over the US; returning sessions restore their map view.
- Maps, pin placement, place search, and university search support global locations.
- Addresses retain provider ordering, native scripts, postal codes, and country names.
- Date-line map fitting uses the shortest longitude arc and aligns markers with it.
- Viewport queries use west > east for date-line crossings; the server searches both sides while preserving visibility filters.
- Trip maps refit after sidebar resizing and React remounts.

Deploy the client and server changes together: the client now sends crossing bounds that older servers reject. No database migration is required.

## Verification

- `cd client && npm run test:international`: four tests passed.
- `PYTHONPATH=server .venv/bin/python -m unittest discover -s server/tests -v`: three tests passed.
- `cd client && npx playwright test tests/e2e/international.spec.ts --workers=1`: seven passed; duplicate mobile shared-map check skipped.
- `cd client && npx tsc --noEmit`: passed.
- Changed-file ESLint: no errors; existing map effect dependency warning remains.

Browser tests exercise international search, save/reopen, initial US framing, date-line queries, trip markers, and shared maps using fixture services. Live geocoder coverage and production database persistence were not verified. Existing addresses whose postal codes were previously stripped cannot be reconstructed automatically; reselect those addresses to refresh them.
