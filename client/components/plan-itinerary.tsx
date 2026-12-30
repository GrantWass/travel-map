"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  BedDouble,
  CalendarDays,
  Check,
  ChevronDown,
  AlertTriangle,
  Loader2,
  MoveVertical,
  Pin,
  Plus,
  Trash2,
  X,
} from "lucide-react";

import {
  getPlanItinerary,
  ApiError,
  savePlanItinerary,
  type PlanItinerarySourceType,
} from "@/lib/api-client";
import Modal from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import type { JourneyMode } from "@/lib/api-client";
import { JOURNEY_ICONS } from "@/components/journey-form";
import { TRAVEL_COLOR } from "@/lib/journeys";
import { ItineraryBlock, ItineraryGrid, useItineraryGrid } from "@/components/itinerary-grid";
import ItineraryDays, { type ItineraryDetails } from "@/components/itinerary-days";
import ItineraryViewToggle, { type ItineraryView } from "@/components/itinerary-view-toggle";
import { formatTime, minutesToTime, timeToMinutes } from "@/lib/itinerary-time";
import { MAX_TRIP_DAYS, addDays, daysInclusive, formatLongDay, formatShortDay, isoDay, listDays, parseIsoDay } from "@/lib/calendar-days";
import { findConflicts, itineraryDays, placeDatedTravel, travelLegs, withEnd, withStart, withValidEnd } from "@/lib/itinerary-layout";

export interface PlanItinerarySource {
  sourceType: PlanItinerarySourceType;
  sourceId: number;
  title: string;
  detail?: string | null;
  scheduleType: "time" | "night";
  defaultTime?: string;
  defaultDurationMinutes?: number;
  /** For travel: drives the block's colour and icon. */
  journeyMode?: JourneyMode;
  /** Dated travel is placed on its own day(s) automatically. */
  defaultDate?: string;
  returnDate?: string;
  /** What the read-only list shows under the title. */
  details?: ItineraryDetails;
}

interface Draft {
  key: string;
  dayDate: string | null;
  sourceType: PlanItinerarySourceType | null;
  sourceId: number | null;
  title: string | null;
  scheduleType: "time" | "night";
  startTime: string | null;
  endTime: string | null;
  endDayDate: string | null;
}

interface PlanItineraryProps {
  collectionName: string;
  sharedCollectionId?: number;
  sources: PlanItinerarySource[];
  /** Travel window from the plan, so the itinerary opens on the right days. */
  defaultStartDate?: string | null;
  defaultEndDate?: string | null;
}

function dayIndex(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function absoluteMinutes(day: string, clock: string | null) {
  return dayIndex(day) * 1440 + timeToMinutes(clock);
}

function splitAbsoluteMinutes(value: number) {
  const index = Math.floor(value / 1440);
  const minute = value - index * 1440;
  const date = new Date(index * 86_400_000);
  return {
    day: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`,
    time: minutesToTime(minute),
  };
}

function draftStartMinutes(item: Draft) {
  return item.dayDate ? absoluteMinutes(item.dayDate, item.startTime) : 0;
}

function draftEndMinutes(item: Draft) {
  const start = draftStartMinutes(item);
  if (!item.dayDate || !item.endTime) return start + 60;
  const end = absoluteMinutes(item.endDayDate ?? item.dayDate, item.endTime);
  return end > start ? end : start + 60;
}

function sourceKey(type: PlanItinerarySourceType | null, id: number | null) {
  return type && id ? `${type}-${id}` : null;
}

const AUTOSAVE_DELAY = 700;

function toSavedItem(draft: Draft) {
  const item = withValidEnd(draft);
  return {
    day_date: item.dayDate,
    source_type: item.sourceType,
    source_id: item.sourceId,
    title: item.title,
    schedule_type: item.scheduleType,
    start_time: item.startTime,
    end_time: item.endTime,
    end_day_date: item.endDayDate,
  };
}

/** Everything that gets saved, comparable. Keys are left out: they only exist on screen. */
function stateOf(drafts: Draft[], start: string | null, end: string | null) {
  return JSON.stringify([drafts.map(toSavedItem), start, end]);
}

function validTripDates(start: string, end: string) {
  return Boolean(start && end && end >= start && daysInclusive(start, end) <= MAX_TRIP_DAYS);
}

/** Drag, or use the arrow keys, to change when an item starts or ends. */
function ResizeHandle({ edge, label, day, time, minute, onDrag, onNudge }: {
  edge: "start" | "end";
  label: string;
  day: string;
  time: string | null;
  minute: number;
  onDrag: (event: ReactPointerEvent<HTMLElement>) => void;
  onNudge: (direction: -1 | 1) => void;
}) {
  return (
    <span
      role="slider"
      tabIndex={0}
      aria-label={`Adjust ${edge} for ${label}`}
      aria-valuemin={0}
      aria-valuemax={1439}
      aria-valuenow={minute}
      aria-valuetext={`${formatLongDay(day)} ${formatTime(time)}`}
      onPointerDown={onDrag}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        event.stopPropagation();
        onNudge(event.key === "ArrowUp" ? -1 : 1);
      }}
      className={cn("absolute inset-x-1 flex h-3 cursor-ns-resize touch-none items-center justify-center rounded-full bg-black/15 opacity-0 transition-opacity hover:opacity-100 focus:opacity-100", edge === "start" ? "-top-1.5" : "-bottom-1.5")}
    >
      <MoveVertical className="h-2.5 w-2.5" />
    </span>
  );
}

export default function PlanItinerary({ collectionName, sharedCollectionId, sources, defaultStartDate, defaultEndDate }: PlanItineraryProps) {
  const firstDay = defaultStartDate ?? isoDay(new Date());
  const [open, setOpen] = useState(false);
  /** Editing happens on the hours; the list is for reading. */
  const [view, setView] = useState<ItineraryView>("hours");
  const listDaysInView = useRef<[string, string] | null>(null);
  const trackListDays = useCallback((first: string, last: string) => { listDaysInView.current = [first, last]; }, []);
  const [loading, setLoading] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  /** What the server holds, as `stateOf` writes it. Null until loaded: nothing saves before then. */
  const [savedState, setSavedState] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(firstDay);
  const [selectedTime, setSelectedTime] = useState("09:00");
  const [selectedDraftKey, setSelectedDraftKey] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(firstDay);
  const [endDate, setEndDate] = useState(defaultEndDate ?? isoDay(addDays(new Date(`${firstDay}T00:00:00`), 6)));
  /** Small screens only: the add/edit tray folds away so the calendar gets the height. */
  const [trayOpen, setTrayOpen] = useState(false);
  const newTitleRef = useRef<HTMLInputElement>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const dragMoved = useRef(false);
  const loadedCollection = useRef<string | null>(null);
  const revision = useRef<string | undefined>(undefined);
  const [hasConflict, setHasConflict] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const saveInFlight = useRef(false);
  /** Closing: save whatever is left without waiting for a pause in editing. */
  const closing = useRef(false);
  const failedState = useRef<string | null>(null);
  const temporaryId = useRef(0);
  const latest = useRef({ drafts, startDate, endDate, savedState, isDirty: false, hasConflict });
  const saveLatestRef = useRef<() => Promise<void>>(async () => {});
  const closePanel = useCallback(() => {
    closing.current = true;
    void saveLatestRef.current();
    if (!latest.current.isDirty || latest.current.hasConflict) loadedCollection.current = null;
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    closing.current = false;
    if (loadedCollection.current === collectionName) return;
    loadedCollection.current = collectionName;
    setSavedState(null);
    setLoading(true);
    setError(null);
    getPlanItinerary(collectionName, sharedCollectionId)
      .then((itinerary) => {
        revision.current = itinerary.revision;
        setHasConflict(false);
        failedState.current = null;
        const mapped = itinerary.items.map((item) => ({
          key: `db-${item.plan_itinerary_item_id}`,
          dayDate: item.day_date,
          sourceType: item.source_type,
          sourceId: item.source_id,
          title: item.title,
          scheduleType: item.schedule_type,
          startTime: item.start_time?.slice(0, 5) ?? null,
          endTime: item.end_time?.slice(0, 5) ?? null,
          endDayDate: item.end_day_date ?? item.day_date,
        }));
        // Dated travel goes on its own days; the booking is the source of truth.
        const placement = placeDatedTravel<Draft>(mapped, sourcesRef.current, (fields) => ({ key: nextKey(), ...fields } as Draft));
        const reconciled = placement.drafts;
        const scheduledDays = reconciled.flatMap((item) => [item.dayDate, item.endDayDate]).filter((day): day is string => Boolean(day)).sort();
        const firstScheduledDay = scheduledDays[0];
        const lastScheduledDay = scheduledDays[scheduledDays.length - 1];
        // Fall back to the plan's own dates before "today": an itinerary opened
        // for a trip months away should not start on the current week.
        let nextStart = itinerary.start_date ?? defaultStartDate ?? firstScheduledDay ?? isoDay(new Date());
        let nextEnd = itinerary.end_date ?? defaultEndDate ?? lastScheduledDay ?? isoDay(addDays(parseIsoDay(nextStart), 6));
        // Never hide travel outside the trip window: stretch the window to cover it.
        if (firstScheduledDay && firstScheduledDay < nextStart) nextStart = firstScheduledDay;
        if (lastScheduledDay && lastScheduledDay > nextEnd) nextEnd = lastScheduledDay;
        setStartDate(nextStart);
        setEndDate(nextEnd);
        setDrafts(reconciled);
        // Compared with what the server has, so anything placed above saves itself.
        setSavedState(stateOf(mapped, itinerary.start_date, itinerary.end_date));
        if (placement.placed.length > 0) {
          setNotice(`Placed ${placement.placed.length === 1 ? placement.placed[0] : `${placement.placed.length} travel items`} on ${placement.placed.length === 1 ? "its" : "their"} booked dates.`);
        }
        // Mid-trip, today is the day you want; before it, start at the beginning.
        const today = isoDay(new Date());
        setSelectedDay(today >= nextStart && today <= nextEnd ? today : nextStart);
      })
      .catch(() => {
        loadedCollection.current = null;
        setError("Could not load this itinerary.");
      })
      .finally(() => setLoading(false));
    // nextKey is stable in behaviour; re-running on its identity would reload on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionName, sharedCollectionId, open, loadAttempt, defaultStartDate, defaultEndDate]);

  // Travel added or re-dated after the first load: place it too. Without this a
  // newly dated ferry is neither on the calendar nor in the add list.
  const datedTravelSignature = sources
    .filter((source) => source.sourceType === "journey" && travelLegs(source).length > 0)
    .map((source) => `${source.sourceId}:${source.defaultDate}:${source.defaultTime ?? ""}:${source.returnDate ?? ""}`)
    .join("|");
  useEffect(() => {
    // Before the saved itinerary arrives the calendar is empty, and everything would look unplaced.
    if (!open || loading || savedState === null || loadedCollection.current !== collectionName) return;
    const placement = placeDatedTravel<Draft>(drafts, sourcesRef.current, (fields) => ({ key: nextKey(), ...fields } as Draft));
    if (placement.placed.length === 0) return;
    const days = placement.drafts.flatMap((item) => [item.dayDate, item.endDayDate]).filter((day): day is string => Boolean(day)).sort();
    const nextStart = days[0] && days[0] < startDate ? days[0] : startDate;
    const nextEnd = days.length && days[days.length - 1] > endDate ? days[days.length - 1] : endDate;
    setDrafts(placement.drafts);
    if (nextStart !== startDate || nextEnd !== endDate) updateTripDates(nextStart, nextEnd);
    setNotice(`Placed ${placement.placed.length === 1 ? placement.placed[0] : `${placement.placed.length} travel items`} on ${placement.placed.length === 1 ? "its" : "their"} booked dates.`);
    // Runs when dated travel changes (or the panel opens), not on every draft edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loading, datedTravelSignature]);

  const sourceMap = useMemo(
    () => new Map(sources.map((source) => [`${source.sourceType}-${source.sourceId}`, source])),
    [sources],
  );
  const usedSources = new Set(drafts.map((item) => sourceKey(item.sourceType, item.sourceId)).filter(Boolean));
  const availableSources = sources.filter((source) => {
    if (source.sourceType === "journey") return travelLegs(source).length === 0; // dated travel places itself
    if (source.scheduleType === "night") {
      return !drafts.some((item) =>
        item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.dayDate === selectedDay
      );
    }
    return !usedSources.has(`${source.sourceType}-${source.sourceId}`);
  });
  const selectedDraft = drafts.find((item) => item.key === selectedDraftKey) ?? null;
  const conflicts = findConflicts(drafts);
  const conflictKeys = new Set(conflicts.flatMap((conflict) => [conflict.a, conflict.b]));
  const draftTitle = (key: string) => {
    const item = drafts.find((draft) => draft.key === key);
    return item ? sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "")?.title ?? item.title ?? "Item" : "Item";
  };
  const listItems = useMemo(
    () => view === "list" ? drafts.map((item) => ({ ...item, title: sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "")?.title ?? item.title })) : [],
    [view, drafts, sourceMap],
  );
  const listedDays = useMemo(() => itineraryDays(listItems, startDate, endDate), [listItems, startDate, endDate]);
  /** Booked travel: its day (and time, when booked) come from the travel itself. */
  const pinOf = (item: Draft) => {
    const source = item.sourceType === "journey" ? sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "") : undefined;
    if (!source || travelLegs(source).length === 0) return null;
    return { day: true, time: Boolean(source.defaultTime) };
  };
  const scheduledCount = drafts.filter((item) => item.dayDate).length;
  const currentState = stateOf(drafts, startDate, endDate);
  const isDirty = savedState !== null && currentState !== savedState;
  latest.current = { drafts, startDate, endDate, savedState, isDirty, hasConflict };
  saveLatestRef.current = saveLatest;

  // Every edit saves itself after a short pause; a failed save waits for the next edit or Retry.
  useEffect(() => {
    if (!isDirty || saving || draggingKey || hasConflict || failedState.current === currentState || !validTripDates(startDate, endDate)) return;
    const timer = window.setTimeout(() => void saveLatestRef.current(), AUTOSAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [currentState, isDirty, saving, draggingKey, hasConflict, startDate, endDate]);

  // Leaving within that pause must not lose the edit.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") void saveLatestRef.current(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      closing.current = true;
      void saveLatestRef.current();
    };
  }, []);
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  const tripLength = startDate && endDate && endDate >= startDate ? daysInclusive(startDate, endDate) : 0;
  // Only the trip's own days, on one continuous timeline.
  const tripDays = useMemo(() => listDays(startDate, endDate), [endDate, startDate]);
  const grid = useItineraryGrid({ days: tripDays, items: drafts, openDay: selectedDay, holdHours: draggingKey !== null });
  const { scroller, viewportHeight, hourHeight, firstDay: firstVisibleDay, visibleDays } = grid;
  const selectedTimeTop = grid.scale.toY(timeToMinutes(selectedTime));
  // Drags outlive the render that started them, so they read the live scale.
  const gridScale = useRef(grid.scale);
  gridScale.current = grid.scale;
  const pointerMinute = (clientY: number, columnTop: number) => gridScale.current.toMinute(clientY - columnTop);

  const outsideDays = drafts
    .filter((item) => item.dayDate && tripDays.length > 0 && (item.dayDate < startDate || item.dayDate > endDate))
    .flatMap((item) => [item.dayDate!, item.endDayDate ?? item.dayDate!])
    .sort();
  const outsideCount = drafts.filter((item) => item.dayDate && tripDays.length > 0 && (item.dayDate < startDate || item.dayDate > endDate)).length;

  // The tray takes height from the calendar on small screens; don't let it cover the chosen time.
  useEffect(() => {
    if (!scroller || !trayOpen || viewportHeight <= 0) return;
    if (selectedTimeTop < scroller.scrollTop || selectedTimeTop > scroller.scrollTop + viewportHeight - hourHeight) {
      scroller.scrollTo({ top: Math.max(0, selectedTimeTop - viewportHeight / 3) });
    }
    // Only a height change can cover it; picking a time never should scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, trayOpen, viewportHeight]);

  /** Switch views without losing your place. */
  function switchView(next: ItineraryView) {
    const range = listDaysInView.current;
    if (next === "hours" && range && (!selectedDay || selectedDay < range[0] || selectedDay > range[1])) setSelectedDay(range[0]);
    if (next === "list") {
      listDaysInView.current = null;
      setSelectedDraftKey(null);
    }
    setView(next);
  }

  function followScroll(first: number) {
    // What you add should land on a day you can see.
    const selected = tripDays.indexOf(selectedDay ?? "");
    if (!selectedDraftKey && (selected < first || selected >= first + visibleDays)) setSelectedDay(tripDays[first] ?? null);
  }

  function scrollToDay(day: string) {
    const index = tripDays.indexOf(day);
    if (index < 0 || (index >= firstVisibleDay && index < firstVisibleDay + visibleDays)) return;
    grid.slideTo(index);
  }

  function selectDraft(item: Draft, day: string) {
    setSelectedDay(day);
    setSelectedDraftKey(item.key);
    setTrayOpen(true);
  }

  function updateDraft(key: string, change: (item: Draft) => Draft) {
    setDrafts((current) => current.map((item) => item.key === key ? change(item) : item));
  }

  function nextKey() {
    temporaryId.current += 1;
    return `tmp-${temporaryId.current}`;
  }

  function addSource(source: PlanItinerarySource) {
    setDrafts((current) => [...current, withValidEnd<Draft>({
      key: nextKey(),
      dayDate: selectedDay,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      title: source.title,
      scheduleType: source.scheduleType,
      startTime: source.scheduleType === "time" ? source.defaultTime ?? selectedTime : null,
      endTime: source.scheduleType === "time" ? minutesToTime(
        timeToMinutes(source.defaultTime ?? selectedTime) + (source.defaultDurationMinutes ?? 60),
      ) : null,
      endDayDate: source.scheduleType === "time" ? selectedDay : null,
    })]);
    // Move on to the next free slot so adding several in a row doesn't stack them.
    if (source.scheduleType === "time" && !source.defaultTime) {
      setSelectedTime(minutesToTime(timeToMinutes(selectedTime) + (source.defaultDurationMinutes ?? 60)));
    }
  }

  function addFreeform() {
    const title = newTitle.trim();
    if (!title) return;
    setDrafts((current) => [...current, withValidEnd<Draft>({
      key: nextKey(), dayDate: selectedDay, sourceType: null, sourceId: null, title,
      scheduleType: "time", startTime: selectedTime,
      endTime: minutesToTime(timeToMinutes(selectedTime) + 60),
      endDayDate: selectedDay,
    })]);
    setNewTitle("");
    setSelectedTime(minutesToTime(timeToMinutes(selectedTime) + 60));
  }

  /** Saves what is on screen. One save at a time, so a save can't conflict with the one before it. */
  async function saveLatest() {
    if (saveInFlight.current || !latest.current.isDirty) return;
    saveInFlight.current = true;
    setSaving(true);
    try {
      let saved = latest.current.savedState;
      do {
        const { drafts: items, startDate: start, endDate: end, hasConflict: conflicted } = latest.current;
        const state = stateOf(items, start, end);
        if (saved === null || conflicted || state === saved || !validTripDates(start, end)) break;
        try {
          const itinerary = await savePlanItinerary(collectionName, items.map(toSavedItem), start, end, sharedCollectionId, revision.current);
          revision.current = itinerary.revision;
          failedState.current = null;
          saved = state;
          setSavedState(state);
          setError(null);
        } catch (saveError) {
          failedState.current = state;
          if (saveError instanceof ApiError && saveError.status === 409) {
            setHasConflict(true);
            setError("This itinerary was changed somewhere else, so your last edit wasn't saved.");
          } else {
            setError(`Your latest changes aren't saved. ${saveError instanceof ApiError ? saveError.message : "Check your connection."}`);
          }
          break;
        }
      } while (closing.current);
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  function loadLatest() {
    loadedCollection.current = null;
    setLoadAttempt((attempt) => attempt + 1);
  }

  function updateTripDates(nextStart: string, nextEnd: string) {
    setStartDate(nextStart);
    setEndDate(nextEnd);
    if (!nextStart || !nextEnd || nextEnd < nextStart) {
      setDateError("Choose an end date on or after the start date.");
      return;
    }
    if (daysInclusive(nextStart, nextEnd) > MAX_TRIP_DAYS) {
      setDateError("Trips can be up to two years long.");
      return;
    }
    setDateError(null);
    setSelectedDay(nextStart);
    grid.slideTo(0);
  }

  function resizeTime(item: Draft, edge: "start" | "end", event: ReactPointerEvent<HTMLElement>) {
    if (item.scheduleType !== "time" || !item.dayDate) return;
    if (edge === "start" && pinOf(item)) return;
    event.preventDefault();
    event.stopPropagation();
    const endDay = item.endDayDate ?? item.dayDate;
    const originalStart = draftStartMinutes(item);
    const originalEnd = item.endTime ? absoluteMinutes(endDay, item.endTime) : draftEndMinutes(item);
    const tripStart = absoluteMinutes(startDate, "00:00");
    const tripEnd = absoluteMinutes(endDate, "23:45");
    const onMove = (moveEvent: PointerEvent) => {
      const hovered = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY) as HTMLElement | null;
      const column = hovered?.closest<HTMLElement>("[data-itinerary-day]");
      const nextDay = column?.dataset.itineraryDay;
      if (!column || !nextDay || !isTripDay(nextDay)) return;
      setDraggingKey(item.key);
      const bounds = column.getBoundingClientRect();
      const rawMinute = pointerMinute(moveEvent.clientY, bounds.top);
      const minute = Math.max(0, Math.min(23 * 60 + 45, Math.round(rawMinute / 15) * 15));
      const pointed = dayIndex(nextDay) * 1440 + minute;
      const next = edge === "start"
        ? splitAbsoluteMinutes(Math.max(tripStart, Math.min(originalEnd - 15, pointed)))
        : splitAbsoluteMinutes(Math.min(tripEnd, Math.max(originalStart + 15, pointed)));
      setDrafts((current) => current.map((draft) => {
        if (draft.key !== item.key) return draft;
        return edge === "start"
          ? { ...draft, dayDate: next.day, startTime: next.time }
          : { ...draft, endDayDate: next.day, endTime: next.time };
      }));
    };
    const onUp = () => {
      setDraggingKey(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function moveTime(item: Draft, event: ReactPointerEvent<HTMLElement>) {
    if (item.scheduleType !== "time" || !item.dayDate) return;
    const pin = pinOf(item);
    if (pin?.time) return;
    event.preventDefault();
    const originX = event.clientX;
    const originY = event.clientY;
    const start = draftStartMinutes(item);
    const end = draftEndMinutes(item);
    const duration = Math.max(15, end - start);
    const originColumn = event.currentTarget.closest<HTMLElement>("[data-itinerary-day]");
    const originDay = originColumn?.dataset.itineraryDay ?? item.dayDate;
    const originBounds = originColumn?.getBoundingClientRect();
    const originMinute = originBounds
      ? pointerMinute(event.clientY, originBounds.top)
      : timeToMinutes(item.startTime);
    const grabOffset = dayIndex(originDay) * 1440 + originMinute - start;
    const tripStart = absoluteMinutes(startDate, "00:00");
    const tripEnd = absoluteMinutes(endDate, "23:45");
    let moved = false;
    dragMoved.current = false;

    const onMove = (moveEvent: PointerEvent) => {
      if (!moved && Math.hypot(moveEvent.clientX - originX, moveEvent.clientY - originY) < 4) return;
      moved = true;
      dragMoved.current = true;
      setDraggingKey(item.key);
      const hovered = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY) as HTMLElement | null;
      const column = hovered?.closest<HTMLElement>("[data-itinerary-day]");
      const nextDay = column?.dataset.itineraryDay;
      if (!column || !nextDay || !isTripDay(nextDay)) return;
      const bounds = column.getBoundingClientRect();
      const rawMinute = pointerMinute(moveEvent.clientY, bounds.top);
      const pointer = dayIndex(nextDay) * 1440 + rawMinute;
      const lockedDay = pin?.day ? dayIndex(item.dayDate!) * 1440 : null;
      const unclamped = Math.max(tripStart, Math.min(tripEnd - duration, Math.round((pointer - grabOffset) / 15) * 15));
      // Booked day stays put; only the time of day can move.
      const nextStart = lockedDay === null ? unclamped : lockedDay + Math.max(0, Math.min(1440 - 15, unclamped - Math.floor(unclamped / 1440) * 1440));
      const nextEnd = nextStart + duration;
      const startParts = splitAbsoluteMinutes(nextStart);
      const endParts = splitAbsoluteMinutes(nextEnd);
      setDrafts((current) => current.map((draft) => draft.key === item.key ? {
        ...draft,
        dayDate: startParts.day,
        startTime: startParts.time,
        endDayDate: endParts.day,
        endTime: endParts.time,
      } : draft));
      setSelectedDay(startParts.day);
      setSelectedTime(startParts.time);
    };
    const onUp = () => {
      setDraggingKey(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function nudgeTime(item: Draft, edge: "start" | "end", direction: -1 | 1) {
    if (!item.dayDate) return;
    const start = draftStartMinutes(item);
    const end = draftEndMinutes(item);
    const next = edge === "start"
      ? splitAbsoluteMinutes(Math.min(end - 15, Math.max(absoluteMinutes(startDate, "00:00"), start + direction * 15)))
      : splitAbsoluteMinutes(Math.max(start + 15, Math.min(absoluteMinutes(endDate, "23:45"), end + direction * 15)));
    setDrafts((current) => current.map((draft) => {
      if (draft.key !== item.key) return draft;
      return edge === "start"
        ? { ...draft, dayDate: next.day, startTime: next.time }
        : { ...draft, endDayDate: next.day, endTime: next.time };
    }));
  }

  function isTripDay(value: string) {
    return Boolean(startDate && endDate && value >= startDate && value <= endDate);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          // Someone else may have edited it since; unsaved edits stay.
          if (!latest.current.isDirty && !saveInFlight.current) loadedCollection.current = null;
          setOpen(true);
        }}
        className="flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition-all hover:bg-primary/90 hover:shadow-md"
        aria-label={`Open itinerary for ${collectionName}`}
      >
        <CalendarDays className="h-3.5 w-3.5" />
        Itinerary{scheduledCount ? ` · ${scheduledCount}` : ""}
      </button>

      <Modal
        open={open}
        onClose={closePanel}
        size="full"
        title={collectionName}
        label={`${collectionName} itinerary`}
        closeLabel="Close itinerary panel"
        subtitle={`${tripLength > 0 ? `${tripLength} ${tripLength === 1 ? "day" : "days"} · ` : ""}${scheduledCount} scheduled`}
        actions={
          <>
              {view === "hours" && <div className="order-last flex w-full items-center gap-2 sm:order-none sm:w-auto">
                <input type="date" aria-label="Itinerary start date" value={startDate} onChange={(event) => updateTripDates(event.target.value, endDate)} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground sm:flex-none" />
                <span className="text-muted-foreground">–</span>
                <input type="date" aria-label="Itinerary end date" value={endDate} min={startDate} onChange={(event) => updateTripDates(startDate, event.target.value)} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground sm:flex-none" />
              </div>}
              <div className="ml-auto flex flex-shrink-0 items-center gap-1">
                <p role="status" className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                  {savedState === null ? null : saving ? <><Loader2 className="h-3 w-3 animate-spin" />Saving…</> : error || dateError ? "Not saved" : isDirty ? "Saving…" : <><Check className="h-3 w-3" />Saved</>}
                </p>
                <ItineraryViewToggle view={view} onChange={switchView} />
              </div>
          </>
        }
      >
            {(error || dateError) && <div role="alert" className="flex flex-shrink-0 items-center gap-3 bg-destructive/10 px-4 py-2 text-xs text-destructive">
              <span className="min-w-0 flex-1">{error || dateError}</span>
              {error && (savedState === null || hasConflict
                ? <button type="button" onClick={loadLatest} className="flex-shrink-0 font-semibold underline underline-offset-2">{hasConflict ? "Load latest" : "Try again"}</button>
                : <button type="button" disabled={saving} onClick={() => void saveLatest()} className="flex-shrink-0 font-semibold underline underline-offset-2">Retry</button>)}
            </div>}
            {view === "hours" && outsideCount > 0 && !loading && <p className="flex flex-shrink-0 items-center gap-2 border-b border-border/60 px-4 py-1.5 text-xs text-muted-foreground">{outsideCount} {outsideCount === 1 ? "item falls" : "items fall"} outside these dates.<button type="button" onClick={() => updateTripDates(outsideDays[0] < startDate ? outsideDays[0] : startDate, outsideDays[outsideDays.length - 1] > endDate ? outsideDays[outsideDays.length - 1] : endDate)} className="font-semibold text-primary hover:underline">Extend dates</button></p>}

            {loading ? (
              <div className="flex min-h-0 flex-1 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : view === "list" ? (
              <ItineraryDays
                days={listedDays}
                items={listItems}
                detailsOf={(item) => sourceMap.get(`${item.sourceType}-${item.sourceId}`)?.details ?? {}}
                initialDay={selectedDay}
                onViewDays={trackListDays}
              />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <ItineraryGrid
                    grid={grid}
                    stayTitle={(item) => draftTitle(item.key)}
                    onOpenStay={selectDraft}
                    onFirstDay={followScroll}
                    selectedDay={selectedDay}
                    selectedKey={selectedDraftKey}
                    onSelectDay={(day) => { setSelectedDay(day); setSelectedDraftKey(null); }}
                    onSelectNight={(day) => { setSelectedDay(day); setSelectedDraftKey(null); setTrayOpen(true); }}
                    onSelectTime={(day, minute) => {
                      setSelectedDay(day);
                      setSelectedTime(minutesToTime(Math.round(minute / 15) * 15));
                      setSelectedDraftKey(null);
                      setTrayOpen(true);
                      // With the side panel in view, a click is ready to type into.
                      if (window.matchMedia("(min-width: 1024px)").matches) newTitleRef.current?.focus({ preventScroll: true });
                    }}
                    renderDay={(day, segments) => <>
                      {selectedDay === day && !selectedDraft && <span className="pointer-events-none absolute inset-x-1 z-10 border-t-2 border-primary/60" style={{ top: selectedTimeTop }}><span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-primary" /></span>}
                      {segments.map((segment) => {
                        const { item } = segment;
                        const pin = pinOf(item);
                        const label = draftTitle(item.key);
                        const endDay = item.endDayDate ?? item.dayDate!;
                        return (
                          <ItineraryBlock
                            key={item.key}
                            segment={segment}
                            scale={grid.scale}
                            label={label}
                            journeyMode={sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "")?.journeyMode}
                            badges={<>
                              {pin && <Pin className="h-2.5 w-2.5 flex-shrink-0" aria-label="Booked" />}
                              {conflictKeys.has(item.key) && <AlertTriangle className="h-2.5 w-2.5 flex-shrink-0 text-amber-200" aria-label="Overlaps" />}
                            </>}
                            title={`${pin?.time ? "Booked time — edit the travel to change it" : pin ? "Booked day — drag to change the time" : "Drag to reschedule"} · ${formatLongDay(item.dayDate!)} ${formatTime(item.startTime)} to ${formatLongDay(endDay)} ${formatTime(item.endTime)} · ${label}`}
                            onPointerDown={(event) => moveTime(item, event)}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (dragMoved.current) { dragMoved.current = false; return; }
                              setSelectedTime(segment.isStart ? item.startTime ?? "09:00" : minutesToTime(segment.startMinute));
                              selectDraft(item, day);
                            }}
                            className={cn(
                              "touch-none overflow-visible active:cursor-grabbing",
                              pin?.time ? "cursor-pointer" : "cursor-grab",
                              conflictKeys.has(item.key) && "ring-2 ring-amber-400",
                              selectedDraftKey === item.key && "ring-2 ring-foreground/40 ring-offset-1",
                              draggingKey === item.key && "z-30 scale-[1.02] opacity-80 shadow-lg",
                            )}
                          >
                            {segment.isStart && <ResizeHandle edge="start" label={label} day={item.dayDate!} time={item.startTime} minute={timeToMinutes(item.startTime)} onDrag={(event) => resizeTime(item, "start", event)} onNudge={(direction) => nudgeTime(item, "start", direction)} />}
                            {segment.isEnd && <ResizeHandle edge="end" label={label} day={endDay} time={item.endTime} minute={timeToMinutes(item.endTime, timeToMinutes(item.startTime) + 60)} onDrag={(event) => resizeTime(item, "end", event)} onNudge={(direction) => nudgeTime(item, "end", direction)} />}
                          </ItineraryBlock>
                        );
                      })}
                    </>}
                  />
                </div>

                <section aria-label="Add and edit" className="flex flex-shrink-0 flex-col border-t border-border bg-card lg:w-80 lg:border-l lg:border-t-0">
                  <button type="button" onClick={() => { setTrayOpen((current) => !current); setNotice(null); }} aria-expanded={trayOpen} className="flex min-h-12 items-center gap-2 px-4 text-left text-xs font-semibold text-foreground lg:hidden">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{selectedDraft ? draftTitle(selectedDraft.key) : `Add to ${selectedDay ? formatShortDay(selectedDay) : "your itinerary"} · ${formatTime(selectedTime)}`}</span>
                      {notice && <span role="status" className="flex items-center gap-1 text-[11px] font-normal text-muted-foreground"><Pin className="h-2.5 w-2.5 flex-shrink-0 text-primary" /><span className="truncate">{notice}</span></span>}
                    </span>
                    {conflicts.length > 0 && <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3 w-3" />{conflicts.length}</span>}
                    <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", !trayOpen && "rotate-180")} />
                  </button>
                  <div className={cn("max-h-[42dvh] min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-4 pb-4 lg:flex lg:max-h-none lg:pt-4", trayOpen ? "flex" : "hidden")}>
                    {notice && <p role="status" className="hidden items-start gap-1.5 text-xs leading-relaxed text-muted-foreground lg:flex"><Pin className="mt-1 h-3 w-3 flex-shrink-0 text-primary" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{notice}</span><button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="-mr-1 flex-shrink-0 rounded-full p-1 hover:bg-secondary hover:text-foreground"><X className="h-3 w-3" /></button></p>}
                    {selectedDraft && (() => {
                      const pin = pinOf(selectedDraft);
                      const field = "min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground disabled:opacity-60";
                      const { key } = selectedDraft;
                      return (
                        <div className="flex flex-col gap-3 rounded-xl bg-secondary/60 p-3">
                          <div className="flex items-start gap-2">
                            <h3 className="min-w-0 flex-1 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{draftTitle(key)}</h3>
                            <button type="button" onClick={() => setSelectedDraftKey(null)} aria-label="Finish editing" className="-mr-1 -mt-1 rounded-full p-1.5 text-muted-foreground hover:bg-card hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">{selectedDraft.scheduleType === "night" ? "Night of" : "Starts"}</span>
                            <div className="flex gap-2">
                              <input type="date" min={startDate} max={endDate} disabled={Boolean(pin)} value={selectedDraft.dayDate ?? ""} onChange={(event) => { updateDraft(key, (item) => withStart(item, { dayDate: event.target.value || null })); }} aria-label="Activity start date" className={field} />
                              {selectedDraft.scheduleType === "time" && <input type="time" step={900} disabled={pin?.time} value={selectedDraft.startTime ?? ""} onChange={(event) => updateDraft(key, (item) => withStart(item, { startTime: event.target.value || null }))} aria-label="Activity start time" className={field} />}
                            </div>
                          </div>
                          {selectedDraft.scheduleType === "time" && <div className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">Ends</span>
                            <div className="flex gap-2">
                              <input type="date" min={selectedDraft.dayDate ?? startDate} max={endDate} value={selectedDraft.endDayDate ?? selectedDraft.dayDate ?? ""} onChange={(event) => updateDraft(key, (item) => withEnd(item, { endDayDate: event.target.value || null }))} aria-label="Activity end date" className={field} />
                              <input type="time" step={900} value={selectedDraft.endTime ?? ""} onChange={(event) => updateDraft(key, (item) => withEnd(item, { endTime: event.target.value || null }))} aria-label="Activity end time" className={field} />
                            </div>
                          </div>}
                          {pin && <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Pin className="h-3 w-3 flex-shrink-0" />Booked. Edit the travel in your plan to change {pin.time ? "when it leaves" : "its day"}.</p>}
                          <button type="button" onClick={() => { setDrafts((current) => current.filter((item) => item.key !== key)); setSelectedDraftKey(null); }} aria-label="Remove selected itinerary item" className="inline-flex items-center gap-1.5 self-start rounded-lg py-1 text-xs font-medium text-destructive hover:underline"><Trash2 className="h-3.5 w-3.5" />Remove from itinerary</button>
                        </div>
                      );
                    })()}

                    {conflicts.length > 0 && <div className="flex flex-col gap-1.5 text-xs">
                      {conflicts.map((conflict) => (
                        <button key={`${conflict.a}-${conflict.b}`} type="button" onClick={() => { setSelectedDay(conflict.day); setSelectedDraftKey(conflict.b); scrollToDay(conflict.day); }} className="flex items-start gap-1.5 text-left text-amber-700 hover:underline dark:text-amber-400">
                          <AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{formatShortDay(conflict.day)}: <strong>{draftTitle(conflict.a)}</strong> overlaps <strong>{draftTitle(conflict.b)}</strong></span>
                        </button>
                      ))}
                    </div>}

                    <div className="flex flex-col gap-2">
                      <h3 className="hidden text-sm font-semibold text-foreground lg:block">Add to {selectedDay ? formatShortDay(selectedDay) : "your itinerary"} · {formatTime(selectedTime)}</h3>
                      <form onSubmit={(event) => { event.preventDefault(); addFreeform(); }} className="flex min-w-0 gap-2"><input ref={newTitleRef} aria-label="New itinerary item" value={newTitle} onChange={(event) => setNewTitle(event.target.value)} placeholder="Add a meal, walk, reservation…" className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-2 text-xs outline-none focus:border-primary" /><button type="submit" disabled={!newTitle.trim()} className="flex-shrink-0 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-40">Add</button></form>
                    </div>

                    {[
                      { label: "From your plan", items: availableSources.filter((source) => source.scheduleType === "time") },
                      { label: selectedDay ? `Stay the night of ${formatShortDay(selectedDay)}` : "Stays", items: availableSources.filter((source) => source.scheduleType === "night") },
                    ].filter((group) => group.items.length > 0).map((group) => (
                      <div key={group.label} className="flex flex-col gap-1">
                        <h4 className="text-xs font-medium text-muted-foreground">{group.label}</h4>
                        {group.items.map((source) => (
                          <button key={`${source.sourceType}-${source.sourceId}`} type="button" onClick={() => addSource(source)} className="-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-primary/5">
                            <span className={cn("flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg", source.scheduleType === "night" ? "bg-stay/10 text-stay" : source.journeyMode ? "" : "bg-activity/10 text-activity")} style={source.journeyMode ? { backgroundColor: `${TRAVEL_COLOR}1a`, color: TRAVEL_COLOR } : undefined}>{source.scheduleType === "night" ? <BedDouble className="h-3.5 w-3.5" /> : source.journeyMode ? (() => { const Icon = JOURNEY_ICONS[source.journeyMode]; return <Icon className="h-3.5 w-3.5" />; })() : <Plus className="h-3.5 w-3.5" />}</span>
                            <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-foreground">{source.title}</span>{source.detail && <span className="block truncate text-[11px] text-muted-foreground">{source.detail}</span>}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                    {availableSources.length === 0 && <p className="text-xs text-muted-foreground">Everything in this plan is scheduled.</p>}
                  </div>
                </section>
              </div>
            )}
      </Modal>
    </>
  );
}
