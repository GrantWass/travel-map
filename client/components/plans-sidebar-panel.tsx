"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  BedDouble,
  LogOut,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  FolderOpen,
  MapPin,
  Notebook,
  Plane,
  Plus,
  Trash2,
  X,
} from "lucide-react";

import { ScrollArea } from "@/components/ui/scroll-area";
import ConfirmDialog from "@/components/confirm-dialog";
import PlanItinerary, { type PlanItinerarySource } from "@/components/plan-itinerary";
import { ShareMenu } from "@/components/plan-sharing";
import { CustomStopCard, MoveMenu, SavedStopActions, StopForm, type CustomItemPayload, type StopType } from "@/components/plan-stop-cards";
import { hasCoordinates } from "@/lib/map-geography";
import StopItemCard, { ACTIVITY_CARD_CONFIG, LODGING_CARD_CONFIG, StopSection } from "@/components/stop-item-card";
import { JourneyCard, JourneyForm, type PlanPlace } from "@/components/journey-form";
import { INPUT_CLASS } from "@/lib/ui-constants";
import { type SharedPlanCollection, type CustomPlanItem, type PlanCollectionDetail, type PlanJourney, type PlanJourneyPayload } from "@/lib/api-client";
import { formatShortDate, journeyCopyLine, journeyDurationMinutes, journeyModeMeta, journeySummary, journeyTitle, normalizeClockTime, sortJourneys } from "@/lib/journeys";
import type { SavedActivityEntry, SavedLodgingEntry } from "@/lib/client-types";
import { ALL_PLANS_COLLECTION_SCOPE } from "@/stores/trip-map-store";

function mapPoint(latitude?: number | null, longitude?: number | null): [number, number][] {
  const point = { latitude, longitude };
  return hasCoordinates(point) ? [[point.latitude, point.longitude]] : [];
}

function formatPlanDateRange(start: string | null | undefined, end: string | null | undefined): string | null {
  const from = start ? formatShortDate(start) : null;
  const to = end ? formatShortDate(end) : null;
  if (from && to) return `${from} – ${to}`;
  return from ?? to;
}

export interface PlansSidebarPanelProps {
  error?: string | null;
  savedActivities: SavedActivityEntry[];
  savedLodgings: SavedLodgingEntry[];
  customItems: CustomPlanItem[];
  journeys: PlanJourney[];
  collections: string[];
  collectionDetails?: PlanCollectionDetail[];
  sharedPlan?: SharedPlanCollection;
  sharedCollections: SharedPlanCollection[];
  onOpenSharedPlan: (plan: SharedPlanCollection) => void;
  onCloseSharedPlan: () => void;
  onLeaveSharedPlan: (plan: SharedPlanCollection) => void;
  onClose: () => void;
  onOpenTrip: (tripId: number) => void;
  onToggleSavedActivity: (activityId: number) => void;
  onToggleSavedLodging: (lodgingId: number) => void;
  onCreateCollection: (name: string) => void;
  onDeleteCollection: (name: string) => void;
  onMoveActivity: (activityId: number, collectionName: string | null) => void;
  onMoveLodging: (lodgingId: number, collectionName: string | null) => void;
  onAddCustomItem: (payload: CustomItemPayload) => void;
  onUpdateCustomItem: (itemId: number, patch: CustomItemPayload) => void;
  onDeleteCustomItem: (itemId: number) => void;
  onMoveCustomItem: (itemId: number, collectionName: string | null) => void;
  onAddJourney: (payload: PlanJourneyPayload) => void;
  onUpdateJourney: (journeyId: number, patch: PlanJourneyPayload) => void;
  onDeleteJourney: (journeyId: number) => void;
  onUpdateCollectionDates: (name: string, startDate: string | null, endDate: string | null) => void;
  onSelectCollection: (name: string | null) => void;
  /** The expanded item, shared with the map so a pin can open its card. */
  openItemKey: string | null;
  /** Expand an item (or none) and center the map on its places; no places means the whole plan. */
  onOpenItem: (key: string | null, points: [number, number][]) => void;
  /** On phones the map covers this list. */
  mapCoversList: boolean;
}

type AddKind = StopType | "travel";

export default function PlansSidebarPanel({
  error,
  savedActivities,
  savedLodgings,
  customItems,
  journeys,
  collections,
  collectionDetails,
  sharedPlan,
  sharedCollections,
  onOpenSharedPlan,
  onCloseSharedPlan,
  onLeaveSharedPlan,
  onClose,
  onOpenTrip,
  onToggleSavedActivity,
  onToggleSavedLodging,
  onCreateCollection,
  onDeleteCollection,
  onMoveActivity,
  onMoveLodging,
  onAddCustomItem,
  onUpdateCustomItem,
  onDeleteCustomItem,
  onMoveCustomItem,
  onAddJourney,
  onUpdateJourney,
  onDeleteJourney,
  onUpdateCollectionDates,
  onSelectCollection,
  openItemKey,
  onOpenItem,
  mapCoversList,
}: PlansSidebarPanelProps) {
  const [newCollectionName, setNewCollectionName] = useState("");
  const [showNewCollectionInput, setShowNewCollectionInput] = useState(false);
  const [copiedItinerary, setCopiedItinerary] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // The one open add form: which plan it targets (null = Unsorted) and what kind of item.
  const [adding, setAdding] = useState<{ target: string | null; kind: AddKind } | null>(null);
  const [openCollection, setOpenCollection] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [dateEditorFor, setDateEditorFor] = useState<string | null>(null);
  const [draftStartDate, setDraftStartDate] = useState("");
  const [draftEndDate, setDraftEndDate] = useState("");
  const [collapsedCollectionKeys, setCollapsedCollectionKeys] = useState<Set<string>>(() => new Set());
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDeleteCollectionName, setConfirmDeleteCollectionName] = useState<string | null>(null);

  const totalCount = savedActivities.length + savedLodgings.length + customItems.length + journeys.length;

  function flash(message: string) {
    setStatus(message);
    window.setTimeout(() => setStatus(null), 2500);
  }

  function startAdding(target: string | null, kind: AddKind) {
    setShowNewCollectionInput(false);
    setAdding((current) => (current?.target === target && current.kind === kind ? null : { target, kind }));
  }

  function openPlan(name: string | null) {
    setAdding(null);
    setDateEditorFor(null);
    setOpenCollection(name);
    onSelectCollection(name ?? ALL_PLANS_COLLECTION_SCOPE);
  }

  function savePlanDates(name: string) {
    if (draftStartDate && draftEndDate && draftEndDate < draftStartDate) {
      setActionError("The end date can't be before the start date.");
      return;
    }
    setActionError(null);
    onUpdateCollectionDates(name, draftStartDate || null, draftEndDate || null);
    setDateEditorFor(null);
  }

  function handleCreateCollection() {
    const name = newCollectionName.trim();
    if (!name) return;
    onCreateCollection(name);
    setNewCollectionName("");
    setShowNewCollectionInput(false);
    openPlan(name);
    flash(`Created “${name}”. Add your first item below.`);
  }

  const allCollectionNames = [
    ...new Set([
      ...collections,
      ...savedActivities.map((a) => a.collectionName),
      ...savedLodgings.map((l) => l.collectionName),
      ...customItems.map((item) => item.collection_name),
      ...journeys.map((journey) => journey.collection_name),
    ].filter(Boolean) as string[]),
  ].sort();

  /** Everything filed under one plan (null = Unsorted). */
  function itemsIn(collection: string | null) {
    const matches = (value: string | null | undefined) => (value || null) === collection;
    const custom = customItems.filter((c) => matches(c.collection_name));
    const items = {
      activities: savedActivities.filter((a) => matches(a.collectionName)),
      lodgings: savedLodgings.filter((l) => matches(l.collectionName)),
      customActivities: custom.filter((c) => c.item_type !== "lodging"),
      customLodgings: custom.filter((c) => c.item_type === "lodging"),
      journeys: sortJourneys(journeys.filter((j) => matches(j.collection_name))),
    };
    const count = items.activities.length + items.lodgings.length + custom.length + items.journeys.length;
    return { ...items, custom, count };
  }

  const hasUnsorted = itemsIn(null).count > 0;

  /** Mapped places in a plan, offered as one-tap From/To choices when adding travel. */
  function planPlacesFor(collection: string | null): PlanPlace[] {
    const { activities, lodgings, custom } = itemsIn(collection);
    const toPlace = (kind: PlanPlace["kind"], key: string, label: string, address: string | null | undefined, lat: unknown, lng: unknown): PlanPlace[] =>
      typeof lat === "number" && typeof lng === "number" ? [{ kind, key, label, address: address ?? null, latitude: lat, longitude: lng }] : [];
    return [
      ...lodgings.flatMap(({ lodging: l }) => toPlace("stay", `lodging-${l.lodge_id}`, l.title || "Untitled stay", l.address, l.latitude, l.longitude)),
      ...custom.flatMap((c) => toPlace(c.item_type === "lodging" ? "stay" : "activity", `custom-${c.custom_item_id}`, c.title || "Untitled place", c.address, c.latitude, c.longitude)),
      ...activities.flatMap(({ activity: a }) => toPlace("activity", `activity-${a.activity_id}`, a.title || "Untitled activity", a.address, a.latitude, a.longitude)),
    ];
  }

  async function handleCopyItinerary() {
    if (totalCount === 0) return;
    const sections: string[] = ["My Travel Plans", ""];

    for (const col of [...allCollectionNames, ...(hasUnsorted ? [null] : [])]) {
      const items = itemsIn(col);
      if (items.count === 0) continue;
      sections.push(col ?? "Unsorted");
      for (const journey of items.journeys) sections.push(journeyCopyLine(journey));
      for (const { activity } of items.activities) sections.push(`- Do: ${activity.title || "Untitled activity"}${activity.address ? ` (${activity.address})` : ""}`);
      for (const { lodging } of items.lodgings) sections.push(`- Stay: ${lodging.title || "Untitled stay"}${lodging.address ? ` (${lodging.address})` : ""}`);
      for (const item of items.custom) sections.push(`- ${item.item_type === "lodging" ? "Stay" : "Do"}: ${item.title}${item.address ? ` (${item.address})` : ""}`);
      sections.push("");
    }

    try {
      await navigator.clipboard.writeText(sections.join("\n"));
      setCopiedItinerary(true);
      window.setTimeout(() => setCopiedItinerary(false), 2000);
    } catch {
      setActionError("Couldn't copy your plans — the browser blocked clipboard access.");
    }
  }

  /** Opening an item centers the map on it; closing it goes back to the whole plan. */
  function toggleExpanded(itemKey: string, points: [number, number][]) {
    const closing = openItemKey === itemKey;
    onOpenItem(closing ? null : itemKey, closing ? [] : points);
  }

  function savedRow(entry: SavedActivityEntry | SavedLodgingEntry) {
    const isActivity = "activity" in entry;
    const item = isActivity ? entry.activity : entry.lodging;
    const id = isActivity ? entry.activity.activity_id : entry.lodging.lodge_id;
    const itemKey = `${isActivity ? "activity" : "stay"}-${id}`;
    return (
      <StopItemCard
        key={itemKey}
        id={`plan-item-${itemKey}`}
        item={item}
        thumbnailUrl={item.thumbnail_url || entry.tripThumbnail}
        isExpanded={openItemKey === itemKey}
        onSelect={() => toggleExpanded(itemKey, mapPoint(item.latitude, item.longitude))}
        config={isActivity ? ACTIVITY_CARD_CONFIG : LODGING_CARD_CONFIG}
        actions={
          <SavedStopActions
            entry={entry}
            collections={allCollectionNames}
            currentCollection={entry.collectionName}
            onOpenTrip={() => onOpenTrip(entry.tripId)}
            onRemove={() => (isActivity ? onToggleSavedActivity(id) : onToggleSavedLodging(id))}
            onMove={sharedPlan ? undefined : (col) => (isActivity ? onMoveActivity(id, col) : onMoveLodging(id, col))}
          />
        }
      />
    );
  }

  function customRow(item: CustomPlanItem) {
    const itemKey = `custom-${item.custom_item_id}`;
    return (
      <CustomStopCard
        key={itemKey}
        item={item}
        collections={allCollectionNames}
        isExpanded={openItemKey === itemKey}
        onToggleExpanded={() => toggleExpanded(itemKey, mapPoint(item.latitude, item.longitude))}
        onSave={(patch) => onUpdateCustomItem(item.custom_item_id, patch)}
        onDelete={() => onDeleteCustomItem(item.custom_item_id)}
        onMove={sharedPlan ? undefined : (col) => onMoveCustomItem(item.custom_item_id, col)}
      />
    );
  }

  function journeyRow(journey: PlanJourney, planPlaces: PlanPlace[]) {
    const itemKey = `journey-${journey.journey_id}`;
    return (
      <JourneyCard
        key={itemKey}
        journey={journey}
        planPlaces={planPlaces}
        isExpanded={openItemKey === itemKey}
        onToggleExpanded={() => toggleExpanded(itemKey, [
          ...mapPoint(journey.origin_latitude, journey.origin_longitude),
          ...mapPoint(journey.destination_latitude, journey.destination_longitude),
        ])}
        onSave={(patch) => onUpdateJourney(journey.journey_id, patch)}
        onDelete={() => onDeleteJourney(journey.journey_id)}
        moveMenu={!sharedPlan && <MoveMenu collections={allCollectionNames} currentCollection={journey.collection_name} onMove={(col) => onUpdateJourney(journey.journey_id, { collection_name: col })} />}
      />
    );
  }

  // A pin on the map can open a card that is scrolled away or inside a collapsed plan.
  const openItemCollection = [
    ...customItems.map((item) => ({ key: `custom-${item.custom_item_id}`, collection: item.collection_name })),
    ...savedActivities.map((entry) => ({ key: `activity-${entry.activity.activity_id}`, collection: entry.collectionName })),
    ...savedLodgings.map((entry) => ({ key: `stay-${entry.lodging.lodge_id}`, collection: entry.collectionName })),
    ...journeys.map((journey) => ({ key: `journey-${journey.journey_id}`, collection: journey.collection_name })),
  ].filter(({ key }) => key === openItemKey).map(({ collection }) => collection ?? "")[0];
  useEffect(() => {
    if (!openItemKey || openItemCollection === undefined || mapCoversList) return;
    setCollapsedCollectionKeys((current) => {
      if (!current.has(openItemCollection)) return current;
      const next = new Set(current);
      next.delete(openItemCollection);
      return next;
    });
    // Let the card expand first, so all of it is brought into view.
    const timer = window.setTimeout(() => document.getElementById(`plan-item-${openItemKey}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
    return () => window.clearTimeout(timer);
  }, [openItemKey, openItemCollection, mapCoversList]);

  /** Travel (in date order), stays and activities for one plan. Empty sections are hidden. */
  function renderSections(name: string | null) {
    const items = itemsIn(name);
    const places = planPlacesFor(name);
    return (
      <>
        <StopSection title={<><Plane className="h-3.5 w-3.5 text-sky-500" /> <span className="text-sky-700">Travel</span></>}>
          {items.journeys.map((journey) => journeyRow(journey, places))}
        </StopSection>
        <StopSection title={<><BedDouble className="h-3.5 w-3.5 text-stay" /> <span className="text-stay-ink">Stays</span></>}>
          {[...items.lodgings.map(savedRow), ...items.customLodgings.map(customRow)]}
        </StopSection>
        <StopSection title={<><MapPin className="h-3.5 w-3.5 text-activity" /> <span className="text-activity-ink">Activities</span></>}>
          {[...items.activities.map(savedRow), ...items.customActivities.map(customRow)]}
        </StopSection>
      </>
    );
  }

  /** One-tap add bar shared by the overview (adds to Unsorted) and a plan's detail view. */
  function renderAddBar(target: string | null) {
    const kinds: { kind: AddKind; label: string; icon: typeof MapPin }[] = [
      { kind: "activity", label: "Activity", icon: MapPin },
      { kind: "lodging", label: "Stay", icon: BedDouble },
      { kind: "travel", label: "Travel", icon: Plane },
    ];
    return (
      <div className="grid grid-cols-3 gap-1.5 border-b border-border px-4 py-3">
        {kinds.map(({ kind, label, icon: Icon }) => {
          const active = adding?.target === target && adding.kind === kind;
          return (
            <button
              key={kind}
              type="button"
              onClick={() => startAdding(target, kind)}
              aria-label={`Add ${label.toLowerCase()}`}
              aria-pressed={active}
              className={`flex h-14 flex-col items-center justify-center gap-1 rounded-xl border text-[11px] font-semibold transition-colors ${
                active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-secondary"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          );
        })}
      </div>
    );
  }

  function renderAddForm(target: string | null) {
    if (!adding || adding.target !== target) return null;
    const where = target ?? "Unsorted";
    const done = (message: string) => {
      setAdding(null);
      flash(message);
    };
    let form: ReactNode;
    if (adding.kind === "travel") {
      form = (
        <JourneyForm
          planPlaces={planPlacesFor(target)}
          targetCollectionLabel={target}
          onSubmit={(payload) => { onAddJourney({ ...payload, collection_name: target }); done(`Added ${journeyModeMeta(payload.mode ?? "flight").label.toLowerCase()} to ${where}.`); }}
          onCancel={() => setAdding(null)}
        />
      );
    } else {
      form = (
        <StopForm
          key={`${where}-${adding.kind}`}
          defaultType={adding.kind}
          targetCollectionLabel={target}
          onSubmit={(payload) => { onAddCustomItem({ ...payload, collection_name: target }); done(`Added ${payload.title} to ${where}.`); }}
          onCancel={() => setAdding(null)}
        />
      );
    }
    return <div className="border-b border-border bg-card px-4 py-3">{form}</div>;
  }

  function renderBanners() {
    return (
      <>
        {status && <div role="status" className="border-b border-success/20 bg-success/10 px-4 py-2 text-xs font-medium text-foreground">{status}</div>}
        {error && <div className="border-b border-destructive/20 bg-destructive/10 px-5 py-2 text-xs text-destructive">{error}</div>}
        {actionError && (
          <div role="alert" className="flex items-center gap-2 border-b border-destructive/20 bg-destructive/10 px-5 py-2 text-xs text-destructive">
            <span className="min-w-0 flex-1">{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss error" className="flex-shrink-0 rounded-full p-0.5 hover:bg-destructive/10">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </>
    );
  }

  /** Trip-like detail view for one plan. */
  function renderCollectionDetail(name: string) {
    const detail = collectionDetails?.find((entry) => entry.name === name);
    const items = itemsIn(name);
    const dateRange = formatPlanDateRange(detail?.start_date, detail?.end_date);
    const itinerarySources: PlanItinerarySource[] = [
      ...items.activities.map((entry) => ({ sourceType: "activity" as const, sourceId: entry.activity.activity_id, title: entry.activity.title || "Untitled activity", detail: entry.activity.address, details: { stop: entry.activity }, scheduleType: "time" as const })),
      ...items.lodgings.map((entry) => ({ sourceType: "lodging" as const, sourceId: entry.lodging.lodge_id, title: entry.lodging.title || "Untitled stay", detail: entry.lodging.address, details: { stop: entry.lodging }, scheduleType: "night" as const })),
      ...items.custom.map((item) => ({ sourceType: "custom" as const, sourceId: item.custom_item_id, title: item.title || "Untitled item", detail: item.address, details: { stop: { title: item.title, address: item.address, link_url: item.link_url, description: item.description || item.notes } }, scheduleType: item.item_type === "lodging" ? "night" as const : "time" as const })),
      ...items.journeys.map((journey) => ({ sourceType: "journey" as const, sourceId: journey.journey_id, title: journeyTitle(journey), detail: journeySummary(journey), details: { journey }, scheduleType: "time" as const, defaultTime: normalizeClockTime(journey.depart_time), defaultDurationMinutes: journeyDurationMinutes(journey), journeyMode: journey.mode, defaultDate: journey.depart_date ?? undefined, returnDate: journey.return_date ?? undefined })),
    ];

    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-14 flex-shrink-0 items-center justify-between gap-2 py-2 border-b border-border/40 px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => sharedPlan ? onCloseSharedPlan() : openPlan(null)}
              className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground transition-all duration-200 hover:bg-secondary hover:shadow-sm hover:text-foreground"
              aria-label="Back to all plans"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 flex-col">
              <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">{name}</h2>
              <button
                type="button"
                onClick={() => {
                  setDraftStartDate(detail?.start_date ?? "");
                  setDraftEndDate(detail?.end_date ?? "");
                  setDateEditorFor(dateEditorFor === name ? null : name);
                }}
                className="w-fit text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                aria-label={dateRange ? `Trip dates ${dateRange}. Edit dates` : "Set trip dates for this plan"}
              >
                {dateRange ?? "+ Add dates"}
              </button>
            </div>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1">
            <PlanItinerary key={name} collectionName={name} sharedCollectionId={sharedPlan?.collection_id} sources={itinerarySources} defaultStartDate={detail?.start_date} defaultEndDate={detail?.end_date} />
            {sharedPlan ? (
              <button
                type="button"
                onClick={() => setConfirmLeave(true)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                aria-label={`Leave plan "${name}"`}
                title="Leave plan"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : (
              <>
                <ShareMenu key={name} collectionName={name} onError={setActionError} />
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCollectionName(name)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                  aria-label={`Delete plan "${name}"`}
                  title="Delete plan"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {dateEditorFor === name && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border/40 bg-secondary/20 px-4 py-2">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="plan-start-date">Start</label>
            <input id="plan-start-date" type="date" value={draftStartDate} onChange={(e) => setDraftStartDate(e.target.value)} className={`${INPUT_CLASS} h-8 w-auto`} />
            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="plan-end-date">End</label>
            <input id="plan-end-date" type="date" value={draftEndDate} min={draftStartDate || undefined} onChange={(e) => setDraftEndDate(e.target.value)} className={`${INPUT_CLASS} h-8 w-auto`} />
            <div className="ml-auto flex items-center gap-2">
              <button type="button" onClick={() => setDateEditorFor(null)} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary">Cancel</button>
              <button type="button" onClick={() => savePlanDates(name)} className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground">Save</button>
            </div>
          </div>
        )}

        {renderAddBar(name)}
        {renderBanners()}

        <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-hidden bg-secondary" viewportClassName="[&>div]:!block [&>div]:!w-full [&>div]:!min-w-0 [&>div]:max-w-full">
          {renderAddForm(name)}
          <div className="flex w-full min-w-0 max-w-full flex-col gap-5 p-4 max-md:pb-44">
            {items.count === 0 && !adding ? (
              <div className="rounded-2xl border border-dashed border-primary/20 bg-primary/5 p-4">
                <p className="text-sm font-semibold text-foreground">This plan is empty</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  Add how you&rsquo;re getting there, where you&rsquo;re staying and things to do above — or save places from any trip on the map. Then open the itinerary to lay it out day by day.
                </p>
              </div>
            ) : (
              renderSections(name)
            )}
          </div>
        </ScrollArea>
      </div>
    );
  }

  /** Collapsible summary of one plan in the overview list. */
  function renderCollectionSection(name: string | null) {
    const { count } = itemsIn(name);
    const collectionKey = name ?? "";
    const collapsed = collapsedCollectionKeys.has(collectionKey);
    const expanded = !collapsed && count > 0;
    const label = name ?? "Unsorted";
    const toggleCollapsed = () =>
      setCollapsedCollectionKeys((current) => {
        const next = new Set(current);
        if (next.has(collectionKey)) next.delete(collectionKey);
        else next.add(collectionKey);
        return next;
      });

    return (
      <section key={collectionKey} aria-label={label} className={`min-w-0 max-w-full rounded-xl border bg-card shadow-sm ${expanded ? "border-primary/30" : "border-border"}`}>
        <div className={`flex items-center gap-1.5 rounded-xl px-2 py-1.5 ${expanded ? "rounded-b-none border-b border-primary/25 bg-primary/10" : ""}`}>
          <button type="button" onClick={toggleCollapsed} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-secondary disabled:opacity-40" aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`} aria-expanded={expanded} disabled={count === 0}>
            {!expanded ? <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" /> : <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />}
          </button>
          {name ? (
            <button
              type="button"
              onClick={() => openPlan(name)}
              className="group flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left transition-all hover:border-primary/20 hover:bg-primary/5 hover:shadow-sm"
              title={`Open "${name}"`}
            >
              <FolderOpen className="h-3.5 w-3.5 flex-shrink-0 text-primary" />
              <p className="truncate text-sm font-semibold text-foreground">
                {name} <span className="font-normal text-muted-foreground">{count}</span>
              </p>
              <ChevronRight className="ml-auto h-3.5 w-3.5 flex-shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
            </button>
          ) : (
            <p className="min-w-0 flex-1 text-xs font-medium uppercase tracking-widest text-muted-foreground">Unsorted ({count})</p>
          )}
        </div>
        {expanded && <div className="flex min-w-0 flex-col gap-4 p-3">{renderSections(name)}</div>}
      </section>
    );
  }

  return (
    <div className="flex h-full w-full min-w-0 flex-col [overflow-wrap:anywhere] border-r border-border/50 bg-card">
      <ConfirmDialog
        open={confirmDeleteCollectionName !== null}
        title="Delete plan?"
        description={`"${confirmDeleteCollectionName}" will be deleted. Anything inside moves to Unsorted.`}
        onConfirm={() => {
          if (confirmDeleteCollectionName) onDeleteCollection(confirmDeleteCollectionName);
          setConfirmDeleteCollectionName(null);
          openPlan(null);
        }}
        onCancel={() => setConfirmDeleteCollectionName(null)}
      />
      <ConfirmDialog
        open={confirmLeave && Boolean(sharedPlan)}
        title="Leave plan?"
        description={`You won't be able to see or edit "${sharedPlan?.name}" anymore. ${sharedPlan?.owner_name || "The owner"} can invite you again.`}
        confirmLabel="Leave"
        onConfirm={() => {
          setConfirmLeave(false);
          if (sharedPlan) onLeaveSharedPlan(sharedPlan);
        }}
        onCancel={() => setConfirmLeave(false)}
      />
      {sharedPlan ? renderCollectionDetail(sharedPlan.name) : openCollection !== null ? (
        renderCollectionDetail(openCollection)
      ) : (
        <>
          <div className="flex min-h-16 flex-shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/40 px-4 py-2">
            <div className="flex items-center gap-2">
              <Notebook className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold tracking-tight text-foreground">Plans</h2>
            </div>
            <div className="flex items-center gap-1">
              {totalCount > 0 && <ShareMenu collectionName={null} variant="icon" onError={setActionError} />}
              {totalCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleCopyItinerary()}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  aria-label="Copy itinerary to clipboard"
                  title={copiedItinerary ? "Copied!" : "Copy plans as text"}
                >
                  {copiedItinerary ? <span className="text-[10px] font-semibold">✓</span> : <ClipboardCopy className="h-4 w-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAdding(null);
                  setShowNewCollectionInput((v) => !v);
                }}
                className="flex h-9 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
              >
                <Plus className="h-4 w-4" /> New plan
              </button>
              <button
                onClick={onClose}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary/60 text-foreground transition-all duration-200 hover:bg-secondary hover:shadow-sm"
                aria-label="Close plans panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {showNewCollectionInput && (
            <div className="flex items-center gap-2 border-b border-border/40 px-4 py-3">
              <input
                autoFocus
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreateCollection();
                  if (e.key === "Escape") { setShowNewCollectionInput(false); setNewCollectionName(""); }
                }}
                placeholder="Where are you going? e.g. Lisbon 2027"
                className={`${INPUT_CLASS} min-w-0 flex-1`}
              />
              <button
                type="button"
                onClick={handleCreateCollection}
                disabled={!newCollectionName.trim()}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm disabled:opacity-50"
              >
                Create
              </button>
            </div>
          )}

          {renderBanners()}

          <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-hidden bg-secondary" viewportClassName="[&>div]:!block [&>div]:!w-full [&>div]:!min-w-0 [&>div]:max-w-full">
            <div className="flex flex-col gap-4 p-4 max-md:pb-44">
              {sharedCollections.length > 0 && (
                <section className="space-y-2" aria-label="Shared with you">
                  <h3 className="text-xs font-semibold text-muted-foreground">Shared with you</h3>
                  {sharedCollections.map((plan) => (
                    <button
                      key={plan.collection_id}
                      type="button"
                      onClick={() => onOpenSharedPlan(plan)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-secondary"
                    >
                      <FolderOpen className="h-4 w-4 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{plan.name}</span>
                        {plan.owner_name && <span className="block truncate text-xs text-muted-foreground">{plan.owner_name}</span>}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </section>
              )}
              {totalCount === 0 && allCollectionNames.length === 0 && sharedCollections.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-primary/20 bg-primary/5 p-4">
                  <p className="text-sm font-semibold text-foreground">Start your first plan</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    Tap <span className="font-semibold text-foreground">New plan</span> and name your trip, then add travel, stays and things to do. You can also save places from any trip on the map.
                  </p>
                </div>
              ) : (
                <>
                  {allCollectionNames.map((col) => renderCollectionSection(col))}
                  {hasUnsorted && renderCollectionSection(null)}
                </>
              )}
            </div>
          </ScrollArea>
        </>
      )}
    </div>
  );
}
