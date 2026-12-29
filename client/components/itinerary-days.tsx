"use client";

import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { BedDouble, MapPin, NotebookPen } from "lucide-react";

import { JOURNEY_ICONS } from "@/components/journey-form";
import TripDayWindow from "@/components/trip-day-window";
import WebsiteChip from "@/components/website-chip";
import type { PlanJourney } from "@/lib/api-client";
import { isoDay, listDays, parseIsoDay } from "@/lib/calendar-days";
import type { ItineraryDraftLike } from "@/lib/itinerary-layout";
import { TRAVEL_COLOR, formatDuration, journeyDirectionsUrl, journeyModeMeta } from "@/lib/journeys";
import { cn, formatAddress } from "@/lib/utils";

/** Day columns sit side by side from this width; below it the days stack into an agenda. */
const COLUMNS_QUERY = "(min-width: 768px)";
const MIN_COLUMN = 260;
const MAX_COLUMN = 440;

/** What the plan knows about a scheduled item, beyond its time. */
export interface ItineraryDetails {
  stop?: { title: string | null; address?: string | null; description?: string | null; link_url?: string | null };
  journey?: PlanJourney;
}

export interface ItineraryViewProps {
  days: string[];
  items: ItineraryDraftLike[];
  detailsOf: (item: ItineraryDraftLike) => ItineraryDetails;
  /** The day to open on. */
  initialDay?: string | null;
  /** Reports the first and last day on screen, so switching views can stay put. Must be stable. */
  onViewDays?: (first: string, last: string) => void;
}

interface Entry {
  item: ItineraryDraftLike;
  /** Something that began on an earlier day and ends (or carries on) today. */
  carriedOver: boolean;
}

function formatClock(value?: string | null) {
  if (!value) return null;
  const [hour, minute] = value.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return value;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function timeLabel({ item, carriedOver }: Entry, day: string | null) {
  if (item.scheduleType === "night") return "Overnight";
  const start = formatClock(item.startTime);
  const end = formatClock(item.endTime);
  const endDay = item.endDayDate ?? item.dayDate;
  if (carriedOver) return day === endDay ? (end ? `Until ${end}` : "Ends today") : "All day";
  if (endDay && item.dayDate && endDay !== item.dayDate) {
    const date = parseIsoDay(endDay).toLocaleDateString("en-US", { weekday: "short" });
    return [start, [date, end].filter(Boolean).join(" ")].filter(Boolean).join(" – ");
  }
  if (!start || !end) return start ?? end ?? "Any time";
  // "1:00 – 2:30 PM" reads easier than repeating the half of the day.
  return start.slice(-2) === end.slice(-2) ? `${start.slice(0, -3)} – ${end}` : `${start} – ${end}`;
}

/** Where the item sits in its day: carried over first, stays last, untimed before stays. */
function entryOrder({ item, carriedOver }: Entry) {
  if (item.scheduleType === "night") return "99:99";
  return carriedOver ? "" : item.startTime ?? "99:00";
}

function ItineraryEntry({ entry, day, details: { stop, journey } }: { entry: Entry; day: string | null; details: ItineraryDetails }) {
  const { item, carriedOver } = entry;
  const isStay = item.scheduleType === "night";
  const mode = journey ? journeyModeMeta(journey.mode) : null;
  const Icon = journey ? JOURNEY_ICONS[journey.mode] : isStay ? BedDouble : item.sourceType ? MapPin : NotebookPen;
  const address = formatAddress(stop?.address);
  const directions = journey ? journeyDirectionsUrl(journey) : null;
  const notes = journey?.notes ?? stop?.description;
  const link = journey?.link_url ?? stop?.link_url;

  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3">
      <span
        className={cn("flex h-8 w-8 items-center justify-center rounded-lg", !mode && (isStay ? "bg-emerald-500/10 text-emerald-700" : "bg-primary/10 text-primary"))}
        style={mode ? { backgroundColor: `${TRAVEL_COLOR}1a`, color: TRAVEL_COLOR } : undefined}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="text-xs tabular-nums text-muted-foreground">{timeLabel(entry, day)}</p>
        <p className="mt-0.5 text-sm font-semibold leading-snug text-foreground">{item.title || stop?.title || "Untitled"}</p>
        {!carriedOver && <>
          {journey && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{[mode?.label, [journey.operator, journey.service_number].filter(Boolean).join(" "), formatDuration(journey.duration_seconds)].filter(Boolean).join(" · ")}</p>}
          {address && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([stop?.title, address].filter(Boolean).join(", "))}`} target="_blank" rel="noreferrer" className="mt-0.5 block text-xs leading-relaxed text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">{address}</a>}
          {notes && <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-foreground/80">{notes}</p>}
          {(link || directions) && <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {link && <WebsiteChip url={link} />}
            {directions && <a href={directions} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary hover:underline">Directions</a>}
          </div>}
        </>}
      </div>
    </li>
  );
}

/** Read-only: each day's plans in order, with the details needed on the day itself. */
export default function ItineraryDays({ days, items, detailsOf, initialDay, onViewDays }: ItineraryViewProps) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState({ start: 0, span: 1 });

  const unscheduled = items.filter((item) => !item.dayDate);
  const entriesByDay = useMemo(() => {
    const byDay = new Map<string, Entry[]>();
    items.forEach((item) => {
      if (!item.dayDate) return;
      const last = item.scheduleType === "time" && item.endDayDate && item.endDayDate > item.dayDate ? item.endDayDate : item.dayDate;
      listDays(item.dayDate, last).forEach((day, index) => {
        // Ending at midnight isn't something to show on the next day.
        if (index > 0 && day === last && item.endTime?.startsWith("00:00")) return;
        byDay.set(day, [...(byDay.get(day) ?? []), { item, carriedOver: index > 0 }]);
      });
    });
    byDay.forEach((entries) => entries.sort((a, b) => entryOrder(a).localeCompare(entryOrder(b))));
    return byDay;
  }, [items]);

  const columnCount = days.length + (unscheduled.length > 0 ? 1 : 0);
  const visibleColumns = Math.max(1, Math.min(columnCount, Math.floor(width / MIN_COLUMN)));
  const columnWidth = Math.min(MAX_COLUMN, width / visibleColumns);

  /** Which days are on screen, whichever way they run. */
  const track = useCallback(() => {
    if (!scroller) return;
    const sideways = window.matchMedia(COLUMNS_QUERY).matches;
    const from = (sideways ? scroller.scrollLeft : scroller.scrollTop) + 8;
    const to = from - 16 + (sideways ? scroller.clientWidth : scroller.clientHeight);
    const inView = Array.from(scroller.querySelectorAll<HTMLElement>("[data-shared-day]")).flatMap((element, index) => {
      const begin = sideways ? element.offsetLeft : element.offsetTop;
      const end = begin + (sideways ? element.offsetWidth : element.offsetHeight);
      return end > from && begin < to ? [index] : [];
    });
    if (inView.length === 0) return;
    onViewDays?.(days[inView[0]], days[inView[inView.length - 1]]);
    setView((current) => current.start === inView[0] && current.span === inView.length ? current : { start: inView[0], span: inView.length });
  }, [scroller, days, onViewDays]);

  function slideTo(index: number, glide: boolean) {
    const target = scroller?.querySelectorAll<HTMLElement>("[data-shared-day]")[index];
    if (!scroller || !target) return;
    const behavior = glide ? "auto" : "instant";
    if (window.matchMedia(COLUMNS_QUERY).matches) scroller.scrollTo({ left: target.offsetLeft, behavior });
    else scroller.scrollTo({ top: target.offsetTop, behavior });
  }

  useLayoutEffect(() => {
    if (!scroller) return;
    const observer = new ResizeObserver(() => setWidth(scroller.clientWidth));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);

  const measured = width > 0;
  useLayoutEffect(() => { if (measured) track(); }, [measured, columnWidth, track]);
  useLayoutEffect(() => {
    if (measured && scroller) slideTo(Math.max(0, days.indexOf(initialDay ?? "")), false);
    // Only when the list opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured, scroller]);

  const today = isoDay(new Date());
  const sectionClass = "min-w-0 flex-shrink-0 snap-start border-border/60 max-md:border-b md:min-h-full md:w-[var(--day-width)] md:border-r md:last:border-r-0";
  const headingClass = "sticky top-0 z-10 flex items-baseline gap-2 border-b border-border/60 bg-card px-4 py-2.5";

  return (
    <>
      {measured && view.span < days.length && <TripDayWindow days={days} busyDays={entriesByDay} start={view.start} span={view.span} onSlide={slideTo} />}

      <div
        ref={setScroller}
        onScroll={track}
        data-testid="shared-itinerary-days"
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain scroll-smooth md:snap-x md:snap-proximity"
        style={{ "--day-width": `${columnWidth}px` } as React.CSSProperties}
      >
        <div className="flex flex-col md:mx-auto md:min-h-full md:w-max md:flex-row">
          {days.map((day, index) => {
            const entries = entriesByDay.get(day) ?? [];
            const date = parseIsoDay(day);
            return (
              <section key={day} data-shared-day={day} aria-label={date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })} className={sectionClass}>
                <h3 className={headingClass}>
                  <span className={cn("text-sm font-semibold", day === today ? "text-primary" : "text-foreground")}>{date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</span>
                  <span className="text-xs text-muted-foreground">{day === today ? "Today" : `Day ${index + 1}`}</span>
                </h3>
                {entries.length > 0
                  ? <ol className="flex flex-col gap-5 px-4 py-4">{entries.map((entry) => <ItineraryEntry key={entry.item.key} entry={entry} day={day} details={detailsOf(entry.item)} />)}</ol>
                  : <p className="px-4 py-3 text-xs text-muted-foreground md:py-4">Nothing planned</p>}
              </section>
            );
          })}
          {unscheduled.length > 0 && (
            <section aria-label="Not scheduled yet" className={sectionClass}>
              <h3 className={headingClass}><span className="text-sm font-semibold text-foreground">Not scheduled yet</span></h3>
              <ol className="flex flex-col gap-5 px-4 py-4">{unscheduled.map((item) => <ItineraryEntry key={item.key} entry={{ item, carriedOver: false }} day={null} details={detailsOf(item)} />)}</ol>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
