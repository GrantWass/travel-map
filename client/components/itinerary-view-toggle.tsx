import { Clock, List } from "lucide-react";

import { cn } from "@/lib/utils";

export type ItineraryView = "hours" | "list";

const VIEWS = [
  { view: "list", label: "List", icon: List },
  { view: "hours", label: "Hours", icon: Clock },
] as const;

/** Switches an itinerary between a day-by-day list and the hourly calendar. */
export default function ItineraryViewToggle({ view, onChange }: { view: ItineraryView; onChange: (view: ItineraryView) => void }) {
  return (
    <div role="group" aria-label="Itinerary view" className="flex flex-shrink-0 gap-0.5 rounded-full bg-secondary p-0.5">
      {VIEWS.map(({ view: option, label, icon: Icon }) => (
        <button
          key={option}
          type="button"
          aria-pressed={view === option}
          onClick={() => { if (view !== option) onChange(option); }}
          className={cn("flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold", view === option ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  );
}
