# Unifying flights, drives, ferries and buses into one "Journey" feature

Design note — November 2026.

**Status (2026-11-18): implemented.** One `plan_journeys` table, one `/users/me/plans/journeys`
API, one form/card in the UI, labelled **Travel**. Decisions taken on the open questions below:
ferry/bus/train are manual entry (no estimate); flights keep outbound + return in one row;
one row per booked service. Dates stay TEXT for now (ISO from the UI). The migration runs
on first request (`ensure_journeys_schema`, advisory-locked, one transaction) and leaves
`plan_flights` / `plan_drives` untouched, so rolling back the code is safe. Drop the legacy
tables once this has been live for a while.

## Why now

Flights and drives were built independently and are already drifting apart:

| | Flights | Drives |
|---|---|---|
| Storage | `plan_flights` (17 cols + 2 JSONB) | `plan_drives` (18 cols) |
| Endpoints | `/plans/flights` (4 routes + move) | `/plans/drives` (4 routes + move) |
| Client types | `PlanFlight` / `FlightLeg` | `PlanDrive` |
| Form | paste a Google Flights link, parse | pick two places, call Routes API |
| Map | no geometry | dashed polyline |
| Shared plan | rendered | **missing** |
| Copy as text | own branch | own branch |
| Itinerary source | `flight` | `drive` |

Two more modes would double every row of that table. The shared-plan gap and the
duplicated copy/render paths are the tell: these are one concept wearing two hats.

## The concept

A **journey** is an ordered movement from an origin to a destination, on a date,
by some mode, optionally with connections, a cost, and a booking link.

Flights, drives, ferries and buses are all journeys. What differs is:

- **what we know about the endpoints** — airport codes vs coordinates vs terminal names
- **how the estimate is obtained** — Google Routes (drive), parsed link (flight), manual (ferry/bus)
- **which extra fields matter** — legs/return (flight), distance/duration (drive), operator/schedule (ferry, bus)

That suggests one table and one UI, with mode-specific *field groups*, not
mode-specific *storage*.

## Proposed model

```sql
CREATE TABLE plan_journeys (
    journey_id      BIGSERIAL PRIMARY KEY,
    owner_user_id   INTEGER NOT NULL REFERENCES travelers(user_id) ON DELETE CASCADE,
    collection_name TEXT,
    mode            TEXT NOT NULL,          -- flight | drive | ferry | bus | train
    sequence_hint   INTEGER,                -- optional manual ordering within a day

    -- endpoints (all nullable; mode decides which are filled)
    origin_label       TEXT,
    origin_code        TEXT,                -- SFO
    origin_address     TEXT,
    origin_latitude    DOUBLE PRECISION,
    origin_longitude   DOUBLE PRECISION,
    destination_label  TEXT,
    destination_code   TEXT,
    destination_address TEXT,
    destination_latitude  DOUBLE PRECISION,
    destination_longitude DOUBLE PRECISION,

    -- timing
    depart_date   DATE,
    depart_time   TEXT,                     -- 'HH:MM' local, NULL = unknown
    depart_tz     TEXT,                     -- 'America/Los_Angeles', NULL = assume local
    arrive_date   DATE,
    arrive_time   TEXT,
    return_date   DATE,

    -- service identity
    operator        TEXT,                   -- United / Washington State Ferries / Greyhound
    service_number  TEXT,                   -- UA0837 / route 512 / vessel name
    booking_url     TEXT,
    price_minor     INTEGER,
    currency        TEXT,

    -- measurement
    distance_meters  INTEGER,
    duration_seconds INTEGER,
    estimate_source  TEXT,                  -- google | link | manual

    legs  JSONB NOT NULL DEFAULT '[]'::jsonb,  -- connections, shape below
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

`legs` stays JSONB and mode-agnostic:

```json
[{ "operator": "UA", "service_number": "UA0837",
   "origin_code": "SFO", "destination_code": "NRT",
   "depart_date": "2026-09-12", "depart_time": "11:05", "arrive_time": "14:30" }]
```

### Deliberate choices

- **`mode` as text, not enum.** Adding `train` later shouldn't need a migration.
- **Coordinates nullable.** A flight only knows airport codes; a ferry may only
  know terminal names. Refusing to save without coordinates is why drives
  currently require two mapped places.
- **Dates become real dates.** Today `plan_flights.departure_date` is TEXT so that
  `"Sep 12"` round-trips. That is why the itinerary defaults to *today* and
  nothing can be sorted chronologically. `DATE` + nullable `TIME` + optional tz
  fixes scheduling without forcing timezone complexity on drives.
- **`estimate_source` is explicit.** A guessed 350 km should be visibly different
  from a Google Routes result, and users should be able to override either.

### Rejected alternatives

**Keep separate tables, share a UI.** Lower migration risk, but the drift above
continues: every new mode adds a table, four endpoints, a card, a copy branch, a
share branch and a map layer. The shared-plan bug is exactly this failure.

**Separate tables plus a `journeys` union view.** Reads get simpler, writes still
fork, and mode-specific validation lands in two places. Not worth it.

## UI

One **Add journey** button. Choose the mode first — four big tiles (plane, car,
ferry, bus) — then the form adapts:

| Mode | Endpoints | Auto-fill | Shape of the form |
|---|---|---|---|
| Flight | airport codes | paste Google Flights link → parses route/dates/legs | route + dates, expandable connections |
| Drive | place pickers (any place with coordinates) | Google Routes on change, live distance/time | two pickers, live estimate |
| Ferry | terminal or city | none; optional real distance | from/to, operator, depart/arrive, booking link |
| Bus | stop or city | none | same as ferry |

Everything after that is identical: cost, booking link, notes, plan assignment.

Card presentation stays one line by default, mode icon leading:

```
✈  SFO → NRT        Sep 12 · UA0837        2h 45m
🚗 San Francisco → Monterey   Aug 3 · 2h 10m · 120 mi
⛴  Anacortes → Sidney    Aug 5 · 1h 35m
🚌 Seattle → Vancouver   Aug 7 · 3h 45m
```

Expanded card shows endpoints, times, operator/service, price, booking chip,
notes, and the existing Edit / Move / Delete actions — one implementation.

## Migration

Data volume is small (plans are recent), so this is cheap if done now:

1. Create `plan_journeys`; backfill `plan_flights` as `mode='flight'` and
   `plan_drives` as `mode='drive'` (map columns 1:1; `legs` ← `outbound_legs`,
   `return_date` kept).
2. **Dual-write** one release: new writes go to `plan_journeys`, legacy tables
   still updated so a rollback is safe.
3. Switch reads to `plan_journeys`. Keep `/plans/flights` and `/plans/drives` as
   thin aliases that filter by mode, so an old client keeps working.
4. Delete the legacy tables and aliases once the client ships.

Rollback at every step is "read from the legacy table", which is why step 2 is
dual-write rather than a hard cutover.

## What this fixes for free

- **Shared plans** get drives, ferries and buses — today `get_shared_plan` only
  selects from `plan_flights`, so drives silently vanish from a shared link.
- **Map** draws one layer: drives as polylines, flights as great-circle arcs,
  ferries as dashed sea routes.
- **Itinerary** has one `journey` source type instead of `flight` + `drive`, and
  a real date to schedule against.
- **Copy as text**, **search**, **counts** and **validation** each collapse from
  N branches to one.
- **Plan dates** become meaningful: a journey has real dates, so a plan's window
  can be derived instead of guessed.

## Risks and open questions

1. **Ferry and bus schedules have no good API.** Google Routes has no ferry
   mode; transit results are unreliable and unbookable. I'd treat these as
   manual-entry journeys with optional booking links — no estimation. Confirm
   that's acceptable.
2. **Timezones.** Only flights really cross them. My proposal stores local time
   plus an optional tz per endpoint and never computes "arrives in 3h". Cheap now,
   expensive to retrofit.
3. **Return trips.** Flights currently hold an outbound *and* return in one row.
   Keep that for flights (it matches how people think about a round trip), or
   split every return into two journeys? Splitting is cleaner for the itinerary;
   keeping one row is friendlier for booking links.
4. **One journey vs many legs.** A flight with a connection is one journey with
   legs; a bus + ferry is arguably two journeys on the same day. My default: one
   row per booked service, legs for connections on that service.
5. **Naming.** "Journey" reads well but is slightly abstract. Alternatives:
   "Transport", "Transit", "Getting there", "Route". Worth settling before the
   UI copy lands.
6. **Plan dates** need a real collections table regardless of this work — plans
   are currently virtual (a union of names across item tables). That's addressed
   separately and is a prerequisite for chronological ordering.

## Suggested phasing

- **Phase 1** — new table + backfill + dual-write, no visible change.
- **Phase 2** — one Journey form with a mode switch, replacing both existing
  forms; ferry and bus added as new modes.
- **Phase 3** — unify itinerary, map, share and copy on `journey`; alias the old
  endpoints; drop legacy tables.
