import type { JourneyMode } from "@/lib/api-client";
import { parseFlightLink, type ParsedFlightLeg } from "@/lib/flight-link";

/** Known booking sites: a friendly name and, when it's obvious, the travel mode. */
const SITES: { match: RegExp; name: string; mode?: JourneyMode }[] = [
  { match: /(^|\.)google\.[a-z.]+$/, name: "Google" },
  { match: /(^|\.)kayak\./, name: "Kayak", mode: "flight" },
  { match: /(^|\.)skyscanner\./, name: "Skyscanner", mode: "flight" },
  { match: /(^|\.)expedia\./, name: "Expedia" },
  { match: /(^|\.)priceline\./, name: "Priceline" },
  { match: /(^|\.)hopper\./, name: "Hopper", mode: "flight" },
  { match: /(^|\.)united\.com$/, name: "United", mode: "flight" },
  { match: /(^|\.)delta\.com$/, name: "Delta", mode: "flight" },
  { match: /(^|\.)aa\.com$/, name: "American Airlines", mode: "flight" },
  { match: /(^|\.)southwest\.com$/, name: "Southwest", mode: "flight" },
  { match: /(^|\.)alaskaair\.com$/, name: "Alaska Airlines", mode: "flight" },
  { match: /(^|\.)jetblue\.com$/, name: "JetBlue", mode: "flight" },
  { match: /(^|\.)britishairways\.com$/, name: "British Airways", mode: "flight" },
  { match: /(^|\.)lufthansa\.com$/, name: "Lufthansa", mode: "flight" },
  { match: /(^|\.)ryanair\.com$/, name: "Ryanair", mode: "flight" },
  { match: /(^|\.)easyjet\.com$/, name: "easyJet", mode: "flight" },
  { match: /(^|\.)amtrak\.com$/, name: "Amtrak", mode: "train" },
  { match: /(^|\.)thetrainline\.com$|(^|\.)trainline\./, name: "Trainline", mode: "train" },
  { match: /(^|\.)eurostar\.com$/, name: "Eurostar", mode: "train" },
  { match: /(^|\.)sncf-connect\.com$|(^|\.)sncf\./, name: "SNCF", mode: "train" },
  { match: /(^|\.)bahn\.de$/, name: "Deutsche Bahn", mode: "train" },
  { match: /(^|\.)renfe\.com$/, name: "Renfe", mode: "train" },
  { match: /(^|\.)italotreno\.|(^|\.)trenitalia\./, name: "Italian rail", mode: "train" },
  { match: /(^|\.)jrpass\.com$|(^|\.)smart-ex\.jp$/, name: "Japan Rail", mode: "train" },
  { match: /(^|\.)viarail\.ca$/, name: "VIA Rail", mode: "train" },
  { match: /(^|\.)flixbus\./, name: "FlixBus", mode: "bus" },
  { match: /(^|\.)greyhound\./, name: "Greyhound", mode: "bus" },
  { match: /(^|\.)megabus\./, name: "Megabus", mode: "bus" },
  { match: /(^|\.)busbud\./, name: "Busbud", mode: "bus" },
  { match: /(^|\.)wanderu\./, name: "Wanderu" },
  { match: /(^|\.)omio\./, name: "Omio" },
  { match: /(^|\.)12go\./, name: "12Go" },
  { match: /(^|\.)directferries\./, name: "Direct Ferries", mode: "ferry" },
  { match: /(^|\.)ferryhopper\./, name: "Ferryhopper", mode: "ferry" },
  { match: /(^|\.)wsdot\.(wa\.gov|com)$|(^|\.)wsdot\.wa\.gov$/, name: "WA State Ferries", mode: "ferry" },
  { match: /(^|\.)bcferries\.com$/, name: "BC Ferries", mode: "ferry" },
  { match: /(^|\.)aferry\./, name: "AFerry", mode: "ferry" },
  { match: /(^|\.)hertz\./, name: "Hertz", mode: "drive" },
  { match: /(^|\.)enterprise\./, name: "Enterprise", mode: "drive" },
  { match: /(^|\.)avis\./, name: "Avis", mode: "drive" },
  { match: /(^|\.)sixt\./, name: "Sixt", mode: "drive" },
  { match: /(^|\.)turo\.com$/, name: "Turo", mode: "drive" },
  { match: /(^|\.)rentalcars\.com$/, name: "Rentalcars", mode: "drive" },
  { match: /(^|\.)airbnb\./, name: "Airbnb" },
  { match: /(^|\.)booking\.com$/, name: "Booking.com" },
  { match: /(^|\.)vrbo\.com$/, name: "Vrbo" },
  { match: /(^|\.)hotels\.com$/, name: "Hotels.com" },
  { match: /(^|\.)tripadvisor\./, name: "Tripadvisor" },
  { match: /(^|\.)opentable\./, name: "OpenTable" },
  { match: /(^|\.)getyourguide\./, name: "GetYourGuide" },
  { match: /(^|\.)viator\.com$/, name: "Viator" },
];

function toUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
}

/** Friendly name for a link's site: "Google Flights", "Amtrak", or "example.com". */
export function linkSiteName(raw: string): string {
  const url = toUrl(raw);
  if (!url) return "Website";
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (/(^|\.)google\./.test(host)) {
    if (url.pathname.startsWith("/travel/flights")) return "Google Flights";
    if (url.pathname.startsWith("/travel/hotels")) return "Google Hotels";
    if (url.pathname.startsWith("/maps") || host.startsWith("maps.")) return "Google Maps";
  }
  if (host === "maps.app.goo.gl" || host === "goo.gl") return "Google Maps";
  return SITES.find((site) => site.match.test(host))?.name ?? host;
}

const ISO_DATE = /^(\d{4})-?(\d{2})-?(\d{2})(?:T.*)?$/;

function isoFrom(value: string | null): string | undefined {
  const match = value?.trim().match(ISO_DATE);
  if (!match) return undefined;
  const [, y, m, d] = match;
  return Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${y}-${m}-${d}` : undefined;
}

function firstParam(params: URLSearchParams, pattern: RegExp, read: (value: string) => string | undefined, exclude?: RegExp): string | undefined {
  for (const [key, value] of params) {
    if (!pattern.test(key) || exclude?.test(key)) continue;
    const parsed = read(value);
    if (parsed) return parsed;
  }
  return undefined;
}

const iata = (value: string) => (/^[A-Za-z]{3}$/.test(value.trim()) ? value.trim().toUpperCase() : undefined);
const placeText = (value: string) => {
  const text = value.replace(/[+_]/g, " ").trim();
  return text && text.length <= 80 && !/^\d+$/.test(text) ? text : undefined;
};

export interface ParsedBookingLink {
  site: string;
  mode?: JourneyMode;
  origin_code?: string;
  destination_code?: string;
  origin_text?: string;
  destination_text?: string;
  depart_date?: string;
  return_date?: string;
  operator?: string;
  service_number?: string;
  price?: string;
  currency?: string;
  outbound_legs?: ParsedFlightLeg[];
  return_legs?: ParsedFlightLeg[];
  notes?: string;
}

/**
 * Best-effort read of a pasted booking link, from the URL alone (no network).
 * Google Flights links carry the full route; other sites usually carry dates and
 * station/airport codes in their query string.
 */
export function parseBookingLink(raw: string): ParsedBookingLink | null {
  const url = toUrl(raw);
  if (!url) return null;
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  const site = linkSiteName(raw);
  const known = SITES.find((entry) => entry.match.test(host));
  const isGoogleFlights = site === "Google Flights";
  const params = url.searchParams;

  const result: ParsedBookingLink = { site };
  result.mode = isGoogleFlights ? "flight" : known?.mode;
  if (known?.name && known.mode && known.mode !== "flight") result.operator = known.name;

  if (isGoogleFlights || result.mode === "flight" || /air|flight|fly/.test(host)) {
    const flight = parseFlightLink(url.toString());
    if (flight.origin_code || flight.destination_code || flight.flight_number) result.mode ??= "flight";
    Object.assign(result, {
      origin_code: flight.origin_code,
      destination_code: flight.destination_code,
      depart_date: flight.departure_date,
      return_date: flight.return_date,
      operator: flight.airline ?? (known?.mode === "flight" ? known.name : result.operator),
      service_number: flight.flight_number,
      price: flight.price,
      currency: flight.currency,
      outbound_legs: flight.outbound_legs,
      return_legs: flight.return_legs,
      notes: flight.notes,
    });
  }

  const RETURN_KEY = /^(return|inbound|ret|back|end|checkout|check_out|date2|d2)|(return|inbound|back|end)_?date$/i;
  result.return_date ??= firstParam(params, RETURN_KEY, isoFrom);
  // Any other "...date" key (departureDate, rideDate, date1, checkin…) is the departure.
  result.depart_date ??= firstParam(params, /date$|^(departure|outbound|depart|checkin|check_in|date1|d1|leave)/i, isoFrom, RETURN_KEY);
  if (result.depart_date && result.depart_date === result.return_date) delete result.return_date;
  result.origin_code ??= firstParam(params, /^(from|origin|orig|departure_?(airport|station)?|dep)$/i, iata);
  result.destination_code ??= firstParam(params, /^(to|destination|dest|arrival_?(airport|station)?|arr)$/i, iata);
  if (!result.origin_code) result.origin_text = firstParam(params, /^(from|origin|departure_?station|departure_?city)$/i, placeText);
  if (!result.destination_code) result.destination_text = firstParam(params, /^(to|destination|arrival_?station|arrival_?city)$/i, placeText);

  for (const key of Object.keys(result) as (keyof ParsedBookingLink)[]) {
    if (result[key] === undefined) delete result[key];
  }
  return result;
}

/** Short human list of what a link filled in, for the "we found…" hint. */
export function describeParsedLink(parsed: ParsedBookingLink): string | null {
  const route = parsed.origin_code || parsed.destination_code || parsed.origin_text || parsed.destination_text
    ? `${parsed.origin_code ?? parsed.origin_text ?? "?"} → ${parsed.destination_code ?? parsed.destination_text ?? "?"}`
    : null;
  const parts = [
    route,
    parsed.depart_date,
    parsed.return_date ? `return ${parsed.return_date}` : null,
    parsed.service_number,
    parsed.outbound_legs && parsed.outbound_legs.length > 1 ? `${parsed.outbound_legs.length} legs` : null,
    parsed.price ? `${parsed.currency ?? ""} ${parsed.price}`.trim() : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
