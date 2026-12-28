import { NextResponse } from "next/server";

import { englishPlaceLabel } from "../../../../lib/english-place";

interface ReverseResponse {
  display_name?: unknown;
  namedetails?: unknown;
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

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const lat = toNumber(searchParams.get("lat"));
  const lon = toNumber(searchParams.get("lon"));

  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ error: "lat and lon are required" }, { status: 400 });
  }

  try {
    const params = new URLSearchParams({
      format: "jsonv2",
      lat: `${lat}`,
      lon: `${lon}`,
      zoom: "18",
      addressdetails: "1",
      namedetails: "1",
      "accept-language": "en",
    });

    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {
      cache: "no-store",
      headers: {
        "User-Agent": "travel-map/1.0",
      },
    });

    if (!response.ok) {
      throw new Error("Reverse lookup failed");
    }

    const payload = (await response.json()) as ReverseResponse;
    const label = typeof payload.display_name === "string" ? payload.display_name : null;

    if (!label) {
      throw new Error("No label found");
    }

    const normalizedLabel = englishPlaceLabel(label, payload.namedetails);
    if (!normalizedLabel) {
      throw new Error("No normalized label found");
    }

    return NextResponse.json(
      {
        place: {
          label: normalizedLabel,
          address: normalizedLabel,
          latitude: lat,
          longitude: lon,
        },
      },
      // Reverse geocodes for a given coordinate are stable — cache at the edge.
      { headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" } },
    );
  } catch {
    return NextResponse.json({ error: "Could not resolve this pin to an address." }, { status: 502 });
  }
}
