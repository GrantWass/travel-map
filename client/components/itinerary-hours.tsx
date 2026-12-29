"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import type { ItineraryViewProps } from "@/components/itinerary-days";
import { JOURNEY_ICONS } from "@/components/journey-form";
import TripDayWindow from "@/components/trip-day-window";
import { isoDay, parseIsoDay } from "@/lib/calendar-days";
import { hourScale, quietOvernightHours, segmentsByDay, staysByDay } from "@/lib/itinerary-layout";
import { FOLD_HEIGHT, GUTTER, MAX_HOUR_HEIGHT, MIN_HOUR_HEIGHT, fittingDayCount } from "@/lib/itinerary-grid";
import { formatHour, formatTime, minutesToTime } from "@/lib/itinerary-time";
import { TRAVEL_COLOR, journeyModeMeta } from "@/lib/journeys";
import { cn } from "@/lib/utils";

/** Read-only: the same hourly calendar the editor uses. Choosing a block opens its day in the list, where the details are. */
export default function ItineraryHours({ days, items, detailsOf, initialDay, onViewDays, onOpenDay }: ItineraryViewProps & { onOpenDay: (day: string) => void }) {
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
    return () => observer.disconnect();
  }, [scroller]);

  const segments = useMemo(() => segmentsByDay(items), [items]);
  const stays = useMemo(() => staysByDay(items), [items]);
  const busyDays = useMemo(() => new Set([...segments.keys(), ...stays.keys()]), [segments, stays]);
  const unscheduledCount = items.filter((item) => !item.dayDate).length;

  const timelineWidth = Math.max(0, viewport.width - GUTTER);
  const visibleDays = Math.max(1, Math.min(days.length, fittingDayCount(timelineWidth)));
  const dayWidth = timelineWidth / visibleDays;
  const quietHours = quietOvernightHours(items);
  const foldedHours = showNight ? [] : quietHours;
  const openHours = 24 - foldedHours.reduce((total, run) => total + run.to - run.from, 0);
  const hourHeight = Math.max(MIN_HOUR_HEIGHT, Math.min(MAX_HOUR_HEIGHT, Math.floor((viewport.height - foldedHours.length * FOLD_HEIGHT) / openHours)));
  const scale = hourScale(foldedHours, hourHeight, FOLD_HEIGHT);

  // Open on the chosen day, then hold the same first day when the screen resizes.
  const positioned = useRef(false);
  useLayoutEffect(() => {
    if (!scroller || timelineWidth === 0) return;
    const index = positioned.current ? firstDay : Math.max(0, days.indexOf(initialDay ?? ""));
    positioned.current = true;
    scroller.scrollTo({ left: index * dayWidth, behavior: "instant" });
    // Only a new column width should reposition the timeline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, dayWidth]);
  useEffect(() => {
    if (timelineWidth === 0 || days.length === 0) return;
    onViewDays?.(days[firstDay], days[Math.min(days.length, firstDay + visibleDays) - 1]);
  }, [days, firstDay, onViewDays, timelineWidth, visibleDays]);

  const now = new Date();
  const today = isoDay(now);

  return (
    <>
      {timelineWidth > 0 && visibleDays < days.length && (
        <TripDayWindow days={days} busyDays={busyDays} start={firstDay} span={visibleDays} onSlide={(day, glide) => scroller?.scrollTo({ left: day * dayWidth, behavior: glide ? "auto" : "instant" })} />
      )}
      {unscheduledCount > 0 && <p className="flex-shrink-0 border-b border-border/60 px-4 py-1.5 text-xs text-muted-foreground">{unscheduledCount} not scheduled yet. See {unscheduledCount === 1 ? "it" : "them"} in the list.</p>}
      <div
        ref={setScroller}
        data-testid="shared-itinerary-hours"
        onScroll={(event) => { if (dayWidth > 0) setFirstDay(Math.max(0, Math.min(days.length - visibleDays, Math.round(event.currentTarget.scrollLeft / dayWidth)))); }}
        className="min-h-0 flex-1 snap-x snap-proximity overflow-auto overscroll-contain scroll-smooth bg-background/40"
        style={{ scrollPaddingLeft: GUTTER }}
      >
        <div className="grid w-max min-w-full" style={{ gridTemplateColumns: `${GUTTER}px repeat(${days.length}, ${dayWidth}px)` }}>
          <div ref={headerRef} className="sticky top-0 z-40 col-span-full grid grid-cols-subgrid border-b border-border bg-card">
            <span className="sticky left-0 z-10 bg-card" />
            {days.map((day, index) => {
              const date = parseIsoDay(day);
              return (
                <div key={day} className="flex min-w-0 snap-start items-center justify-center gap-1.5 border-l border-border/60 py-1.5 text-muted-foreground">
                  <span className="text-[11px] font-semibold uppercase tracking-wide">{date.toLocaleDateString("en-US", { weekday: "short" })}</span>
                  <span className={cn("flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-sm font-semibold", day === today ? "bg-primary text-primary-foreground" : "text-foreground")}>{index === firstDay || date.getDate() === 1 ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : date.getDate()}</span>
                </div>
              );
            })}
            <span className="sticky left-0 z-10 flex items-center justify-end border-t border-border/60 bg-card pr-2 text-[10px] font-medium text-muted-foreground">Stay</span>
            {days.map((day) => (
              <div key={`night-${day}`} className="min-h-8 min-w-0 space-y-0.5 border-l border-t border-border/60 bg-emerald-500/[0.04] p-1">
                {(stays.get(day) ?? []).map((item) => (
                  <button key={item.key} type="button" onClick={() => onOpenDay(day)} title={item.title ?? "Stay"} className="block w-full truncate rounded-md bg-emerald-600 px-1.5 py-1 text-left text-[11px] font-medium text-white shadow-sm">{item.title ?? "Stay"}</button>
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
                  <button key={hour} type="button" aria-expanded={showNight} aria-label={`${showNight ? "Fold away" : "Show"} quiet hours ${label}`} onClick={() => setShowNight(!showNight)} className="absolute inset-x-0 flex items-center justify-end gap-0.5 whitespace-nowrap pr-1.5 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground" style={{ top: scale.toY(hour * 60), height: FOLD_HEIGHT }}>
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
            <div key={day} data-hours-day={day} className="relative min-w-0 border-l border-border/60" style={{ height: scale.height, gridRow: 2, gridColumn: index + 2 }}>
              {day === today && <span className="pointer-events-none absolute inset-x-0 z-20 border-t border-red-500" style={{ top: scale.toY(now.getHours() * 60 + now.getMinutes()) }}><span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-red-500" /></span>}
              {(segments.get(day) ?? []).map(({ item, startMinute, endMinute, isStart, isEnd, lane, lanes }) => {
                const { journey, stop } = detailsOf(item);
                const ModeIcon = journey ? JOURNEY_ICONS[journey.mode] : null;
                const top = scale.toY(startMinute);
                const height = Math.max(22, scale.toY(endMinute) - top);
                const time = !item.startTime ? "Any time" : isStart && isEnd ? [formatTime(item.startTime), formatTime(item.endTime)].filter(Boolean).join("–") : isStart ? `${formatTime(item.startTime)} →` : isEnd ? `→ ${formatTime(item.endTime)}` : "Continues";
                const title = item.title || stop?.title || "Untitled";
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onOpenDay(day)}
                    title={`${title} · ${time}`}
                    className={cn("absolute z-10 flex flex-col items-stretch justify-start overflow-hidden rounded-md border-l-[3px] px-1.5 py-1 text-left shadow-sm hover:brightness-95", journey ? "text-white" : "border-primary bg-primary/90 text-primary-foreground")}
                    style={{ top, height, left: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)`, ...(journey ? { backgroundColor: TRAVEL_COLOR, borderLeftColor: "rgba(0,0,0,0.25)" } : {}) }}
                  >
                    <span className="flex items-center gap-0.5 text-xs font-semibold leading-tight">
                      {journey && ModeIcon && <ModeIcon className="mr-0.5 h-3.5 w-3.5 flex-shrink-0" aria-label={journeyModeMeta(journey.mode).label} />}
                      <span className={height >= 56 ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate"}>{title}</span>
                    </span>
                    <span className={cn("block truncate text-[11px] opacity-90", height < 36 && "hidden")}>{time}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
