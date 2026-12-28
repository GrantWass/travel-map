# Google Places Setup

How place search works in this app, and how to enable (or disable) Google
Places autocomplete.

## How it works

```
PlacePicker (client)
  └─ GET /api/places?q=...&session_token=...
       ├─ 1. Google Autocomplete (New)   ← if GOOGLE_PLACES_API_KEY is set & healthy
       └─ 2. Nominatim (OpenStreetMap)    ← automatic fallback on ANY failure
  └─ GET /api/places/details?place_id=...   ← only when a suggestion is selected
       └─ Google Place Details (Essentials) → lat/lng
```

Key properties:

- **No key configured** → pure Nominatim, exactly as before. Zero risk.
- **Any Google failure** (quota exhausted, billing error, timeout, outage) is
  silently swallowed and Nominatim serves the request. Users never see an error.
- **Brief pause on rejection**: a quota/billing rejection (HTTP 429/403/5xx)
  sends searches to Nominatim for 30 seconds, then Google is tried again. The
  daily quotas on the Google project are what prevent charges. Google can return
  429 for a small daily quota long before it is used up, so one rejection must
  not switch Google off for the day.
- **Local scripts**: a query typed in Thai, Japanese, etc. goes to Nominatim
  first, because Google answers it in that script instead of English.
- **Session tokens**: each picker instance generates a UUID session token that
  ties all autocomplete keystrokes to the final details call, which must send the
  same token. The first 12 keystroke requests of a session are billed as
  Autocomplete Requests; any after that are free.
- Coordinates are resolved **only when a user actually picks a suggestion**
  (one Essentials-tier details call per selection), never per keystroke.

## Cost profile (2026 pricing)

| Call | SKU | Free tier | Then |
|---|---|---|---|
| Autocomplete, first 12 per session (all of them if nothing is picked) | Autocomplete Requests | 10,000/month | ~$2.83 / 1,000 |
| Autocomplete, 13th onwards in a session | Session Usage | Unlimited | $0 |
| Selection → coordinates | Place Details Essentials | 10,000/month | ~$5 / 1,000 |

Daily caps (below) limit what this can cost. The old flat $200/month Google credit no
longer exists — free allowances are per-SKU.

## Setup steps

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and
   create (or select) a project.
2. Enable **billing** on the project — a card is required even for free-tier
   usage.
3. **APIs & Services → Library** → enable **"Places API (New)"**.
   Make sure it's the *New* API, not the legacy "Places API".
4. **APIs & Services → Credentials** → **Create credentials → API key**.
5. Recommended: restrict the key via **API restrictions** to
   "Places API (New)" only.
6. Set hard daily caps under **APIs & Services → Quotas** for both
   AutocompletePlacesRequest and GetPlaceRequest. Production uses 1,000/day for
   autocomplete (at worst about $57 a month if hit every day) and 320/day for place
   details (always inside the 10,000 free). The free tier is shared by
   every project on the billing account, and local development uses the same caps.
   Google shares a small daily cap out unevenly between its regions: from Vercel's
   default region (iad1) every search was rejected with 429 after a couple of dozen
   calls project-wide. `client/vercel.json` therefore runs functions in cle1, where
   the same cap works. If searches all return `"source":"nominatim"`, check this first.
   When a cap is hit, search falls back to OpenStreetMap until the quota resets.
7. Set the environment variable wherever the Next.js client is deployed:

   ```
   GOOGLE_PLACES_API_KEY=your-key-here
   ```

   - Vercel: Project Settings → Environment Variables
   - **Never prefix with `NEXT_PUBLIC_`** — the key is used server-side only
     and must not reach the browser bundle.
8. Redeploy / restart the client server.

Production uses the key "Travela production (Places only)" in the Google Cloud
project `project-f2d13d2e-10c6-4f12-a3c` (the one with billing).

## Verifying it works

1. Search a place in the app — suggestions should appear as usual.
2. Check **Cloud Console → APIs & Services → Metrics**: you should see
   Autocomplete requests logging against your key.
3. Test the fallback: break the key (or disable the API) and redeploy.
   Searches must still work via Nominatim. Google is tried again
   30 seconds after a failure.

## Disabling Google

Remove `GOOGLE_PLACES_API_KEY` from the environment and redeploy. Everything
falls back to Nominatim; no code changes needed.

## Relevant code

| File | Purpose |
|---|---|
| `client/app/api/places/route.ts` | Provider chain: Google autocomplete → Nominatim fallback, circuit breaker |
| `client/app/api/places/details/route.ts` | Resolves a selected place ID to coordinates |
| `client/components/place-picker.tsx` | Session token generation, suggestion selection flow |
