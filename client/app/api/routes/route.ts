import { NextResponse } from "next/server";

interface RouteRequest {
  origin?: { latitude?: unknown; longitude?: unknown };
  destination?: { latitude?: unknown; longitude?: unknown };
}

interface GoogleRouteResponse {
  routes?: Array<{ distanceMeters?: number; duration?: string }>;
  error?: { message?: string };
}

function coordinate(value: unknown, min: number, max: number): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export async function POST(request: Request) {
  const apiKey = process.env.GOOGLE_ROUTES_API_KEY ?? process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Google Routes is not configured." }, { status: 503 });
  }

  const authorization = request.headers.get("authorization");
  if (!authorization) {
    return NextResponse.json({ error: "Sign in to calculate a drive." }, { status: 401 });
  }

  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:5001";
  try {
    const authResponse = await fetch(`${apiBaseUrl}/me`, {
      headers: { Authorization: authorization },
      cache: "no-store",
    });
    if (!authResponse.ok) {
      return NextResponse.json({ error: "Sign in to calculate a drive." }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: "Could not verify your session." }, { status: 503 });
  }

  const body = (await request.json().catch(() => null)) as RouteRequest | null;
  const originLatitude = coordinate(body?.origin?.latitude, -90, 90);
  const originLongitude = coordinate(body?.origin?.longitude, -180, 180);
  const destinationLatitude = coordinate(body?.destination?.latitude, -90, 90);
  const destinationLongitude = coordinate(body?.destination?.longitude, -180, 180);
  if ([originLatitude, originLongitude, destinationLatitude, destinationLongitude].some((value) => value === null)) {
    return NextResponse.json({ error: "Valid origin and destination coordinates are required." }, { status: 400 });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: originLatitude, longitude: originLongitude } } },
        destination: { location: { latLng: { latitude: destinationLatitude, longitude: destinationLongitude } } },
        travelMode: "DRIVE",
        units: "IMPERIAL",
      }),
      signal: controller.signal,
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => ({}))) as GoogleRouteResponse;
    const route = payload.routes?.[0];
    if (!response.ok || !route) {
      return NextResponse.json(
        { error: payload.error?.message ?? "Google could not calculate this drive." },
        { status: response.status >= 400 && response.status < 500 ? 400 : 502 },
      );
    }

    const durationSeconds = Number.parseInt(route.duration?.replace(/s$/, "") ?? "", 10);
    return NextResponse.json({
      distance_meters: Number.isFinite(route.distanceMeters) ? route.distanceMeters : null,
      duration_seconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
    });
  } catch {
    return NextResponse.json({ error: "Google Routes is temporarily unavailable." }, { status: 502 });
  } finally {
    clearTimeout(timeoutId);
  }
}
