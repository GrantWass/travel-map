"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { JOURNEY_ICONS } from "@/components/journey-form";
import TripDayWindow from "@/components/trip-day-window";
import type { JourneyMode } from "@/lib/api-client";
import { formatLongDay, isoDay, parseIsoDay } from "@/lib/calendar-days";
import { FOLD_HEIGHT, GUTTER, MAX_HOUR_HEIGHT, MIN_HOUR_HEIGHT, fittingDayCount } from "@/lib/itinerary-grid";
import { hourScale, quietOvernightHours, segmentsByDay, staysByDay, type ItineraryDraftLike, type TimedSegment } from "@/lib/itinerary-layout";
import { formatHour, formatTime, minutesToTime } from "@/lib/itinerary-time";
import { TRAVEL_COLOR, journeyModeMeta } from "@/lib/journeys";
import { cn } from "@/lib/utils";

interface ItineraryGridOptions<T extends ItineraryDraftLike> {
  days: string[];
  items: T[];
  /** The day to open on. */
  openDay?: string | null;
  /** Keeps the folded hours as they are, so the grid can't slide out from under a drag. */
  holdHours?: boolean;
}

/** Sizes, folded hours and scroll position of the hourly calendar. */
export function useItineraryGrid<T extends ItineraryDraftLike>({ days, items, openDay, holdHours = false }: ItineraryGridOptions<T>) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [firstDay, setFirstDay] = useState(0);
  const [showNight, setShowNight] = useState(false);

  useEffect(() => {
    if (!scroller) return;
    const measure = () => setViewport({ width: scroller.clientWidth, height: scroller.clientHeight - (headerRef.current?.offsetHeight ?? 0) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    if (headerRef.current) observer.observe(headerRef.current);
    return () => observer.disconnect();
  }, [scroller]);

  const segments = useMemo(() => segmentsByDay(items), [items]);
  const stays = useMemo(() => staysByDay(items), [items]);

  const timelineWidth = Math.max(0, viewport.width - GUTTER);
  const fittingDays = fittingDayCount(timelineWidth);
  const showsWholeTrip = days.length <= fittingDays;
  const visibleDays = showsWholeTrip ? Math.max(1, days.length) : fittingDays;
  const dayWidth = timelineWidth / visibleDays;

  const currentQuietHours = quietOvernightHours(items);
  const settledQuietHours = useRef(currentQuietHours);
  if (!holdHours) settledQuietHours.current = currentQuietHours;
  const quietHours = settledQuietHours.current;
  const foldedHours = showNight ? [] : quietHours;
  const openHours = 24 - foldedHours.reduce((total, run) => total + run.to - run.from, 0);
  const hourHeight = Math.max(MIN_HOUR_HEIGHT, Math.min(MAX_HOUR_HEIGHT, Math.floor((viewport.height - foldedHours.length * FOLD_HEIGHT) / openHours)));
  const scale = hourScale(foldedHours, hourHeight, FOLD_HEIGHT);

  // Open on the chosen day, then hold the same first day when the screen resizes.
  const positionedScroller = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!scroller || timelineWidth === 0) return;
    const opening = positionedScroller.current !== scroller;
    positionedScroller.current = scroller;
    if (opening) setFirstDay(0); // the scroll below reports any other day
    const index = opening ? Math.max(0, days.indexOf(openDay ?? "")) : firstDay;
    scroller.scrollTo({ left: index * dayWidth, behavior: "instant" });
    // Only a new scroller or a new column width should reposition the timeline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, dayWidth]);

  return {
    days, segments, stays, scroller, setScroller, headerRef, viewportHeight: viewport.height, measured: timelineWidth > 0,
    firstDay, setFirstDay, showsWholeTrip, visibleDays, dayWidth,
    quietHours, foldedHours, showNight, setShowNight, hourHeight, scale,
    slideTo: (index: number, glide = true) => scroller?.scrollTo({ left: index * dayWidth, behavior: glide ? "auto" : "instant" }),
  };
}

interface ItineraryGridProps<T extends ItineraryDraftLike> {
  grid: ReturnType<typeof useItineraryGrid<T>>;
  stayTitle: (item: T) => string;
  onOpenStay: (item: T, day: string) => void;
  /** What goes in a day's column, on top of the hour lines. */
  renderDay: (day: string, segments: TimedSegment<T>[]) => ReactNode;
  /** Another day scrolled into first place. */
  onFirstDay?: (index: number) => void;
  /** Only when editing. */
  selectedDay?: string | null;
  selectedKey?: string | null;
  onSelectDay?: (day: string) => void;
  onSelectNight?: (day: string) => void;
  onSelectTime?: (day: string, minute: number) => void;
}

/** The hourly calendar's frame: day headings, stays, hours and lines. The editor and the read-only view fill it in. */
export function ItineraryGrid<T extends ItineraryDraftLike>({
  grid, stayTitle, onOpenStay, renderDay, onFirstDay, selectedDay, selectedKey, onSelectDay, onSelectNight, onSelectTime,
}: ItineraryGridProps<T>) {
  const { days, segments, stays, firstDay, visibleDays, dayWidth, showsWholeTrip, quietHours, foldedHours, showNight, setShowNight, scale } = grid;
  const busyDays = useMemo(() => new Set([...segments.keys(), ...stays.keys()]), [segments, stays]);
  const now = new Date();
  const today = isoDay(now);

  function track(element: HTMLDivElement) {
    if (dayWidth <= 0) return;
    const first = Math.max(0, Math.min(days.length - visibleDays, Math.round(element.scrollLeft / dayWidth)));
    if (first === firstDay) return;
    grid.setFirstDay(first);
    onFirstDay?.(first);
  }

  return (
    <>
      {!showsWholeTrip && grid.measured && <TripDayWindow days={days} busyDays={busyDays} start={firstDay} span={visibleDays} onSlide={grid.slideTo} />}
      <div
        ref={grid.setScroller}
        data-testid="itinerary-timeline"
        onScroll={(event) => track(event.currentTarget)}
        className="min-h-0 flex-1 snap-x snap-proximity overflow-auto overscroll-contain scroll-smooth bg-background/40"
        style={{ scrollPaddingLeft: GUTTER }}
      >
        <div className="grid w-max min-w-full" style={{ gridTemplateColumns: `${GUTTER}px repeat(${Math.max(1, days.length)}, ${showsWholeTrip ? "minmax(0, 1fr)" : `${dayWidth}px`})`, ...(showsWholeTrip ? { width: "100%" } : {}) }}>
          <div ref={grid.headerRef} className="sticky top-0 z-40 col-span-full grid grid-cols-subgrid border-b border-border bg-card">
            <span className="sticky left-0 z-10 bg-card" />
            {days.map((day, index) => {
              const date = parseIsoDay(day);
              const selected = selectedDay === day;
              const className = "flex min-w-0 snap-start items-center justify-center gap-1.5 border-l border-border/60 py-1.5 text-muted-foreground";
              const label = <>
                <span className="text-[11px] font-semibold uppercase tracking-wide">{date.toLocaleDateString("en-US", { weekday: "short" })}</span>
                <span className={cn("flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-sm font-semibold", day === today ? "bg-primary text-primary-foreground" : !selected && "text-foreground")}>{index === firstDay || date.getDate() === 1 ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : date.getDate()}</span>
              </>;
              return onSelectDay
                ? <button key={day} type="button" onClick={() => onSelectDay(day)} aria-pressed={selected} aria-label={formatLongDay(day)} className={cn(className, "hover:bg-secondary/60", selected && "bg-primary/5 text-primary")}>{label}</button>
                : <div key={day} className={className}>{label}</div>;
            })}
            <span className="sticky left-0 z-10 flex items-center justify-end border-t border-border/60 bg-card pr-2 text-[10px] font-medium text-muted-foreground">Stay</span>
            {days.map((day) => (
              <div key={`night-${day}`} className="relative min-h-8 min-w-0 space-y-0.5 border-l border-t border-border/60 bg-stay/[0.04] p-1">
                {onSelectNight && <button type="button" onClick={() => onSelectNight(day)} className="absolute inset-0" aria-label={`Select night of ${formatLongDay(day)}`} />}
                {(stays.get(day) ?? []).map((item) => (
                  <button key={item.key} type="button" onClick={() => onOpenStay(item, day)} title={stayTitle(item)} className={cn("relative block w-full truncate rounded-md bg-stay px-1.5 py-1 text-left text-[11px] font-medium text-white shadow-sm", selectedKey === item.key && "ring-2 ring-foreground/40")}>{stayTitle(item)}</button>
                ))}
              </div>
            ))}
          </div>

          <div className="sticky left-0 z-30 col-start-1 row-start-2 bg-card" style={{ height: scale.height }}>
            {Array.from({ length: 24 }, (_, hour) => hour).map((hour) => {
              const run = quietHours.find(({ from }) => from === hour);
              if (run) {
                const label = `${formatTime(minutesToTime(run.from * 60))}–${formatTime(minutesToTime(run.to * 60))}`;
                return (
                  <button key={hour} type="button" aria-expanded={showNight} aria-label={`${showNight ? "Fold away" : "Show"} quiet hours ${label}`} title={showNight ? "Fold away quiet hours" : "Show quiet hours"} onClick={() => setShowNight(!showNight)} className="absolute inset-x-0 flex items-center justify-end gap-0.5 whitespace-nowrap pr-1.5 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground" style={{ top: scale.toY(hour * 60), height: FOLD_HEIGHT }}>
                    <ChevronDown className={cn("h-3 w-3 flex-shrink-0 transition-transform", !showNight && "-rotate-90")} />{showNight ? formatHour(hour) : label}
                  </button>
                );
              }
              // The band already names the hour it ends on.
              if (foldedHours.some(({ from, to }) => hour > from && hour <= to)) return null;
              return <span key={hour} className={cn("absolute right-2 whitespace-nowrap text-[10px] text-muted-foreground", hour > 0 && "-translate-y-1/2")} style={{ top: scale.toY(hour * 60) }}>{formatHour(hour)}</span>;
            })}
          </div>
          <div aria-hidden="true" className="pointer-events-none relative row-start-2" style={{ gridColumn: "2 / -1" }}>
            {Array.from({ length: 23 }, (_, index) => index + 1)
              .filter((hour) => !foldedHours.some(({ from, to }) => hour > from && hour < to))
              .map((hour) => <span key={hour} className="absolute inset-x-0 border-t border-border/50" style={{ top: scale.toY(hour * 60) }} />)}
            {foldedHours.map((run) => <span key={run.from} className="absolute inset-x-0 bg-secondary/80" style={{ top: scale.toY(run.from * 60), height: FOLD_HEIGHT }} />)}
          </div>

          {days.map((day, index) => (
            <div
              key={day}
              data-itinerary-day={day}
              className={cn("relative min-w-0 border-l border-border/60", selectedDay === day && "bg-primary/[0.03]")}
              style={{ height: scale.height, gridRow: 2, gridColumn: index + 2 }}
              onClick={onSelectTime && ((event) => {
                const minute = scale.toMinute(event.clientY - event.currentTarget.getBoundingClientRect().top);
                if (foldedHours.some(({ from, to }) => minute >= from * 60 && minute < to * 60)) setShowNight(true);
                else onSelectTime(day, minute);
              })}
            >
              {day === today && <span className="pointer-events-none absolute inset-x-0 z-20 border-t border-red-500" style={{ top: scale.toY(now.getHours() * 60 + now.getMinutes()) }}><span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-red-500" /></span>}
              {renderDay(day, segments.get(day) ?? [])}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

interface ItineraryBlockProps<T extends ItineraryDraftLike> extends ButtonHTMLAttributes<HTMLButtonElement> {
  segment: TimedSegment<T>;
  scale: ReturnType<typeof hourScale>;
  label: string;
  journeyMode?: JourneyMode;
  /** Small icons before the name. */
  badges?: ReactNode;
}

/** One timed item, in place on its day. */
export function ItineraryBlock<T extends ItineraryDraftLike>({ segment, scale, label, journeyMode, badges, className, children, ...button }: ItineraryBlockProps<T>) {
  const { item, startMinute, endMinute, isStart, isEnd, lane, lanes } = segment;
  const ModeIcon = journeyMode ? JOURNEY_ICONS[journeyMode] : null;
  const top = scale.toY(startMinute);
  const height = Math.max(22, scale.toY(endMinute) - top);
  const start = formatTime(item.startTime);
  const end = formatTime(item.endTime);
  const time = !start ? "Any time" : isStart && isEnd ? [start, end].filter(Boolean).join("–") : isStart ? `${start} →` : isEnd ? `→ ${end}` : "Continues";
  return (
    <button
      type="button"
      {...button}
      title={button.title ?? `${label} · ${time}`}
      className={cn("absolute z-10 flex flex-col items-stretch justify-start rounded-md border-l-[3px] px-1.5 py-1 text-left text-white shadow-sm transition hover:brightness-95", !journeyMode && "border-activity-ink bg-activity/90", className)}
      style={{ top, height, left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)`, ...(journeyMode ? { backgroundColor: TRAVEL_COLOR, borderLeftColor: "rgba(0,0,0,0.25)" } : {}) }}
    >
      <span className="flex items-center gap-0.5 text-xs font-semibold leading-tight">
        {journeyMode && ModeIcon && <ModeIcon className="mr-0.5 h-3.5 w-3.5 flex-shrink-0" aria-label={journeyModeMeta(journeyMode).label} />}
        {badges}
        <span className={height >= 56 ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate"}>{label}</span>
      </span>
      <span className={cn("block truncate text-[11px] opacity-90", height < 36 && "hidden")}>{time}</span>
      {children}
    </button>
  );
}
