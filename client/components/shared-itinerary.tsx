"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, CalendarDays } from "lucide-react";

import ItineraryDays, { type ItineraryDetails } from "@/components/itinerary-days";
import ItineraryHours from "@/components/itinerary-hours";
import ItineraryViewToggle, { type ItineraryView } from "@/components/itinerary-view-toggle";
import { useDialogAccessibility } from "@/hooks/use-dialog-accessibility";
import type { PlanItinerary, SharedPlanGroup } from "@/lib/api-client";
import { formatRange, isoDay } from "@/lib/calendar-days";
import { itineraryDays, type ItineraryDraftLike } from "@/lib/itinerary-layout";

export default function SharedItinerary({ group, itinerary }: { group: SharedPlanGroup; itinerary: PlanItinerary }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ItineraryView>("list");
  // Someone following along mid-trip wants today, not day one.
  const [day, setDay] = useState(() => isoDay(new Date()));
  const daysInView = useRef<[string, string] | null>(null);
  const trackDays = useCallback((first: string, last: string) => { daysInView.current = [first, last]; }, []);
  const closePanel = useCallback(() => setOpen(false), []);
  const dialogRef = useDialogAccessibility(open, closePanel);

  const items = useMemo<ItineraryDraftLike[]>(() => [...itinerary.items].sort((a, b) => a.position - b.position).map((item) => ({
    key: String(item.plan_itinerary_item_id),
    dayDate: item.day_date,
    sourceType: item.source_type,
    sourceId: item.source_id,
    title: item.title,
    scheduleType: item.schedule_type,
    startTime: item.start_time,
    endTime: item.end_time,
    endDayDate: item.end_day_date,
  })), [itinerary]);
  const days = useMemo(() => itineraryDays(items, itinerary.start_date, itinerary.end_date), [items, itinerary]);
  const scheduledCount = items.filter((item) => item.dayDate).length;

  function detailsOf(item: ItineraryDraftLike): ItineraryDetails {
    if (!item.sourceType) return {};
    if (item.sourceType === "journey") return { journey: group.journeys?.find((journey) => journey.journey_id === item.sourceId) };
    const stops = [...group.activities, ...group.lodgings];
    return {
      stop: stops.find((stop) => stop.source_type === item.sourceType && stop.source_id === item.sourceId)
        // Servers that don't send ids yet: a title is good enough when only one stop has it.
        ?? (stops.every((stop) => stop.source_id == null) && stops.filter((stop) => stop.title === item.title).length === 1
          ? stops.find((stop) => stop.title === item.title) : undefined),
    };
  }

  /** Switch views without losing your place. */
  function show(next: ItineraryView, onDay?: string) {
    const range = daysInView.current;
    if (onDay) setDay(onDay);
    else if (range && (day < range[0] || day > range[1])) setDay(range[0]);
    setView(next);
  }

  if (items.length === 0 && days.length === 0) return null;
  const viewProps = { days, items, detailsOf, initialDay: day, onViewDays: trackDays };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 flex-shrink-0 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition-all hover:bg-primary/90 hover:shadow-md"
        aria-label={`Open itinerary for ${group.name}`}
      >
        <CalendarDays className="h-3.5 w-3.5" />
        Itinerary{scheduledCount ? ` · ${scheduledCount}` : ""}
      </button>

      {open && createPortal(
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={`${group.name} itinerary`}
          className="fixed inset-0 z-[1900] flex min-w-0 flex-col overflow-hidden bg-card pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
        >
          <div ref={dialogRef} className="contents">
            <header className="flex flex-shrink-0 items-center gap-3 border-b border-border/60 px-3 py-2 sm:px-4">
              <button type="button" onClick={closePanel} className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Close itinerary panel"><ArrowLeft className="h-4.5 w-4.5" /></button>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold text-foreground">{group.name}</h2>
                <p className="truncate text-xs text-muted-foreground">{days.length > 0 ? `${formatRange(days[0], days[days.length - 1])}, ${days[days.length - 1].slice(0, 4)} · ${days.length} ${days.length === 1 ? "day" : "days"}` : "No dates yet"}</p>
              </div>
              <span className="hidden flex-shrink-0 text-xs text-muted-foreground sm:inline">Read only</span>
              <ItineraryViewToggle view={view} onChange={(next) => show(next)} />
            </header>

            {view === "list"
              ? <ItineraryDays {...viewProps} />
              : <ItineraryHours {...viewProps} onOpenDay={(selected) => show("list", selected)} />}
          </div>
        </aside>,
        document.body,
      )}
    </>
  );
}
