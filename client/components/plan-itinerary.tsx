"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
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
import { useDialogAccessibility } from "@/hooks/use-dialog-accessibility";
import { cn } from "@/lib/utils";
import type { JourneyMode } from "@/lib/api-client";
import { JOURNEY_ICONS } from "@/components/journey-form";
import { TRAVEL_COLOR, journeyModeMeta } from "@/lib/journeys";
import TripDayWindow from "@/components/trip-day-window";
import { MAX_TRIP_DAYS, addDays, daysInclusive, formatShortDay, isoDay, listDays, parseIsoDay } from "@/lib/calendar-days";
import { findConflicts, hourScale, layoutLanes, placeDatedTravel, quietOvernightHours, travelLegs, withEnd, withStart, withValidEnd } from "@/lib/itinerary-layout";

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
  /** Who is on it; empty/undefined means everyone. */
  travelers?: string[];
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

interface TimedSegment {
  item: Draft;
  startMinute: number;
  endMinute: number;
  isStart: boolean;
  isEnd: boolean;
  lane: number;
  lanes: number;
}

interface PlanItineraryProps {
  collectionName: string;
  sharedCollectionId?: number;
  sources: PlanItinerarySource[];
  /** Travel window from the plan, so the itinerary opens on the right days. */
  defaultStartDate?: string | null;
  defaultEndDate?: string | null;
}

/** Hour rows grow to fill the screen, within what stays readable. */
const MIN_HOUR_HEIGHT = 36;
const MAX_HOUR_HEIGHT = 72;
/** A folded stretch of night: thin, but still tall enough to tap. */
const FOLD_HEIGHT = 28;
const GUTTER = 52;

function formatHour(hour: number) {
  if (hour === 0) return "12 AM";
  if (hour === 12) return "12 PM";
  return `${hour % 12} ${hour < 12 ? "AM" : "PM"}`;
}

function formatTime(value: string | null) {
  if (!value) return "";
  const [hour, minute] = value.split(":").map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""}${hour < 12 ? "a" : "p"}`;
}

function timeToMinutes(value: string | null, fallback = 9 * 60) {
  if (!value) return fallback;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function minutesToTime(value: number) {
  const clamped = Math.max(0, Math.min(23 * 60 + 45, value));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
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

function formatDay(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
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

export default function PlanItinerary({ collectionName, sharedCollectionId, sources, defaultStartDate, defaultEndDate }: PlanItineraryProps) {
  const firstDay = defaultStartDate ?? isoDay(new Date());
  const [open, setOpen] = useState(false);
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
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [firstVisibleDay, setFirstVisibleDay] = useState(0);
  /** Small screens only: the add/edit tray folds away so the calendar gets the height. */
  const [trayOpen, setTrayOpen] = useState(false);
  const gridHeaderRef = useRef<HTMLDivElement>(null);
  const newTitleRef = useRef<HTMLInputElement>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [showNight, setShowNight] = useState(false);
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
  const dialogRef = useDialogAccessibility(open, closePanel);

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
  const timedSegmentsByDay = useMemo(() => {
    const days = new Map<string, TimedSegment[]>();
    drafts.forEach((item) => {
      if (!item.dayDate || item.scheduleType !== "time") return;
      const endDay = item.endDayDate ?? item.dayDate;
      for (let index = dayIndex(item.dayDate); index <= dayIndex(endDay); index += 1) {
        const { day } = splitAbsoluteMinutes(index * 1440);
        const isStart = day === item.dayDate;
        const isEnd = day === endDay;
        const startMinute = isStart ? timeToMinutes(item.startTime) : 0;
        const endMinute = isEnd ? timeToMinutes(item.endTime, startMinute + 60) : 1440;
        if (endMinute <= 0) continue; // ended at midnight
        days.set(day, [...(days.get(day) ?? []), { item, startMinute, endMinute, isStart, isEnd, lane: 0, lanes: 1 }]);
      }
    });
    days.forEach((items) => {
      items.sort((left, right) => left.startMinute - right.startMinute);
      const lanes = layoutLanes(items.map((segment) => ({ key: segment.item.key, startMinute: segment.startMinute, endMinute: segment.endMinute })));
      items.forEach((segment) => Object.assign(segment, lanes.get(segment.item.key) ?? { lane: 0, lanes: 1 }));
    });
    return days;
  }, [drafts]);
  const travelersOf = (item: Draft) => sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "")?.travelers ?? [];
  const conflicts = findConflicts(drafts, travelersOf);
  const conflictKeys = new Set(conflicts.flatMap((conflict) => [conflict.a, conflict.b]));
  const draftTitle = (key: string) => {
    const item = drafts.find((draft) => draft.key === key);
    return item ? sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "")?.title ?? item.title ?? "Item" : "Item";
  };
  /** Booked travel: its day (and time, when booked) come from the travel itself. */
  const pinOf = (item: Draft) => {
    const source = item.sourceType === "journey" ? sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "") : undefined;
    if (!source || travelLegs(source).length === 0) return null;
    return { day: true, time: Boolean(source.defaultTime) };
  };
  const staysByDay = useMemo(() => {
    const days = new Map<string, Draft[]>();
    drafts.forEach((item) => {
      if (!item.dayDate || item.scheduleType !== "night") return;
      days.set(item.dayDate, [...(days.get(item.dayDate) ?? []), item]);
    });
    return days;
  }, [drafts]);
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
  const timelineWidth = Math.max(0, viewport.width - GUTTER);
  const fittingDays = Math.max(1, Math.floor(timelineWidth / (timelineWidth < 700 ? 104 : 120)));
  const showsWholeTrip = tripDays.length <= fittingDays;
  const visibleDays = showsWholeTrip ? Math.max(1, tripDays.length) : fittingDays;
  const dayWidth = timelineWidth / visibleDays;
  const currentQuietHours = quietOvernightHours(drafts);
  // Held still while dragging: hours opening up mid-drag would slide the grid out from under the pointer.
  const settledQuietHours = useRef(currentQuietHours);
  if (!draggingKey) settledQuietHours.current = currentQuietHours;
  const quietHours = settledQuietHours.current;
  const foldedHours = showNight ? [] : quietHours;
  const openHours = 24 - foldedHours.reduce((total, run) => total + run.to - run.from, 0);
  const hourHeight = Math.max(MIN_HOUR_HEIGHT, Math.min(MAX_HOUR_HEIGHT, Math.floor((viewport.height - foldedHours.length * FOLD_HEIGHT) / openHours)));
  const scale = hourScale(foldedHours, hourHeight, FOLD_HEIGHT);
  const selectedTimeTop = scale.toY(timeToMinutes(selectedTime));
  // Drags outlive the render that started them, so they read the live scale.
  const gridScale = useRef(scale);
  gridScale.current = scale;
  const pointerMinute = (clientY: number, columnTop: number) => gridScale.current.toMinute(clientY - columnTop);

  const itemsPerDay = useMemo(() => {
    const counts = new Map<string, number>();
    drafts.forEach((item) => { if (item.dayDate) counts.set(item.dayDate, (counts.get(item.dayDate) ?? 0) + 1); });
    return counts;
  }, [drafts]);
  const outsideDays = drafts
    .filter((item) => item.dayDate && tripDays.length > 0 && (item.dayDate < startDate || item.dayDate > endDate))
    .flatMap((item) => [item.dayDate!, item.endDayDate ?? item.dayDate!])
    .sort();
  const outsideCount = drafts.filter((item) => item.dayDate && tripDays.length > 0 && (item.dayDate < startDate || item.dayDate > endDate)).length;

  useEffect(() => {
    if (!scroller) return;
    const measure = () => setViewport({
      width: scroller.clientWidth,
      height: scroller.clientHeight - (gridHeaderRef.current?.offsetHeight ?? 0),
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    if (gridHeaderRef.current) observer.observe(gridHeaderRef.current);
    return () => observer.disconnect();
  }, [scroller]);

  // Open on the selected day, then hold the same first day when the screen resizes.
  const positionedScroller = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!scroller || timelineWidth === 0) return;
    const opening = positionedScroller.current !== scroller;
    positionedScroller.current = scroller;
    const index = opening ? Math.max(0, tripDays.indexOf(selectedDay ?? "")) : firstVisibleDay;
    scroller.scrollTo({ left: index * dayWidth, behavior: "instant" });
    // Only a new scroller or a new column width should reposition the timeline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, dayWidth]);

  // The tray takes height from the calendar on small screens; don't let it cover the chosen time.
  useEffect(() => {
    if (!scroller || !trayOpen || viewport.height <= 0) return;
    if (selectedTimeTop < scroller.scrollTop || selectedTimeTop > scroller.scrollTop + viewport.height - hourHeight) {
      scroller.scrollTo({ top: Math.max(0, selectedTimeTop - viewport.height / 3) });
    }
    // Only a height change can cover it; picking a time never should scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, trayOpen, viewport.height]);

  function trackScroll(element: HTMLDivElement) {
    if (dayWidth <= 0) return;
    const first = Math.round(element.scrollLeft / dayWidth);
    if (first === firstVisibleDay) return;
    setFirstVisibleDay(first);
    // What you add should land on a day you can see.
    const selected = tripDays.indexOf(selectedDay ?? "");
    if (!selectedDraftKey && (selected < first || selected >= first + visibleDays)) setSelectedDay(tripDays[first] ?? null);
  }

  function scrollToDay(day: string) {
    const index = tripDays.indexOf(day);
    if (index < 0 || (index >= firstVisibleDay && index < firstVisibleDay + visibleDays)) return;
    scroller?.scrollTo({ left: index * dayWidth });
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
    scroller?.scrollTo({ left: 0 });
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

      {open && typeof document !== "undefined" && createPortal(
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={`${collectionName} itinerary`}
          className="fixed inset-0 z-[1900] flex min-w-0 flex-col overflow-hidden bg-card pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
        >
          <div ref={dialogRef} className="contents">
            <header className="flex flex-shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/60 px-3 py-2 sm:px-4">
              <button type="button" onClick={closePanel} className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Close itinerary panel"><ArrowLeft className="h-4.5 w-4.5" /></button>
              <div className="min-w-0 flex-1 sm:max-w-xs sm:flex-initial">
                <h2 className="truncate text-sm font-semibold text-foreground">{collectionName}</h2>
                <p className="truncate text-xs text-muted-foreground">{tripLength > 0 && `${tripLength} ${tripLength === 1 ? "day" : "days"} · `}{`${scheduledCount} scheduled`}</p>
              </div>
              <div className="order-last flex w-full items-center gap-2 sm:order-none sm:w-auto">
                <input type="date" aria-label="Itinerary start date" value={startDate} onChange={(event) => updateTripDates(event.target.value, endDate)} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground sm:flex-none" />
                <span className="text-muted-foreground">–</span>
                <input type="date" aria-label="Itinerary end date" value={endDate} min={startDate} onChange={(event) => updateTripDates(startDate, event.target.value)} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground sm:flex-none" />
              </div>
              <div className="ml-auto flex flex-shrink-0 items-center gap-1">
                <p role="status" className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
                  {savedState === null ? null : saving ? <><Loader2 className="h-3 w-3 animate-spin" />Saving…</> : error || dateError ? "Not saved" : isDirty ? "Saving…" : <><Check className="h-3 w-3" />Saved</>}
                </p>
              </div>
            </header>

            {(error || dateError) && <div role="alert" className="flex flex-shrink-0 items-center gap-3 bg-destructive/10 px-4 py-2 text-xs text-destructive">
              <span className="min-w-0 flex-1">{error || dateError}</span>
              {error && (savedState === null || hasConflict
                ? <button type="button" onClick={loadLatest} className="flex-shrink-0 font-semibold underline underline-offset-2">{hasConflict ? "Load latest" : "Try again"}</button>
                : <button type="button" disabled={saving} onClick={() => void saveLatest()} className="flex-shrink-0 font-semibold underline underline-offset-2">Retry</button>)}
            </div>}
            {outsideCount > 0 && !loading && <p className="flex flex-shrink-0 items-center gap-2 border-b border-border/60 px-4 py-1.5 text-xs text-muted-foreground">{outsideCount} {outsideCount === 1 ? "item falls" : "items fall"} outside these dates.<button type="button" onClick={() => updateTripDates(outsideDays[0] < startDate ? outsideDays[0] : startDate, outsideDays[outsideDays.length - 1] > endDate ? outsideDays[outsideDays.length - 1] : endDate)} className="font-semibold text-primary hover:underline">Extend dates</button></p>}

            {loading ? (
              <div className="flex min-h-0 flex-1 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  {!showsWholeTrip && timelineWidth > 0 && (
                    <TripDayWindow days={tripDays} busyDays={itemsPerDay} start={firstVisibleDay} span={visibleDays} onSlide={(day, glide) => scroller?.scrollTo({ left: day * dayWidth, behavior: glide ? "auto" : "instant" })} />
                  )}

                  <div
                    ref={setScroller}
                    data-testid="itinerary-timeline"
                    onScroll={(event) => trackScroll(event.currentTarget)}
                    className="min-h-0 flex-1 snap-x snap-proximity overflow-auto overscroll-contain scroll-smooth bg-background/40"
                    style={{ scrollPaddingLeft: GUTTER }}
                  >
                    <div className="grid w-max min-w-full" style={{ gridTemplateColumns: `${GUTTER}px repeat(${Math.max(1, tripDays.length)}, ${showsWholeTrip ? "minmax(0, 1fr)" : `${dayWidth}px`})`, ...(showsWholeTrip ? { width: "100%" } : {}) }}>
                      <div ref={gridHeaderRef} className="sticky top-0 z-40 col-span-full grid grid-cols-subgrid border-b border-border bg-card">
                        <span className="sticky left-0 z-10 bg-card" />
                        {tripDays.map((iso, index) => {
                          const date = parseIsoDay(iso);
                          const isToday = iso === isoDay(new Date());
                          return (
                            <button key={iso} type="button" onClick={() => { setSelectedDay(iso); setSelectedDraftKey(null); }} aria-pressed={selectedDay === iso} aria-label={formatDay(iso)} className={cn("flex min-w-0 snap-start items-center justify-center gap-1.5 border-l border-border/60 py-1.5 text-muted-foreground hover:bg-secondary/60", selectedDay === iso && "bg-primary/5 text-primary")}>
                              <span className="text-[11px] font-semibold uppercase tracking-wide">{date.toLocaleDateString("en-US", { weekday: "short" })}</span>
                              <span className={cn("flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-sm font-semibold", isToday ? "bg-primary text-primary-foreground" : selectedDay !== iso && "text-foreground")}>{index === firstVisibleDay || date.getDate() === 1 ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : date.getDate()}</span>
                            </button>
                          );
                        })}
                        <span className="sticky left-0 z-10 flex items-center justify-end border-t border-border/60 bg-card pr-2 text-[10px] font-medium text-muted-foreground">Stay</span>
                        {tripDays.map((iso) => (
                          <div key={`night-${iso}`} className="relative min-h-8 min-w-0 space-y-0.5 border-l border-t border-border/60 bg-emerald-500/[0.04] p-1">
                            <button type="button" onClick={() => { setSelectedDay(iso); setSelectedDraftKey(null); setTrayOpen(true); }} className="absolute inset-0" aria-label={`Select night of ${formatDay(iso)}`} />
                            {(staysByDay.get(iso) ?? []).map((item) => {
                              const title = sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "")?.title ?? item.title ?? "Stay";
                              return <button key={item.key} type="button" onClick={() => selectDraft(item, iso)} className={cn("relative block w-full truncate rounded-md bg-emerald-600 px-1.5 py-1 text-left text-[11px] font-medium text-white shadow-sm", selectedDraftKey === item.key && "ring-2 ring-foreground/40")} title={title}>{title}</button>;
                            })}
                          </div>
                        ))}
                      </div>

                      <div className="sticky left-0 z-30 col-start-1 row-start-2 bg-card" style={{ height: scale.height }}>
                        {Array.from({ length: 24 }, (_, hour) => hour).map((hour) => {
                          const run = quietHours.find(({ from }) => from === hour);
                          const label = run ? `${formatTime(minutesToTime(run.from * 60))}–${formatTime(minutesToTime(run.to * 60))}` : "";
                          if (run) return (
                            <button key={hour} type="button" aria-expanded={showNight} aria-label={`${showNight ? "Fold away" : "Show"} quiet hours ${label}`} title={showNight ? "Fold away quiet hours" : "Show quiet hours"} onClick={() => setShowNight(!showNight)} className="absolute inset-x-0 flex items-center justify-end gap-0.5 whitespace-nowrap pr-1.5 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground" style={{ top: scale.toY(hour * 60), height: FOLD_HEIGHT }}>
                              <ChevronDown className={cn("h-3 w-3 flex-shrink-0 transition-transform", !showNight && "-rotate-90")} />{showNight ? formatHour(hour) : label}
                            </button>
                          );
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
                      {tripDays.map((iso, dayNumber) => {
                        const segments = timedSegmentsByDay.get(iso) ?? [];
                        const now = new Date();
                        const isToday = iso === isoDay(now);
                        const nowMinutes = now.getHours() * 60 + now.getMinutes();
                        return (
                          <div
                            key={`timeline-${iso}`}
                            data-itinerary-day={iso}
                            className={cn("relative min-w-0 border-l border-border/60", selectedDay === iso && "bg-primary/[0.03]")}
                            style={{ height: scale.height, gridRow: 2, gridColumn: dayNumber + 2 }}
                            onClick={(event) => {
                              const rawMinute = pointerMinute(event.clientY, event.currentTarget.getBoundingClientRect().top);
                              if (foldedHours.some(({ from, to }) => rawMinute >= from * 60 && rawMinute < to * 60)) {
                                setShowNight(true);
                                return;
                              }
                              setSelectedDay(iso);
                              setSelectedTime(minutesToTime(Math.round(rawMinute / 15) * 15));
                              setSelectedDraftKey(null);
                              setTrayOpen(true);
                              // With the side panel in view, a click is ready to type into.
                              if (window.matchMedia("(min-width: 1024px)").matches) newTitleRef.current?.focus({ preventScroll: true });
                            }}
                          >
                            {selectedDay === iso && !selectedDraft && <span className="pointer-events-none absolute inset-x-1 z-10 border-t-2 border-primary/60" style={{ top: selectedTimeTop }}><span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-primary" /></span>}
                            {isToday && <span className="pointer-events-none absolute inset-x-0 z-20 border-t border-red-500" style={{ top: scale.toY(nowMinutes) }}><span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-red-500" /></span>}
                      {segments.map((segment) => {
                        const item = segment.item;
                        const source = sourceMap.get(sourceKey(item.sourceType, item.sourceId) ?? "");
                        const top = scale.toY(segment.startMinute);
                        const height = Math.max(22, scale.toY(segment.endMinute) - top);
                        const mode = item.sourceType === "journey" ? sourceMap.get(`journey-${item.sourceId}`)?.journeyMode : undefined;
                        const ModeIcon = mode ? JOURNEY_ICONS[mode] : null;
                        const timeLabel = segment.isStart && segment.isEnd ? `${formatTime(item.startTime)}–${formatTime(item.endTime)}` : segment.isStart ? `${formatTime(item.startTime)} →` : segment.isEnd ? `→ ${formatTime(item.endTime)}` : "Continues";
                        return <button key={`${item.key}-${iso}`} type="button" onPointerDown={(event) => moveTime(item, event)} onClick={(event) => { event.stopPropagation(); if (dragMoved.current) { dragMoved.current = false; return; } setSelectedTime(segment.isStart ? item.startTime ?? "09:00" : minutesToTime(segment.startMinute)); selectDraft(item, iso); }} className={cn("absolute z-10 flex touch-none flex-col items-stretch justify-start overflow-visible rounded-md border-l-[3px] px-1.5 py-1 text-left shadow-sm transition hover:brightness-95 active:cursor-grabbing", mode ? "text-white" : "border-primary bg-primary/90 text-primary-foreground", pinOf(item)?.time ? "cursor-pointer" : "cursor-grab active:cursor-grabbing", conflictKeys.has(item.key) && "ring-2 ring-amber-400", selectedDraftKey === item.key && "ring-2 ring-foreground/40 ring-offset-1", draggingKey === item.key && "z-30 scale-[1.02] opacity-80 shadow-lg")} style={{ top, height, left: `calc(${(segment.lane / segment.lanes) * 100}% + 2px)`, width: `calc(${100 / segment.lanes}% - 4px)`, ...(mode ? { backgroundColor: TRAVEL_COLOR, borderLeftColor: "rgba(0,0,0,0.25)" } : {}) }} title={`${pinOf(item)?.time ? "Booked time — edit the travel to change it" : pinOf(item) ? "Booked day — drag to change the time" : "Drag to reschedule"} · ${formatDay(item.dayDate!)} ${formatTime(item.startTime)} to ${formatDay(item.endDayDate ?? item.dayDate!)} ${formatTime(item.endTime)} · ${source?.title ?? item.title ?? "Item"}`}>
                          {segment.isStart && <span role="slider" tabIndex={0} aria-label={`Adjust start for ${source?.title ?? item.title ?? "activity"}`} aria-valuemin={0} aria-valuemax={1439} aria-valuenow={timeToMinutes(item.startTime)} aria-valuetext={`${formatDay(item.dayDate!)} ${formatTime(item.startTime)}`} onPointerDown={(event) => resizeTime(item, "start", event)} onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); nudgeTime(item, "start", event.key === "ArrowUp" ? -1 : 1); } }} className="absolute inset-x-1 -top-1.5 flex h-3 cursor-ns-resize touch-none items-center justify-center rounded-full bg-black/15 opacity-0 transition-opacity hover:opacity-100 focus:opacity-100"><MoveVertical className="h-2.5 w-2.5" /></span>}
                          <span className="flex items-center gap-0.5 text-xs font-semibold leading-tight">{mode && ModeIcon && <ModeIcon className="mr-0.5 h-3.5 w-3.5 flex-shrink-0" aria-label={journeyModeMeta(mode).label} />}{pinOf(item) && <Pin className="h-2.5 w-2.5 flex-shrink-0" aria-label="Booked" />}{conflictKeys.has(item.key) && <AlertTriangle className="h-2.5 w-2.5 flex-shrink-0 text-amber-200" aria-label="Overlaps" />}<span className={height >= 56 ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate"}>{source?.title ?? item.title}</span></span><span className={cn("block truncate text-[11px] opacity-90", height < 36 && "hidden")}>{timeLabel}{source?.travelers?.length ? ` · ${source.travelers.join(", ")}` : ""}</span>
                          {segment.isEnd && <span role="slider" tabIndex={0} aria-label={`Adjust end for ${source?.title ?? item.title ?? "activity"}`} aria-valuemin={0} aria-valuemax={1439} aria-valuenow={timeToMinutes(item.endTime, timeToMinutes(item.startTime) + 60)} aria-valuetext={`${formatDay(item.endDayDate ?? item.dayDate!)} ${formatTime(item.endTime)}`} onPointerDown={(event) => resizeTime(item, "end", event)} onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); nudgeTime(item, "end", event.key === "ArrowUp" ? -1 : 1); } }} className="absolute inset-x-1 -bottom-1.5 flex h-3 cursor-ns-resize touch-none items-center justify-center rounded-full bg-black/15 opacity-0 transition-opacity hover:opacity-100 focus:opacity-100"><MoveVertical className="h-2.5 w-2.5" /></span>}
                        </button>;
                      })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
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
                          <span className="min-w-0 [overflow-wrap:anywhere]">{formatShortDay(conflict.day)}: <strong>{draftTitle(conflict.a)}</strong> overlaps <strong>{draftTitle(conflict.b)}</strong>{conflict.people ? ` for ${conflict.people.join(", ")}` : ""}</span>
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
                            <span className={cn("flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg", source.scheduleType === "night" ? "bg-emerald-500/10 text-emerald-600" : source.journeyMode ? "" : "bg-primary/10 text-primary")} style={source.journeyMode ? { backgroundColor: `${TRAVEL_COLOR}1a`, color: TRAVEL_COLOR } : undefined}>{source.scheduleType === "night" ? <BedDouble className="h-3.5 w-3.5" /> : source.journeyMode ? (() => { const Icon = JOURNEY_ICONS[source.journeyMode]; return <Icon className="h-3.5 w-3.5" />; })() : <Plus className="h-3.5 w-3.5" />}</span>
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
          </div>
        </aside>,
        document.body,
      )}
    </>
  );
}
