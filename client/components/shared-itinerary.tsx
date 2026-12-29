"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";

import ItineraryDays, { type ItineraryDetails } from "@/components/itinerary-days";
import ItineraryHours from "@/components/itinerary-hours";
import ItineraryViewToggle, { type ItineraryView } from "@/components/itinerary-view-toggle";
import Modal from "@/components/ui/modal";
import type { PlanItinerary, SharedPlanGroup } from "@/lib/api-client";
import { formatRange, isoDay } from "@/lib/calendar-days";
import { journeyTitle } from "@/lib/journeys";
import { itineraryDays, type ItineraryDraftLike } from "@/lib/itinerary-layout";

export default function SharedItinerary({ group, itinerary }: { group: SharedPlanGroup; itinerary: PlanItinerary }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ItineraryView>("list");
  // Someone following along mid-trip wants today, not day one.
  const [day, setDay] = useState(() => isoDay(new Date()));
  const daysInView = useRef<[string, string] | null>(null);
  const trackDays = useCallback((first: string, last: string) => { daysInView.current = [first, last]; }, []);

  const detailsOf = useCallback((item: Pick<ItineraryDraftLike, "sourceType" | "sourceId" | "title">): ItineraryDetails => {
    if (!item.sourceType) return {};
    if (item.sourceType === "journey") return { journey: group.journeys?.find((journey) => journey.journey_id === item.sourceId) };
    const stops = [...group.activities, ...group.lodgings];
    return {
      stop: stops.find((stop) => stop.source_type === item.sourceType && stop.source_id === item.sourceId)
        // Servers that don't send ids yet: a title is good enough when only one stop has it.
        ?? (stops.every((stop) => stop.source_id == null) && stops.filter((stop) => stop.title === item.title).length === 1
          ? stops.find((stop) => stop.title === item.title) : undefined),
    };
  }, [group]);

  const items = useMemo<ItineraryDraftLike[]>(() => [...itinerary.items].sort((a, b) => a.position - b.position).map((item) => {
    const source = { sourceType: item.source_type, sourceId: item.source_id, title: item.title };
    const { stop, journey } = detailsOf(source);
    return {
      ...source,
      key: String(item.plan_itinerary_item_id),
      dayDate: item.day_date,
      // The itinerary keeps the name an item had when it was scheduled; show what it is called now.
      title: (journey ? journeyTitle(journey) : stop?.title) || item.title,
      scheduleType: item.schedule_type,
      startTime: item.start_time,
      endTime: item.end_time,
      endDayDate: item.end_day_date,
    };
  }), [itinerary, detailsOf]);
  const days = useMemo(() => itineraryDays(items, itinerary.start_date, itinerary.end_date), [items, itinerary]);
  const scheduledCount = items.filter((item) => item.dayDate).length;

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

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="full"
        title={group.name}
        label={`${group.name} itinerary`}
        closeLabel="Close itinerary panel"
        subtitle={days.length > 0 ? `${formatRange(days[0], days[days.length - 1])}, ${days[days.length - 1].slice(0, 4)} · ${days.length} ${days.length === 1 ? "day" : "days"}` : "No dates yet"}
        actions={
          <div className="ml-auto flex flex-shrink-0 items-center gap-3">
            <span className="hidden text-xs text-muted-foreground sm:inline">Read only</span>
            <ItineraryViewToggle view={view} onChange={(next) => show(next)} />
          </div>
        }
      >
        {view === "list"
          ? <ItineraryDays {...viewProps} />
          : <ItineraryHours {...viewProps} onOpenDay={(selected) => show("list", selected)} />}
      </Modal>
    </>
  );
}
