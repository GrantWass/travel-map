import { NextResponse } from "next/server";

import { englishAddress, englishPlaceLabel, isLocalScript } from "../../../lib/english-place";

interface NominatimResult {
  display_name?: unknown;
  namedetails?: unknown;
  lat?: unknown;
  lon?: unknown;
  type?: unknown;
  addresstype?: unknown;
}

const CITY_LIKE_TYPES = new Set([
  "city",
  "town",
  "village",
  "suburb",
  "hamlet",
  "municipality",
  "borough",
]);

// ── Google Places provider (optional) ────────────────────────────────────────
//
// When GOOGLE_PLACES_API_KEY is configured, searches go through Google's
// Autocomplete (New) endpoint first and fall back to Nominatim on any failure.
// Coordinates are resolved separately by /api/places/details (one Essentials
// call per selection). Spending is limited by the daily quotas set on the Google
// project, not here: a rejected request only pauses Google briefly, because a
// small daily quota can also reject requests well before it is used up.

declare global {
  var __googlePlacesDisabledUntil: number | undefined;
}

function isGoogleEnabled(): boolean {
  if (!process.env.GOOGLE_PLACES_API_KEY) {
    return false;
  }
  const disabledUntil = globalThis.__googlePlacesDisabledUntil ?? 0;
  return Date.now() >= disabledUntil;
}

const GOOGLE_PAUSE_MS = 30_000;

function pauseGoogle() {
  globalThis.__googlePlacesDisabledUntil = Date.now() + GOOGLE_PAUSE_MS;
}

interface GooglePlacePrediction {
  placeId?: unknown;
  text?: { text?: unknown };
  structuredFormat?: {
    mainText?: { text?: unknown };
    secondaryText?: { text?: unknown };
  };
}

interface GoogleAutocompleteSuggestion extends GooglePlacePrediction {
  placePrediction?: GooglePlacePrediction;
}

async function searchGooglePlaces(
  query: string,
  mode: string,
  nearLat: number | null,
  nearLon: number | null,
  sessionToken: string | null,
): Promise<Array<{ label: string; address: string; placeId: string; needsDetails: true }> | null> {
  try {
    const body: Record<string, unknown> = {
      input: query,
      languageCode: "en",
    };

    if (sessionToken) {
      body.sessionToken = sessionToken;
    }

    if (mode === "address" && nearLat !== null && nearLon !== null) {
      body.locationBias = {
        circle: {
          center: { latitude: nearLat, longitude: nearLon },
          radius: 50_000,
        },
      };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4_000);

    try {
      const response = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": process.env.GOOGLE_PLACES_API_KEY!,
          "X-Goog-FieldMask": [
            "suggestions.placePrediction.placeId",
            "suggestions.placePrediction.text.text",
            "suggestions.placePrediction.structuredFormat.mainText.text",
            "suggestions.placePrediction.structuredFormat.secondaryText.text",
          ].join(","),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        cache: "no-store",
      });

      if (!response.ok) {
        // Quota, billing issue, or outage: serve Nominatim for a moment, then try again.
        if (response.status === 429 || response.status === 403 || response.status >= 500) {
          pauseGoogle();
        }
        return null;
      }

      const payload = (await response.json()) as { suggestions?: GoogleAutocompleteSuggestion[] };
      const suggestions = Array.isArray(payload.suggestions) ? payload.suggestions : [];

      const results = suggestions
        .map((suggestion) => {
          // Autocomplete (New) nests place fields under placePrediction. Keep
          // accepting the old flat shape so cached or proxied responses remain usable.
          const prediction = suggestion.placePrediction ?? suggestion;
          const placeId = typeof prediction.placeId === "string" ? prediction.placeId : null;
          const mainText =
            prediction.structuredFormat?.mainText?.text != null &&
            typeof prediction.structuredFormat.mainText.text === "string"
              ? prediction.structuredFormat.mainText.text
              : null;
          const secondaryText =
            prediction.structuredFormat?.secondaryText?.text != null &&
            typeof prediction.structuredFormat.secondaryText.text === "string"
              ? prediction.structuredFormat.secondaryText.text
              : null;
          const fullText =
            prediction.text?.text != null && typeof prediction.text.text === "string"
              ? prediction.text.text
              : null;

          if (!placeId || (!mainText && !fullText)) {
            return null;
          }

          return {
            label: mainText ?? fullText!,
            address: englishAddress(secondaryText ?? fullText ?? mainText!),
            placeId,
            needsDetails: true as const,
          };
        })
        .filter(
          (item): item is { label: string; address: string; placeId: string; needsDetails: true } =>
            Boolean(item),
        );

      return results.slice(0, 6);
    } finally {
      clearTimeout(timeoutId);
    }
  } catch {
    return null;
  }
}

// ── Nominatim provider ───────────────────────────────────────────────────────

const COUNTY_LIKE_TYPES = new Set(["county"]);

function isCountyLike(value: string): boolean {
  return COUNTY_LIKE_TYPES.has(value) || /\b(county|parish)\b/i.test(value);
}

function toNumber(value: string | null): number | null {
  if (!value) {
    return null;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  return parsed;
}

async function searchNominatim(
  query: string,
  mode: string,
  nearLat: number | null,
  nearLon: number | null,
) {
  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    limit: mode === "city" ? "12" : "8",
    addressdetails: "1",
    namedetails: "1",
    "accept-language": "en",
  });

  if (mode === "address" && nearLat !== null && nearLon !== null) {
    const lonOffset = 0.35;
    const latOffset = 0.25;
    const left = nearLon - lonOffset;
    const right = nearLon + lonOffset;
    const top = Math.min(90, nearLat + latOffset);
    const bottom = Math.max(-90, nearLat - latOffset);

    // A wrapped bias box is ambiguous to the provider; keep this search global.
    if (left >= -180 && right <= 180 && Math.abs(nearLat) <= 90) {
      params.set("viewbox", `${left},${top},${right},${bottom}`);
    }
  }

  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
    cache: "no-store",
    headers: {
      "User-Agent": "travel-map/1.0",
    },
  });

  if (!response.ok) {
    throw new Error("Place search failed");
  }

  const raw = (await response.json()) as NominatimResult[];

  const basePlaces = raw
    .map((item) => {
      const label = typeof item.display_name === "string" ? item.display_name : null;
      const lat = typeof item.lat === "string" ? Number(item.lat) : null;
      const lon = typeof item.lon === "string" ? Number(item.lon) : null;
      const type = typeof item.type === "string" ? item.type : "";
      const addresstype = typeof item.addresstype === "string" ? item.addresstype : "";

      if (
        !label ||
        Number.isNaN(lat) ||
        Number.isNaN(lon) ||
        lat === null ||
        lon === null ||
        isCountyLike(type) ||
        isCountyLike(addresstype)
      ) {
        return null;
      }

      const normalizedLabel = englishPlaceLabel(label, item.namedetails);
      if (!normalizedLabel) {
        return null;
      }

      return {
        label: normalizedLabel,
        latitude: lat,
        longitude: lon,
        address: normalizedLabel,
        type,
        addresstype,
      };
    })
    .filter(
      (place): place is {
        label: string;
        latitude: number;
        longitude: number;
        address: string;
        type: string;
        addresstype: string;
      } => Boolean(place),
    );

  let places = basePlaces;
  if (mode === "city") {
    const filtered = basePlaces.filter(
      (place) => CITY_LIKE_TYPES.has(place.addresstype) || CITY_LIKE_TYPES.has(place.type),
    );
    places = filtered.length > 0 ? filtered : basePlaces;
  }

  return places.slice(0, mode === "city" ? 8 : 6).map((place) => ({
    label: place.label,
    latitude: place.latitude,
    longitude: place.longitude,
    address: place.address,
  }));
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim() ?? "";
  const mode = searchParams.get("mode") === "city" ? "city" : "address";
  const nearLat = toNumber(searchParams.get("near_lat"));
  const nearLon = toNumber(searchParams.get("near_lon"));
  const sessionToken = searchParams.get("session_token");

  if (query.length < 2) {
    return NextResponse.json({ places: [] });
  }

  const cacheHeaders = { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" };

  // Google answers a query typed in a local script in that script, whatever
  // language is asked for. Nominatim has English names, so it goes first there.
  const localQuery = isLocalScript(query);
  if (localQuery) {
    const places = await searchNominatim(query, mode, nearLat, nearLon).catch(() => []);
    if (places.length > 0) {
      return NextResponse.json({ places, source: "nominatim" }, { headers: cacheHeaders });
    }
  }

  // Primary: Google Places autocomplete (when configured and healthy).
  if (isGoogleEnabled()) {
    const googleResults = await searchGooglePlaces(query, mode, nearLat, nearLon, sessionToken);
    if (googleResults && googleResults.length > 0) {
      return NextResponse.json({ places: googleResults, source: "google" }, { headers: cacheHeaders });
    }
    // fall through to Nominatim
  }

  try {
    const places = await searchNominatim(query, mode, nearLat, nearLon);
    // Standing in for Google: don't let the edge keep these after Google is back.
    const standIn = Boolean(process.env.GOOGLE_PLACES_API_KEY);
    return NextResponse.json(
      { places, source: "nominatim" },
      { headers: standIn ? { "Cache-Control": "public, s-maxage=30" } : cacheHeaders },
    );
  } catch {
    return NextResponse.json({ error: "Could not load places right now." }, { status: 502 });
  }
}
