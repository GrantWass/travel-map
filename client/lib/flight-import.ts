import { parseFlightLink, type ParsedFlightLeg, type ParsedFlightLink } from "@/lib/flight-link";
import type { FlightLeg, PlanJourney, PlanJourneyPayload } from "@/lib/api-client";

function sameText(stored: string | null | undefined, imported: string | undefined): boolean {
  return Boolean(stored && imported && stored.trim().toLowerCase() === imported.trim().toLowerCase());
}

function sameLegs(stored: FlightLeg[] | undefined, imported: ParsedFlightLeg[] | undefined): boolean {
  if (!stored?.length || !imported?.length || stored.length !== imported.length) return false;
  return stored.every((leg, index) => {
    const other = imported[index];
    return (
      (leg.flight_number ?? "").toLowerCase() === (other.flight_number ?? "").toLowerCase() &&
      leg.origin_code === other.origin_code &&
      leg.destination_code === other.destination_code &&
      leg.departure_date === other.departure_date
    );
  });
}

/**
 * Builds the update that strips a flight's link plus only the details that link
 * supplied. A field the user typed over no longer matches the parsed value, so
 * it is left alone rather than silently deleted.
 */
export function clearImportedFlightDetails(flight: PlanJourney): PlanJourneyPayload {
  const parsed: ParsedFlightLink = flight.link_url ? parseFlightLink(flight.link_url) : {};
  const patch: PlanJourneyPayload = { link_url: null };

  if (sameText(flight.operator, parsed.airline)) patch.operator = null;
  if (sameText(flight.service_number, parsed.flight_number)) patch.service_number = null;
  for (const end of ["origin", "destination"] as const) {
    const code = parsed[`${end}_code`];
    if (sameText(flight[`${end}_code`], code)) {
      patch[`${end}_code`] = null;
      if (sameText(flight[`${end}_label`], code)) patch[`${end}_label`] = null;
    }
  }
  if (sameText(flight.return_date, parsed.return_date)) patch.return_date = null;
  if (sameText(flight.notes, parsed.notes)) patch.notes = null;
  if (sameText(flight.price, parsed.price)) {
    patch.price = null;
    patch.price_minor = null;
    patch.currency = null;
  }
  if (sameText(flight.depart_date, parsed.departure_date)) patch.depart_date = null;
  if (sameLegs(flight.outbound_legs, parsed.outbound_legs)) patch.outbound_legs = [];
  if (sameLegs(flight.return_legs, parsed.return_legs)) patch.return_legs = [];

  return patch;
}
