# Travel in plans

Flights, drives, trains, buses and ferries are all **journeys**: one table (`plan_journeys`), one API
(`/users/me/plans/journeys`), and one form and card, labelled **Travel**. They replaced separate flight
and drive features in November 2026.

- **Table:** created by `server/scripts/2026_12_plan_journeys.sql`. The old `plan_flights` and
  `plan_drives` tables are removed by `2026_12_remove_old_plan_tables.sql`.
- **Server:** `server/services/plan_journeys_service.py`
- **Client:** `client/components/journey-form.tsx` (form and card), `client/lib/journeys.ts` (titles,
  sorting, directions), `client/components/route-lines.ts` (map lines)

## Decisions

- `mode` is text, so a new kind of travel needs no database change.
- Coordinates are optional: a flight may only know airport codes.
- Drives get time and distance from Google. Ferries, buses and trains are typed in by hand, because
  there is no dependable schedule source.
- One row per booked service. A round-trip flight stays in one row, with connections in
  `outbound_legs` and `return_legs`.
- Dates and times are stored as text and shown as local time. Time zones are not stored.
- The map draws a line for everything except flights.
