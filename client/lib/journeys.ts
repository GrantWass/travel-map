import type { JourneyMode, PlanJourney } from "@/lib/api-client";
import { hasCoordinates } from "@/lib/map-geography";

export const JOURNEY_MODES: { mode: JourneyMode; label: string; verb: string }[] = [
  { mode: "flight", label: "Flight", verb: "Fly" },
  { mode: "drive", label: "Drive", verb: "Drive" },
  { mode: "train", label: "Train", verb: "Train" },
  { mode: "bus", label: "Bus", verb: "Bus" },
  { mode: "ferry", label: "Ferry", verb: "Ferry" },
];

/** All travel shares one color; the icon says which kind it is. */
export const TRAVEL_COLOR = "#0284c7";

export function journeyModeMeta(mode: JourneyMode) {
  return JOURNEY_MODES.find((entry) => entry.mode === mode) ?? JOURNEY_MODES[0];
}

export function journeyEndpoint(journey: Pick<PlanJourney, "origin_label" | "origin_code" | "destination_label" | "destination_code">, end: "origin" | "destination"): string | null {
  const label = end === "origin" ? journey.origin_label : journey.destination_label;
  const code = end === "origin" ? journey.origin_code : journey.destination_code;
  return label?.trim() || code?.trim() || null;
}

/** "SFO → NRT", "Hotel → Museum", or a mode-based fallback. */
export function journeyTitle(journey: PlanJourney): string {
  const from = journeyEndpoint(journey, "origin");
  const to = journeyEndpoint(journey, "destination");
  if (from && to) return `${from} → ${to}`;
  if (from || to) return `${from ?? "?"} → ${to ?? "?"}`;
  return [journey.operator, journey.service_number].filter(Boolean).join(" ") || journeyModeMeta(journey.mode).label;
}

export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds == null) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours} hr${remainder ? ` ${remainder} min` : ""}` : `${minutes} min`;
}

export function formatDistance(meters: number | null | undefined): string | null {
  return meters == null ? null : `${(meters / 1609.344).toFixed(meters < 16_093 ? 1 : 0)} mi`;
}

/** Parses YYYY-MM-DD as a local date so the label never shifts a day. */
export function formatShortDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function normalizeClockTime(value: string | null | undefined): string | undefined {
  const match = value?.match(/^([01]\d|2[0-3]):([0-5]\d)/);
  return match ? `${match[1]}:${match[2]}` : undefined;
}

/** One line of secondary detail: date, time, service, duration, distance. */
export function journeySummary(journey: PlanJourney): string {
  return [
    formatShortDate(journey.depart_date),
    normalizeClockTime(journey.depart_time),
    [journey.operator, journey.service_number].filter(Boolean).join(" ") || null,
    formatDuration(journey.duration_seconds),
    formatDistance(journey.distance_meters),
    journey.return_date ? `return ${formatShortDate(journey.return_date)}` : null,
  ].filter(Boolean).join(" · ");
}

/** Chronological, undated last, stable by id. */
export function sortJourneys(journeys: PlanJourney[]): PlanJourney[] {
  return [...journeys].sort((a, b) => {
    const ak = `${a.depart_date ?? "9999"} ${normalizeClockTime(a.depart_time) ?? "99:99"}`;
    const bk = `${b.depart_date ?? "9999"} ${normalizeClockTime(b.depart_time) ?? "99:99"}`;
    return ak === bk ? a.journey_id - b.journey_id : ak < bk ? -1 : 1;
  });
}

export function hasRouteCoordinates(journey: PlanJourney): journey is PlanJourney & {
  origin_latitude: number; origin_longitude: number; destination_latitude: number; destination_longitude: number;
} {
  return hasCoordinates({ latitude: journey.origin_latitude, longitude: journey.origin_longitude })
    && hasCoordinates({ latitude: journey.destination_latitude, longitude: journey.destination_longitude });
}

/** Journeys drawn as a line; flights are left off the map. */
export function mappedRoutes(journeys: PlanJourney[]) {
  return journeys.filter(hasRouteCoordinates).filter((journey) => journey.mode !== "flight");
}

export function routePoints(journeys: PlanJourney[]): [number, number][] {
  return mappedRoutes(journeys).flatMap((journey): [number, number][] => [
    [journey.origin_latitude, journey.origin_longitude],
    [journey.destination_latitude, journey.destination_longitude],
  ]);
}

/** Directions link for any journey with mapped endpoints (transit for train/bus). */
export function journeyDirectionsUrl(journey: PlanJourney): string | null {
  if (!hasRouteCoordinates(journey) || journey.mode === "flight") return null;
  const params = new URLSearchParams({
    api: "1",
    origin: `${journey.origin_latitude},${journey.origin_longitude}`,
    destination: `${journey.destination_latitude},${journey.destination_longitude}`,
    travelmode: journey.mode === "drive" ? "driving" : "transit",
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function journeyCopyLine(journey: PlanJourney): string {
  const summary = journeySummary(journey);
  return `- ${journeyModeMeta(journey.mode).verb}: ${journeyTitle(journey)}${summary ? ` (${summary})` : ""}`;
}

/** Default itinerary block length: the known duration, rounded up to 15 minutes. */
export function journeyDurationMinutes(journey: PlanJourney): number {
  return journey.duration_seconds ? Math.max(15, Math.ceil(journey.duration_seconds / 900) * 15) : 60;
}
