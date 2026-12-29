"use client";

import { useState } from "react";
import { Bus, Car, ChevronDown, ChevronUp, Loader2, MapPin, Pencil, Plane, Ship, TrainFront, Trash2, X } from "lucide-react";

import ConfirmDialog from "@/components/confirm-dialog";
import PlacePicker from "@/components/place-picker";
import WebsiteChip from "@/components/website-chip";
import { estimatePlanDrive, type FlightLeg, type JourneyMode, type PlanJourney, type PlanJourneyPayload } from "@/lib/api-client";
import type { PlaceOption } from "@/lib/client-types";
import { clearImportedFlightDetails } from "@/lib/flight-import";
import { describeParsedLink, parseBookingLink } from "@/lib/booking-link";
import { TRAVEL_COLOR, JOURNEY_MODES, journeyDirectionsUrl, journeyModeMeta, journeySummary, journeyTitle, normalizeClockTime } from "@/lib/journeys";
import { looksLikeLink, unfurlLink } from "@/lib/link-unfurl";
import { INPUT_CLASS, TEXTAREA_CLASS } from "@/lib/ui-constants";
import { formatFlightPrice } from "@/lib/utils";

export const JOURNEY_ICONS: Record<JourneyMode, typeof Plane> = {
  flight: Plane,
  drive: Car,
  train: TrainFront,
  bus: Bus,
  ferry: Ship,
};

/** A place already in the plan, offered as a one-tap From/To choice. */
export interface PlanPlace {
  key: string;
  kind: "stay" | "activity";
  label: string;
  address: string | null;
  latitude: number;
  longitude: number;
}

const LABEL_CLASS = "text-[10px] font-semibold uppercase tracking-wider text-muted-foreground";

function placeFromJourney(journey: PlanJourney | null | undefined, end: "origin" | "destination"): PlaceOption | null {
  if (!journey) return null;
  const lat = journey[`${end}_latitude`];
  const lng = journey[`${end}_longitude`];
  const label = journey[`${end}_label`];
  if (typeof lat !== "number" || typeof lng !== "number" || !label) return null;
  return { label, address: journey[`${end}_address`] ?? label, latitude: lat, longitude: lng };
}

function normalizeLink(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

type EndpointTab = PlanPlace["kind"] | "search";

/** From/To for ground travel: a stay or activity from the plan, or a search. Folds to one line once chosen. */
function EndpointField({ label, value, onChange, planPlaces }: {
  label: string;
  value: PlaceOption | null;
  onChange: (value: PlaceOption | null) => void;
  planPlaces: PlanPlace[];
}) {
  const isValue = (place: PlanPlace) => value?.label === place.label && value.latitude === place.latitude;
  const tabs = ([["stay", "Stays"], ["activity", "Activities"], ["search", "Search"]] as [EndpointTab, string][])
    .filter(([tab]) => tab === "search" || planPlaces.some((place) => place.kind === tab));
  const [tab, setTab] = useState<EndpointTab>(value ? planPlaces.find(isValue)?.kind ?? "search" : tabs[0][0]);
  const [changing, setChanging] = useState(false);
  const choose = (place: PlaceOption | null) => {
    onChange(place);
    if (place) setChanging(false);
  };

  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col gap-1">
      <span className={LABEL_CLASS}>{label}</span>
      {value && !changing ? (
        <button type="button" onClick={() => setChanging(true)} aria-label={`Change ${label.toLowerCase()}: ${value.label}`} className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-left text-xs hover:bg-secondary">
          <MapPin className="h-3.5 w-3.5 flex-shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{value.label}</span>
          <span className="flex-shrink-0 text-muted-foreground">Change</span>
        </button>
      ) : (
        <>
          {tabs.length > 1 && (
            <div className="flex gap-0.5 rounded-lg bg-secondary/60 p-0.5">
              {tabs.map(([option, name]) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={tab === option}
                  onClick={() => setTab(option)}
                  className={`min-w-0 flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${tab === option ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          {tab === "search" ? (
            <PlacePicker label="" placeholder="Search a city, station, address…" value={value} onChange={choose} mode="address" />
          ) : (
            <ul className="max-h-36 overflow-y-auto overscroll-contain rounded-lg border border-border bg-background p-1">
              {planPlaces.filter((place) => place.kind === tab).map((place) => (
                <li key={place.key}>
                  <button
                    type="button"
                    aria-current={isValue(place) ? "true" : undefined}
                    onClick={() => choose({ label: place.label, address: place.address ?? place.label, latitude: place.latitude, longitude: place.longitude })}
                    className={`block w-full truncate rounded-md px-2 py-1.5 text-left text-xs text-foreground hover:bg-secondary ${isValue(place) ? "bg-primary/10 font-semibold" : ""}`}
                  >
                    {place.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** "Who's going" — empty means everyone. Suggests names already used in the plan. */
function TravelersField({ value, onChange, suggestions }: { value: string[]; onChange: (next: string[]) => void; suggestions: string[] }) {
  const [draft, setDraft] = useState("");
  const has = (name: string) => value.some((v) => v.toLowerCase() === name.toLowerCase());
  const add = (name: string) => {
    const trimmed = name.trim();
    if (trimmed && !has(trimmed)) onChange([...value, trimmed]);
    setDraft("");
  };
  const offered = suggestions.filter((name) => !has(name));
  return (
    <div role="group" aria-label="Who's going" className="flex flex-col gap-1">
      <span className={LABEL_CLASS}>Who&rsquo;s going</span>
      <div className="flex flex-wrap items-center gap-1">
        {value.length === 0 && <span className="rounded-full bg-secondary px-2.5 py-1 text-xs text-foreground">Everyone</span>}
        {value.map((name) => (
          <button key={name} type="button" onClick={() => onChange(value.filter((v) => v !== name))} className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs text-primary-foreground" aria-label={`Remove ${name}`}>
            {name} <X className="h-3 w-3" />
          </button>
        ))}
        {offered.map((name) => (
          <button key={name} type="button" onClick={() => add(name)} className="rounded-full border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground hover:bg-secondary">
            + {name}
          </button>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(draft); }
            if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => draft && add(draft)}
          placeholder={value.length ? "Add person" : "Only some people? Add names"}
          aria-label="Add a traveler"
          className="h-7 min-w-[8rem] flex-1 rounded-full border border-border bg-background px-2.5 text-xs outline-none focus:border-primary"
        />
      </div>
    </div>
  );
}

/**
 * One form for every way of getting around. Paste a booking link and we fill in
 * what it tells us (and pick the mode); otherwise say from, to and when. Built to
 * fit a ~320px drawer: everything stacks or sits in two columns.
 */
export function JourneyForm({ initial, defaultMode = "flight", planPlaces, knownTravelers = [], targetCollectionLabel, onSubmit, onCancel }: {
  initial?: PlanJourney | null;
  defaultMode?: JourneyMode;
  planPlaces: PlanPlace[];
  knownTravelers?: string[];
  targetCollectionLabel: string | null;
  onSubmit: (payload: PlanJourneyPayload) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<JourneyMode>(initial?.mode ?? defaultMode);
  const [linkUrl, setLinkUrl] = useState(initial?.link_url ?? "");
  const [linkHint, setLinkHint] = useState<string | null>(null);
  const [originCode, setOriginCode] = useState(initial?.origin_code ?? "");
  const [destinationCode, setDestinationCode] = useState(initial?.destination_code ?? "");
  const [origin, setOrigin] = useState<PlaceOption | null>(placeFromJourney(initial, "origin"));
  const [destination, setDestination] = useState<PlaceOption | null>(placeFromJourney(initial, "destination"));
  const [departDate, setDepartDate] = useState(/^\d{4}-\d{2}-\d{2}$/.test(initial?.depart_date ?? "") ? initial!.depart_date! : "");
  const [departTime, setDepartTime] = useState(normalizeClockTime(initial?.depart_time) ?? "");
  const [returnDate, setReturnDate] = useState(initial?.return_date ?? "");
  const [showReturn, setShowReturn] = useState(Boolean(initial?.return_date));
  const [outboundLegs, setOutboundLegs] = useState<FlightLeg[]>(initial?.outbound_legs ?? []);
  const [returnLegs, setReturnLegs] = useState<FlightLeg[]>(initial?.return_legs ?? []);
  const [travelers, setTravelers] = useState<string[]>(initial?.travelers ?? []);
  const [operator, setOperator] = useState(initial?.operator ?? "");
  const [serviceNumber, setServiceNumber] = useState(initial?.service_number ?? "");
  const [price, setPrice] = useState(initial?.price ?? "");
  const [currency, setCurrency] = useState(initial?.currency ?? "USD");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [showMore, setShowMore] = useState(Boolean(initial && (initial.operator || initial.service_number || initial.price || initial.notes)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFlight = mode === "flight";

  async function handleLink(value: string) {
    setLinkUrl(value);
    const trimmed = value.trim();
    if (!trimmed) { setLinkHint(null); return; }
    if (!looksLikeLink(trimmed)) return;
    const parsed = parseBookingLink(trimmed);
    if (!parsed) return;

    // Follow the link's mode unless the user already started filling in another one.
    const untouched = !originCode && !destinationCode && !origin && !destination;
    const nextMode = parsed.mode && untouched ? parsed.mode : mode;
    if (nextMode !== mode) setMode(nextMode);
    if (!originCode && parsed.origin_code) setOriginCode(parsed.origin_code);
    if (!destinationCode && parsed.destination_code) setDestinationCode(parsed.destination_code);
    if (!departDate && parsed.depart_date) setDepartDate(parsed.depart_date);
    if (!returnDate && parsed.return_date) { setReturnDate(parsed.return_date); setShowReturn(true); }
    if (parsed.outbound_legs?.length) setOutboundLegs(parsed.outbound_legs);
    if (parsed.return_legs?.length) setReturnLegs(parsed.return_legs);
    if (!operator && parsed.operator) setOperator(parsed.operator);
    if (!serviceNumber && parsed.service_number) setServiceNumber(parsed.service_number);
    if (!price && parsed.price) setPrice(parsed.price);
    if (parsed.currency) setCurrency(parsed.currency);
    if (!notes && parsed.notes) setNotes(parsed.notes);

    const found = describeParsedLink(parsed);
    const stations = nextMode !== "flight" && (parsed.origin_text || parsed.destination_text)
      ? ` Pick ${[parsed.origin_text, parsed.destination_text].filter(Boolean).join(" and ")} below.`
      : "";
    setLinkHint(found ? `From ${parsed.site}: ${found}.${stations}` : `${parsed.site} link saved — add the details below.`);

    if (!found) {
      const preview = await unfurlLink(trimmed);
      if (preview?.title && !operator) setOperator(preview.title.split(/[|(·—-]/)[0].trim().slice(0, 60));
      if (preview?.description && !notes) setNotes(preview.description.slice(0, 280));
      if (preview?.title || preview?.description) setShowMore(true);
    }
  }

  async function submit() {
    const base: PlanJourneyPayload = {
      mode,
      depart_date: departDate || null,
      depart_time: departTime || null,
      travelers,
      operator: operator.trim() || null,
      service_number: mode === "drive" ? null : serviceNumber.trim() || null,
      price: price.trim() || null,
      price_minor: price.trim() && Number.isFinite(Number(price)) ? Math.round(Number(price) * 100) : null,
      currency: price.trim() ? currency : null,
      link_url: normalizeLink(linkUrl),
      notes: notes.trim() || null,
    };

    let payload: PlanJourneyPayload;
    if (isFlight) {
      const from = originCode.trim().toUpperCase();
      const to = destinationCode.trim().toUpperCase();
      if (!from && !to && !base.link_url && !base.service_number) {
        setError("Paste a flight link, or enter where you're flying from and to.");
        return;
      }
      payload = {
        ...base,
        origin_code: from || null, origin_label: from || null,
        destination_code: to || null, destination_label: to || null,
        origin_address: null, origin_latitude: null, origin_longitude: null,
        destination_address: null, destination_latitude: null, destination_longitude: null,
        return_date: showReturn ? returnDate || null : null,
        outbound_legs: outboundLegs, return_legs: showReturn ? returnLegs : [],
        distance_meters: null, duration_seconds: null,
      };
    } else {
      if (!origin || !destination) {
        setError("Choose where you're leaving from and where you're going.");
        return;
      }
      payload = {
        ...base,
        origin_label: origin.label, origin_address: origin.address, origin_latitude: origin.latitude, origin_longitude: origin.longitude, origin_code: null,
        destination_label: destination.label, destination_address: destination.address, destination_latitude: destination.latitude, destination_longitude: destination.longitude, destination_code: null,
        return_date: null, outbound_legs: [], return_legs: [],
        distance_meters: initial?.mode === mode ? initial.distance_meters : null,
        duration_seconds: initial?.mode === mode ? initial.duration_seconds : null,
      };
      const endpointsChanged = !initial || initial.origin_latitude !== origin.latitude || initial.destination_latitude !== destination.latitude
        || initial.origin_longitude !== origin.longitude || initial.destination_longitude !== destination.longitude || initial.mode !== mode;
      if (mode === "drive" && endpointsChanged) {
        setBusy(true);
        try {
          const route = await estimatePlanDrive(
            { origin_latitude: origin.latitude, origin_longitude: origin.longitude },
            { destination_latitude: destination.latitude, destination_longitude: destination.longitude },
          );
          payload.distance_meters = route.distance_meters;
          payload.duration_seconds = route.duration_seconds;
        } catch {
          // Saving matters more than the estimate: keep the drive, just without time/distance.
          payload.distance_meters = null;
          payload.duration_seconds = null;
        } finally {
          setBusy(false);
        }
      } else if (endpointsChanged) {
        payload.distance_meters = null;
        payload.duration_seconds = null;
      }
    }
    setError(null);
    onSubmit(payload);
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="radiogroup" aria-label="How are you travelling?" className="grid grid-cols-5 gap-0.5 rounded-xl bg-secondary/60 p-1">
        {JOURNEY_MODES.map(({ mode: option, label }) => {
          const Icon = JOURNEY_ICONS[option];
          const active = option === mode;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={label}
              onClick={() => { setMode(option); setError(null); }}
              className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium transition-all ${active ? "bg-background text-foreground shadow-sm ring-1 ring-black/5" : "text-muted-foreground hover:text-foreground"}`}
            >
              <Icon className="h-4 w-4" />
              <span className="max-w-full truncate">{label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-1">
        <input
          autoFocus={!initial}
          value={linkUrl}
          onChange={(e) => void handleLink(e.target.value)}
          placeholder={isFlight ? "Paste a Google Flights or airline link" : "Paste a booking link (optional)"}
          type="url"
          aria-label="Booking link"
          className={`${INPUT_CLASS} w-full min-w-0 border-dashed`}
        />
        {linkHint && <p role="status" className="text-[11px] leading-snug text-muted-foreground">{linkHint}</p>}
      </div>

      {isFlight ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_CLASS}>From</span>
            <input value={originCode} onChange={(e) => setOriginCode(e.target.value.toUpperCase().slice(0, 3))} placeholder="SFO" aria-label="From airport" className={`${INPUT_CLASS} w-full uppercase`} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={LABEL_CLASS}>To</span>
            <input value={destinationCode} onChange={(e) => setDestinationCode(e.target.value.toUpperCase().slice(0, 3))} placeholder="NRT" aria-label="To airport" className={`${INPUT_CLASS} w-full uppercase`} />
          </label>
        </div>
      ) : (
        <>
          <EndpointField label="From" value={origin} onChange={setOrigin} planPlaces={planPlaces} />
          <EndpointField label="To" value={destination} onChange={setDestination} planPlaces={planPlaces} />
        </>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="flex min-w-0 flex-col gap-1">
          <span className={LABEL_CLASS}>Date</span>
          <input type="date" value={departDate} onChange={(e) => setDepartDate(e.target.value)} aria-label="Departure date" className={`${INPUT_CLASS} w-full min-w-0`} />
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className={LABEL_CLASS}>Leaves at</span>
          <input type="time" value={departTime} onChange={(e) => setDepartTime(e.target.value)} aria-label="Departure time" className={`${INPUT_CLASS} w-full min-w-0`} />
        </label>
        {isFlight && showReturn && (
          <label className="col-span-2 flex min-w-0 flex-col gap-1">
            <span className={LABEL_CLASS}>Return</span>
            <span className="flex items-center gap-2">
              <input type="date" value={returnDate} min={departDate || undefined} onChange={(e) => setReturnDate(e.target.value)} aria-label="Return date" className={`${INPUT_CLASS} min-w-0 flex-1`} />
              <button type="button" onClick={() => { setShowReturn(false); setReturnDate(""); }} className="flex-shrink-0 text-[11px] text-muted-foreground hover:text-foreground hover:underline">One way</button>
            </span>
          </label>
        )}
      </div>
      {isFlight && !showReturn && (
        <button type="button" onClick={() => setShowReturn(true)} className="-mt-1 w-fit text-xs font-medium text-primary hover:underline">+ Add return flight</button>
      )}

      <TravelersField value={travelers} onChange={setTravelers} suggestions={knownTravelers} />

      <button type="button" onClick={() => setShowMore((v) => !v)} className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground" aria-expanded={showMore}>
        {showMore ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        {isFlight ? "Airline, price & notes" : "Company, price & notes"}
      </button>
      {showMore && (
        <div className="grid grid-cols-2 gap-2">
          <input value={operator} onChange={(e) => setOperator(e.target.value)} placeholder={isFlight ? "Airline" : mode === "drive" ? "Rental company" : "Company"} aria-label="Company" className={`${INPUT_CLASS} min-w-0 ${mode === "drive" ? "col-span-2" : ""}`} />
          {mode !== "drive" && (
            <input value={serviceNumber} onChange={(e) => setServiceNumber(e.target.value)} placeholder={isFlight ? "Flight #" : "Route / train #"} aria-label="Service number" className={`${INPUT_CLASS} min-w-0`} />
          )}
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder={`Price (${currency})`} aria-label="Price" className={`${INPUT_CLASS} col-span-2 min-w-0`} />
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Confirmation #, seats, pickup spot…" aria-label="Notes" className={`${TEXTAREA_CLASS} col-span-2 w-full`} />
        </div>
      )}

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto min-w-0 truncate text-[11px] text-muted-foreground">
          {mode === "drive" ? "Time & distance from Google" : targetCollectionLabel ? `Saving to “${targetCollectionLabel}”` : "Not in any plan"}
        </p>
        <button type="button" onClick={onCancel} className="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary">Cancel</button>
        <button type="button" onClick={() => void submit()} disabled={busy} className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
          {initial ? "Save" : `Add ${journeyModeMeta(mode).label.toLowerCase()}`}
        </button>
      </div>
    </div>
  );
}

function legSummary(legs: FlightLeg[] | null | undefined): string | null {
  if (!legs?.length) return null;
  return legs.map((leg) => [leg.flight_number, `${leg.origin_code}→${leg.destination_code}`].filter(Boolean).join(" ")).join(" · ");
}

/** One card for every journey: mode icon, route, when, and the essentials. */
export function JourneyCard({ journey, planPlaces, knownTravelers = [], isExpanded, onToggleExpanded, onSave, onDelete, moveMenu }: {
  journey: PlanJourney;
  planPlaces: PlanPlace[];
  knownTravelers?: string[];
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onSave: (patch: PlanJourneyPayload) => void;
  onDelete: () => void;
  moveMenu: React.ReactNode;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRemoveLink, setConfirmRemoveLink] = useState(false);
  const meta = journeyModeMeta(journey.mode);
  const Icon = JOURNEY_ICONS[journey.mode];

  if (isEditing) {
    return (
      <div className="rounded-2xl border border-primary/30 bg-secondary/40 p-3">
        <JourneyForm
          initial={journey}
          planPlaces={planPlaces}
          knownTravelers={knownTravelers}
          targetCollectionLabel={journey.collection_name}
          onSubmit={(payload) => { onSave(payload); setIsEditing(false); }}
          onCancel={() => setIsEditing(false)}
        />
      </div>
    );
  }

  const summary = journeySummary(journey);
  const price = formatFlightPrice(journey.price);
  const directions = journeyDirectionsUrl(journey);
  const outbound = legSummary(journey.outbound_legs);
  const inbound = legSummary(journey.return_legs);

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={onToggleExpanded}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggleExpanded(); } }}
        className={`w-full min-w-0 max-w-full [overflow-wrap:anywhere] cursor-pointer rounded-xl border bg-card transition-all ${isExpanded ? "shadow-md" : "border-border hover:-translate-y-px hover:shadow-sm"}`}
        style={isExpanded ? { borderColor: `${TRAVEL_COLOR}80` } : undefined}
      >
        <div className="flex items-center gap-3 p-3">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: `${TRAVEL_COLOR}1a`, color: TRAVEL_COLOR }}>
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <p className="truncate text-sm font-medium text-foreground">{journeyTitle(journey)}</p>
              {price && <span className="max-w-full rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground">{price}</span>}
            </div>
            <p className="truncate text-xs text-muted-foreground">{summary || `${meta.label} · add a date`}</p>
            {(journey.travelers ?? []).length > 0 && (
              <p className="mt-1 flex flex-wrap gap-1">
                {journey.travelers.map((name) => <span key={name} className="rounded-full bg-secondary px-1.5 py-px text-[10px] font-medium text-foreground">{name}</span>)}
              </p>
            )}
          </div>
          {isExpanded ? <ChevronUp className="h-4 w-4 flex-shrink-0 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 flex-shrink-0 text-muted-foreground" />}
        </div>
        {isExpanded && (
          <div className="flex min-w-0 flex-col gap-2 border-t border-border/40 px-3 pb-3 pt-2" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            {outbound && <p className="text-xs text-foreground"><span className={LABEL_CLASS}>Outbound </span>{outbound}</p>}
            {inbound && <p className="text-xs text-foreground"><span className={LABEL_CLASS}>Return </span>{inbound}</p>}
            {journey.notes && <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground">{journey.notes}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {directions && <a href={directions} target="_blank" rel="noreferrer" className="text-xs font-medium hover:underline" style={{ color: TRAVEL_COLOR }}>Directions in Google Maps</a>}
              {journey.link_url && (
                <span className="inline-flex min-w-0 max-w-full items-center gap-1">
                  <WebsiteChip url={journey.link_url} className="min-w-0" />
                  {journey.mode === "flight" && (
                    <button type="button" onClick={() => setConfirmRemoveLink(true)} className="inline-flex items-center rounded-full p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label="Remove link and imported details" title="Remove link and imported details">
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              )}
            </div>
            <div className="flex items-center border-t border-border/40 pt-2">
              <button type="button" onClick={() => setIsEditing(true)} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground">
                <Pencil className="h-3 w-3" /> Edit
              </button>
              <div className="ml-auto flex items-center gap-1">
                {moveMenu}
                <button type="button" onClick={() => setConfirmDelete(true)} aria-label={`Delete ${meta.label.toLowerCase()}`} title="Delete" className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete this ${meta.label.toLowerCase()}?`}
        description="It will be removed from your plan and itinerary."
        onConfirm={() => { onDelete(); setConfirmDelete(false); }}
        onCancel={() => setConfirmDelete(false)}
      />
      <ConfirmDialog
        open={confirmRemoveLink}
        title="Remove this link?"
        description="The link and any details imported from it will be removed. Details you typed yourself are kept."
        confirmLabel="Remove"
        onConfirm={() => { onSave(clearImportedFlightDetails(journey)); setConfirmRemoveLink(false); }}
        onCancel={() => setConfirmRemoveLink(false)}
      />
    </>
  );
}
