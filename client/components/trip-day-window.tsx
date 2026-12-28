"use client";

import { useEffect, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { formatRange, formatShortDay, parseIsoDay } from "@/lib/calendar-days";
import { cn } from "@/lib/utils";

interface TripDayWindowProps {
  days: string[];
  /** Days with something on them get a dot. */
  busyDays: { has(day: string): boolean };
  /** Index of the first day in view, and how many are in view. */
  start: number;
  span: number;
  /** `glide` is false while dragging, when the timeline should keep up with the pointer. */
  onSlide: (start: number, glide: boolean) => void;
}

/** The whole trip in one strip, with a window over the days in view that slides along it. */
export default function TripDayWindow({ days, busyDays, start, span, onSlide }: TripDayWindowProps) {
  const [track, setTrack] = useState<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  /** Days between the window's left edge and the pointer holding it. */
  const [grab, setGrab] = useState<number | null>(null);

  useEffect(() => {
    if (!track) return;
    const observer = new ResizeObserver(() => setTrackWidth(track.clientWidth));
    observer.observe(track);
    return () => observer.disconnect();
  }, [track]);

  const lastStart = Math.max(0, days.length - span);
  const slide = (next: number, glide: boolean) => {
    const clamped = Math.max(0, Math.min(lastStart, Math.round(next)));
    if (clamped !== start) onSlide(clamped, glide);
  };
  const dayAt = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return ((event.clientX - bounds.left) / bounds.width) * days.length;
  };

  function onKeyDown(event: KeyboardEvent) {
    const next = {
      ArrowLeft: start - 1, ArrowDown: start - 1, ArrowRight: start + 1, ArrowUp: start + 1,
      PageDown: start - span, PageUp: start + span, Home: 0, End: lastStart,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    slide(next, true);
  }

  const cellWidth = trackWidth / Math.max(1, days.length);
  const labelEvery = Math.max(1, Math.ceil(22 / Math.max(1, cellWidth)));
  const monthStarts = days.flatMap((day, index) => (index === 0 || day.endsWith("-01") ? [index] : []));
  // Month names win over day numbers that would run into them.
  const labelFor = (day: string, index: number) => {
    const date = parseIsoDay(day);
    if (monthStarts.includes(index)) {
      const next = monthStarts.find((other) => other > index);
      if (next !== undefined && (next - index) * cellWidth < 30) return null;
      return date.toLocaleDateString("en-US", cellWidth >= 44 ? { month: "short", day: "numeric" } : { month: "short" });
    }
    if (index % labelEvery !== 0 || monthStarts.some((other) => Math.abs(other - index) * cellWidth < 26 && cellWidth < 26)) return null;
    return date.getDate();
  };

  const from = days[Math.min(start, days.length - 1)];
  const to = days[Math.min(start + span, days.length) - 1] ?? from;
  if (!from) return null;

  return (
    <nav aria-label="Trip days" className="flex flex-shrink-0 items-center gap-1 border-b border-border/60 px-3 py-1.5 sm:px-2">
      <button type="button" onClick={() => slide(start - span, true)} disabled={start <= 0} aria-label="Earlier days" className="hidden flex-shrink-0 rounded-full p-2 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30 sm:block"><ChevronLeft className="h-4 w-4" /></button>
      <div
        ref={setTrack}
        data-testid="trip-day-track"
        className={cn("relative flex h-10 min-w-0 flex-1 touch-none select-none", grab === null ? "cursor-pointer" : "cursor-grabbing")}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const day = dayAt(event);
          const inside = day >= start && day <= start + span;
          event.currentTarget.setPointerCapture(event.pointerId);
          // Pressing outside the window brings it over, centred on that day.
          setGrab(inside ? day - start : span / 2);
          if (!inside) slide(Math.floor(day) + 0.5 - span / 2, true);
        }}
        onPointerMove={(event) => { if (grab !== null && event.buttons) slide(dayAt(event) - grab, false); }}
        onPointerUp={() => setGrab(null)}
        onPointerCancel={() => setGrab(null)}
      >
        {days.map((day, index) => {
          const inView = index >= start && index < start + span;
          return (
            <span key={day} title={formatShortDay(day)} className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1" aria-hidden="true">
              <span className={cn("flex h-3.5 w-0 items-center justify-center whitespace-nowrap text-[11px] leading-none", inView ? "font-semibold text-primary" : "text-muted-foreground")}>{labelFor(day, index)}</span>
              <span className={cn("h-1.5 max-w-1.5 rounded-full", cellWidth >= 9 ? "w-1.5" : "w-[70%]", busyDays.has(day) ? "bg-primary" : "bg-border")} />
            </span>
          );
        })}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Days in view"
          aria-valuemin={1}
          aria-valuemax={lastStart + 1}
          aria-valuenow={start + 1}
          aria-valuetext={formatRange(from, to)}
          onKeyDown={onKeyDown}
          className={cn("absolute inset-y-0 rounded-xl border-2 border-primary/70 bg-primary/10 outline-none transition-[left,width] duration-150 focus-visible:ring-2 focus-visible:ring-primary/40", grab === null ? "cursor-grab" : "cursor-grabbing")}
          style={{ left: `${(start / days.length) * 100}%`, width: `${(Math.min(span, days.length) / days.length) * 100}%` }}
        />
      </div>
      <button type="button" onClick={() => slide(start + span, true)} disabled={start >= lastStart} aria-label="Later days" className="hidden flex-shrink-0 rounded-full p-2 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30 sm:block"><ChevronRight className="h-4 w-4" /></button>
    </nav>
  );
}
