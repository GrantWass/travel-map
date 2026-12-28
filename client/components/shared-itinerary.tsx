"use client";

import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, BedDouble, CalendarDays, MapPin, NotebookPen } from "lucide-react";

import { JOURNEY_ICONS } from "@/components/journey-form";
import TripDayWindow from "@/components/trip-day-window";
import WebsiteChip from "@/components/website-chip";
import { useDialogAccessibility } from "@/hooks/use-dialog-accessibility";
import type { PlanItinerary, PlanItineraryItem, PlanJourney, SharedPlanGroup, SharedPlanStop } from "@/lib/api-client";
import { formatRange, isoDay, listDays, parseIsoDay } from "@/lib/calendar-days";
import { TRAVEL_COLOR, formatDuration, journeyDirectionsUrl, journeyModeMeta } from "@/lib/journeys";
import { cn, formatAddress } from "@/lib/utils";

/** Day columns sit side by side from this width; below it the days stack into an agenda. */
const COLUMNS_QUERY = "(min-width: 768px)";
const MIN_COLUMN = 260;
const MAX_COLUMN = 440;

interface Entry {
  item: PlanItineraryItem;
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
  if (item.schedule_type === "night") return "Overnight";
  const start = formatClock(item.start_time);
  const end = formatClock(item.end_time);
  const endDay = item.end_day_date ?? item.day_date;
  if (carriedOver) return day === endDay ? (end ? `Until ${end}` : "Ends today") : "All day";
  if (endDay && item.day_date && endDay !== item.day_date) {
    const date = parseIsoDay(endDay).toLocaleDateString("en-US", { weekday: "short" });
    return [start, [date, end].filter(Boolean).join(" ")].filter(Boolean).join(" – ");
  }
  if (!start || !end) return start ?? end ?? "Any time";
  // "1:00 – 2:30 PM" reads easier than repeating the half of the day.
  return start.slice(-2) === end.slice(-2) ? `${start.slice(0, -3)} – ${end}` : `${start} – ${end}`;
}

/** Where the item sits in its day: carried over first, stays last, untimed before stays. */
function entryOrder({ item, carriedOver }: Entry) {
  if (item.schedule_type === "night") return "99:99";
  return carriedOver ? "" : item.start_time ?? "99:00";
}

function ItineraryEntry({ entry, day, stop, journey }: { entry: Entry; day: string | null; stop?: SharedPlanStop; journey?: PlanJourney }) {
  const { item, carriedOver } = entry;
  const isStay = item.schedule_type === "night";
  const mode = journey ? journeyModeMeta(journey.mode) : null;
  const Icon = journey ? JOURNEY_ICONS[journey.mode] : isStay ? BedDouble : item.source_type ? MapPin : NotebookPen;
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
          {journey && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{[mode?.label, [journey.operator, journey.service_number].filter(Boolean).join(" "), formatDuration(journey.duration_seconds), journey.travelers?.join(", ")].filter(Boolean).join(" · ")}</p>}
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

export default function SharedItinerary({ group, itinerary }: { group: SharedPlanGroup; itinerary: PlanItinerary }) {
  const [open, setOpen] = useState(false);
  const closePanel = useCallback(() => setOpen(false), []);
  const dialogRef = useDialogAccessibility(open, closePanel);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState({ start: 0, span: 1 });

  const scheduled = itinerary.items.filter((item) => item.day_date);
  const unscheduled = itinerary.items.filter((item) => !item.day_date);

  const { days, entriesByDay } = useMemo(() => {
    const placed = itinerary.items.filter((item) => item.day_date);
    const dates = [itinerary.start_date, itinerary.end_date, ...placed.flatMap((item) => [item.day_date, item.end_day_date])]
      .filter((day): day is string => Boolean(day)).sort();
    const byDay = new Map<string, Entry[]>();
    placed.forEach((item) => {
      const last = item.schedule_type === "time" && item.end_day_date && item.end_day_date > item.day_date! ? item.end_day_date : item.day_date;
      listDays(item.day_date, last).forEach((day, index) => {
        // Ending at midnight isn't something to show on the next day.
        if (index > 0 && day === last && item.end_time?.startsWith("00:00")) return;
        byDay.set(day, [...(byDay.get(day) ?? []), { item, carriedOver: index > 0 }]);
      });
    });
    byDay.forEach((entries) => entries.sort((a, b) => entryOrder(a).localeCompare(entryOrder(b)) || a.item.position - b.item.position));
    return { days: listDays(dates[0], dates[dates.length - 1]), entriesByDay: byDay };
  }, [itinerary]);

  const stopFor = (item: PlanItineraryItem) => {
    if (!item.source_type || item.source_type === "journey") return undefined;
    const stops = [...group.activities, ...group.lodgings];
    return stops.find((stop) => stop.source_type === item.source_type && stop.source_id === item.source_id)
      // Servers that don't send ids yet: a title is good enough when only one stop has it.
      ?? (stops.every((stop) => stop.source_id == null) && stops.filter((stop) => stop.title === item.title).length === 1
        ? stops.find((stop) => stop.title === item.title) : undefined);
  };
  const journeyFor = (item: PlanItineraryItem) =>
    item.source_type === "journey" ? group.journeys?.find((journey) => journey.journey_id === item.source_id) : undefined;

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
    setView((current) => current.start === inView[0] && current.span === inView.length ? current : { start: inView[0], span: inView.length });
  }, [scroller]);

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
  // Someone following along mid-trip wants today, not day one.
  useLayoutEffect(() => {
    if (measured && scroller) slideTo(Math.max(0, days.indexOf(isoDay(new Date()))), false);
    // Only when the itinerary opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured, scroller]);

  if (itinerary.items.length === 0 && days.length === 0) return null;
  const today = isoDay(new Date());
  const sectionClass = "min-w-0 flex-shrink-0 snap-start border-border/60 max-md:border-b md:min-h-full md:w-[var(--day-width)] md:border-r md:last:border-r-0";
  const headingClass = "sticky top-0 z-10 flex items-baseline gap-2 border-b border-border/60 bg-card px-4 py-2.5";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 flex-shrink-0 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition-all hover:bg-primary/90 hover:shadow-md"
        aria-label={`Open itinerary for ${group.name}`}
      >
        <CalendarDays className="h-3.5 w-3.5" />
        Itinerary{scheduled.length ? ` · ${scheduled.length}` : ""}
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
              <span className="flex-shrink-0 text-xs text-muted-foreground">Read only</span>
            </header>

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
                        ? <ol className="flex flex-col gap-5 px-4 py-4">{entries.map((entry) => <ItineraryEntry key={entry.item.plan_itinerary_item_id} entry={entry} day={day} stop={stopFor(entry.item)} journey={journeyFor(entry.item)} />)}</ol>
                        : <p className="px-4 py-3 text-xs text-muted-foreground md:py-4">Nothing planned</p>}
                    </section>
                  );
                })}
                {unscheduled.length > 0 && (
                  <section aria-label="Not scheduled yet" className={sectionClass}>
                    <h3 className={headingClass}><span className="text-sm font-semibold text-foreground">Not scheduled yet</span></h3>
                    <ol className="flex flex-col gap-5 px-4 py-4">{unscheduled.map((item) => <ItineraryEntry key={item.plan_itinerary_item_id} entry={{ item, carriedOver: false }} day={null} stop={stopFor(item)} journey={journeyFor(item)} />)}</ol>
                  </section>
                )}
              </div>
            </div>
          </div>
        </aside>,
        document.body,
      )}
    </>
  );
}
