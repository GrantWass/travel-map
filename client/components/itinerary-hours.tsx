"use client";

import { useEffect } from "react";

import type { ItineraryViewProps } from "@/components/itinerary-days";
import { ItineraryBlock, ItineraryGrid, useItineraryGrid } from "@/components/itinerary-grid";

/** Read-only: the same hourly calendar the editor uses. Choosing a block opens its day in the list, where the details are. */
export default function ItineraryHours({ days, items, detailsOf, initialDay, onViewDays, onOpenDay }: ItineraryViewProps & { onOpenDay: (day: string) => void }) {
  const grid = useItineraryGrid({ days, items, openDay: initialDay });
  const { firstDay, visibleDays, measured } = grid;
  const unscheduledCount = items.filter((item) => !item.dayDate).length;

  useEffect(() => {
    if (!measured || days.length === 0) return;
    onViewDays?.(days[firstDay], days[Math.min(days.length, firstDay + visibleDays) - 1]);
  }, [days, firstDay, measured, onViewDays, visibleDays]);

  return (
    <>
      {unscheduledCount > 0 && <p className="flex-shrink-0 border-b border-border/60 px-4 py-1.5 text-xs text-muted-foreground">{unscheduledCount} not scheduled yet. See {unscheduledCount === 1 ? "it" : "them"} in the list.</p>}
      <ItineraryGrid
        grid={grid}
        stayTitle={(item) => item.title ?? "Stay"}
        onOpenStay={(_item, day) => onOpenDay(day)}
        renderDay={(day, segments) => segments.map((segment) => {
          const { journey, stop } = detailsOf(segment.item);
          return (
            <ItineraryBlock
              key={segment.item.key}
              segment={segment}
              scale={grid.scale}
              label={segment.item.title || stop?.title || "Untitled"}
              journeyMode={journey?.mode}
              onClick={() => onOpenDay(day)}
              className="overflow-hidden"
            />
          );
        })}
      />
    </>
  );
}
