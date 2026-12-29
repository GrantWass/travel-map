/**
 * Pure itinerary helpers: put dated travel on its days, lay overlapping blocks
 * side by side, and spot overlapping plans.
 */

import { listDays } from "./calendar-days";

export interface ItineraryDraftLike {
  key: string;
  dayDate: string | null;
  sourceType: string | null;
  sourceId: number | null;
  title: string | null;
  scheduleType: "time" | "night";
  startTime: string | null;
  endTime: string | null;
  endDayDate: string | null;
}

export interface DatedTravelSource {
  sourceType: string;
  sourceId: number;
  title: string;
  defaultDate?: string;
  defaultTime?: string;
  returnDate?: string;
  defaultDurationMinutes?: number;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function toMinutes(clock: string | null, fallback: number) {
  if (!clock) return fallback;
  const [h, m] = clock.split(":").map(Number);
  return h * 60 + m;
}

function dayNumber(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function fromAbsolute(total: number) {
  const index = Math.floor(total / 1440);
  const minute = total - index * 1440;
  const date = new Date(index * 86_400_000);
  const day = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  return { day, time: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}` };
}

function absoluteStart(item: ItineraryDraftLike) {
  return item.dayDate ? dayNumber(item.dayDate) * 1440 + toMinutes(item.startTime, 9 * 60) : 0;
}

export function absoluteEnd(item: ItineraryDraftLike) {
  const start = absoluteStart(item);
  if (!item.dayDate || !item.endTime) return start + 60;
  const end = dayNumber(item.endDayDate ?? item.dayDate) * 1440 + toMinutes(item.endTime, 0);
  return end > start ? end : start + 60;
}

/** The legs a dated journey should occupy: outbound, plus return when there is one. */
export function travelLegs(source: DatedTravelSource): { day: string; time?: string }[] {
  const legs: { day: string; time?: string }[] = [];
  if (source.defaultDate && ISO.test(source.defaultDate)) legs.push({ day: source.defaultDate, time: source.defaultTime });
  if (source.returnDate && ISO.test(source.returnDate)) legs.push({ day: source.returnDate });
  return legs;
}

/**
 * Makes the itinerary agree with the travel's own dates: each dated leg gets a
 * block on its day (created if missing, moved if the booking changed). Times the
 * user chose are kept unless the booking has its own departure time.
 */
export function placeDatedTravel<T extends ItineraryDraftLike>(
  drafts: T[],
  sources: DatedTravelSource[],
  makeDraft: (fields: Omit<ItineraryDraftLike, "key">) => T,
): { drafts: T[]; placed: string[] } {
  let next = [...drafts];
  const placed: string[] = [];
  for (const source of sources) {
    const legs = travelLegs(source);
    if (legs.length === 0) continue;
    const existing = next
      .filter((d) => d.sourceType === source.sourceType && d.sourceId === source.sourceId)
      .sort((a, b) => absoluteStart(a) - absoluteStart(b));
    legs.forEach((leg, index) => {
      const duration = source.defaultDurationMinutes ?? 60;
      const current = existing[index];
      if (!current) {
        const startTime = leg.time ?? (index === 0 ? "09:00" : "12:00");
        const end = fromAbsolute(dayNumber(leg.day) * 1440 + toMinutes(startTime, 540) + duration);
        next.push(makeDraft({
          dayDate: leg.day, sourceType: source.sourceType, sourceId: source.sourceId, title: source.title,
          scheduleType: "time", startTime, endTime: end.time, endDayDate: end.day,
        }));
        placed.push(source.title);
        return;
      }
      const startTime = leg.time ?? current.startTime ?? "09:00";
      if (current.dayDate === leg.day && current.startTime === startTime) return;
      const keptDuration = current.dayDate ? absoluteEnd(current) - absoluteStart(current) : duration;
      const end = fromAbsolute(dayNumber(leg.day) * 1440 + toMinutes(startTime, 540) + keptDuration);
      next = next.map((d) => d.key === current.key
        ? { ...d, dayDate: leg.day, startTime, endTime: end.time, endDayDate: end.day }
        : d);
      placed.push(source.title);
    });
  }
  return { drafts: next, placed };
}

export interface LaneSegment {
  key: string;
  startMinute: number;
  endMinute: number;
}

/**
 * Classic calendar packing: overlapping blocks share the column side by side.
 * Returns lane index and lane count per segment key.
 */
export function layoutLanes(segments: LaneSegment[]): Map<string, { lane: number; lanes: number }> {
  const sorted = [...segments].sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute);
  const result = new Map<string, { lane: number; lanes: number }>();
  let cluster: { key: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const lanes = Math.max(1, laneEnds.length);
    cluster.forEach(({ key, lane }) => result.set(key, { lane, lanes }));
    cluster = [];
    laneEnds = [];
  };
  for (const segment of sorted) {
    if (segment.startMinute >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= segment.startMinute);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(segment.endMinute);
    } else {
      laneEnds[lane] = segment.endMinute;
    }
    cluster.push({ key: segment.key, lane });
    clusterEnd = Math.max(clusterEnd, segment.endMinute);
  }
  flush();
  return result;
}

export interface TimedSegment<T extends ItineraryDraftLike> {
  item: T;
  startMinute: number;
  endMinute: number;
  isStart: boolean;
  isEnd: boolean;
  lane: number;
  lanes: number;
}

/** Each day's timed blocks, split at midnight and packed into lanes. */
export function segmentsByDay<T extends ItineraryDraftLike>(items: T[]): Map<string, TimedSegment<T>[]> {
  const days = new Map<string, TimedSegment<T>[]>();
  items.forEach((item) => {
    if (!item.dayDate || item.scheduleType !== "time") return;
    const endDay = item.endDayDate ?? item.dayDate;
    for (let index = dayNumber(item.dayDate); index <= dayNumber(endDay); index += 1) {
      const { day } = fromAbsolute(index * 1440);
      const isStart = day === item.dayDate;
      const isEnd = day === endDay;
      const startMinute = isStart ? toMinutes(item.startTime, 9 * 60) : 0;
      const endMinute = isEnd ? toMinutes(item.endTime, startMinute + 60) : 1440;
      if (endMinute <= 0) continue; // ended at midnight
      days.set(day, [...(days.get(day) ?? []), { item, startMinute, endMinute, isStart, isEnd, lane: 0, lanes: 1 }]);
    }
  });
  days.forEach((segments) => {
    segments.sort((left, right) => left.startMinute - right.startMinute);
    const lanes = layoutLanes(segments.map(({ item, startMinute, endMinute }) => ({ key: item.key, startMinute, endMinute })));
    segments.forEach((segment) => Object.assign(segment, lanes.get(segment.item.key)));
  });
  return days;
}

/** The night's stay (or stays) for each day. */
export function staysByDay<T extends ItineraryDraftLike>(items: T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  items.forEach((item) => {
    if (item.dayDate && item.scheduleType === "night") days.set(item.dayDate, [...(days.get(item.dayDate) ?? []), item]);
  });
  return days;
}

/** The trip's own days, stretched to cover anything scheduled outside them. */
export function itineraryDays(items: ItineraryDraftLike[], start: string | null, end: string | null): string[] {
  const dates = [start, end, ...items.flatMap((item) => item.dayDate ? [item.dayDate, item.endDayDate] : [])]
    .filter((day): day is string => Boolean(day)).sort();
  return listDays(dates[0], dates[dates.length - 1]);
}

export interface Conflict {
  a: string;
  b: string;
  day: string;
}

/**
 * Timed items that overlap. Two pieces of travel at once usually means people
 * coming from different places, so those never clash.
 */
export function findConflicts(drafts: ItineraryDraftLike[]): Conflict[] {
  const timed = drafts
    .filter((d) => d.dayDate && d.scheduleType === "time")
    .sort((a, b) => absoluteStart(a) - absoluteStart(b));
  const conflicts: Conflict[] = [];
  for (let i = 0; i < timed.length; i += 1) {
    for (let j = i + 1; j < timed.length; j += 1) {
      const first = timed[i];
      const second = timed[j];
      if (absoluteStart(second) >= absoluteEnd(first)) break;
      if (first.sourceType && first.sourceType === second.sourceType && first.sourceId === second.sourceId) continue;
      if (first.sourceType === "journey" && second.sourceType === "journey") continue;
      conflicts.push({ a: first.key, b: second.key, day: second.dayDate! });
    }
  }
  return conflicts;
}

/** Hours before this one fold away when nothing starts or stops in them. */
export const OVERNIGHT_END_HOUR = 6;

export interface HourRun {
  from: number;
  to: number;
}

/**
 * The stretches of midnight–6 AM nobody needs to see. Something merely passing
 * through (an overnight train) doesn't count; its start and stop do.
 */
export function quietOvernightHours(items: Pick<ItineraryDraftLike, "dayDate" | "scheduleType" | "startTime" | "endTime">[]): HourRun[] {
  const used = new Set<number>();
  for (const item of items) {
    if (!item.dayDate || item.scheduleType !== "time") continue;
    if (item.startTime) used.add(Math.floor(toMinutes(item.startTime, 0) / 60));
    // Ending at 3:00 uses the hour up to it, not the one after; midnight uses neither.
    if (item.endTime) used.add(Math.floor((toMinutes(item.endTime, 0) - 1) / 60));
  }
  const runs: HourRun[] = [];
  for (let hour = 0; hour < OVERNIGHT_END_HOUR; hour += 1) {
    if (used.has(hour)) continue;
    const last = runs[runs.length - 1];
    if (last?.to === hour) last.to = hour + 1;
    else runs.push({ from: hour, to: hour + 1 });
  }
  // Folding a single hour would save nothing.
  return runs.filter((run) => run.to - run.from > 1);
}

/** Maps minutes of the day to pixels and back, with folded runs squeezed into a thin band. */
export function hourScale(folded: HourRun[], hourHeight: number, foldHeight: number) {
  const tops = [0];
  for (let hour = 0; hour < 24; hour += 1) {
    const run = folded.find(({ from, to }) => hour >= from && hour < to);
    tops.push(run ? tops[run.from] + (foldHeight * (hour + 1 - run.from)) / (run.to - run.from) : tops[hour] + hourHeight);
  }
  return {
    height: tops[24],
    toY(minute: number) {
      const clamped = Math.max(0, Math.min(1440, minute));
      const hour = Math.min(23, Math.floor(clamped / 60));
      return tops[hour] + ((clamped - hour * 60) / 60) * (tops[hour + 1] - tops[hour]);
    },
    toMinute(y: number) {
      const clamped = Math.max(0, Math.min(tops[24], y));
      let hour = 23;
      while (hour > 0 && tops[hour] > clamped) hour -= 1;
      return hour * 60 + ((clamped - tops[hour]) / (tops[hour + 1] - tops[hour])) * 60;
    },
  };
}

/** Moves an item's start and keeps its length, so the end can never fall before it. */
export function withStart<T extends ItineraryDraftLike>(item: T, fields: { dayDate?: string | null; startTime?: string | null }): T {
  const next = { ...item, ...fields };
  if (item.scheduleType !== "time" || !next.dayDate) return { ...next, endDayDate: next.dayDate };
  if (!item.dayDate || !item.startTime || !item.endTime || !next.startTime) return withValidEnd(next);
  const end = fromAbsolute(absoluteStart(next) + absoluteEnd(item) - absoluteStart(item));
  return { ...next, endDayDate: end.day, endTime: end.time };
}

/**
 * Sets an item's end. A time on its own means the next time the clock shows it:
 * a 20:00 bus that ends at 06:00 arrives the following day.
 */
export function withEnd<T extends ItineraryDraftLike>(item: T, fields: { endDayDate?: string | null; endTime?: string | null }): T {
  const next = { ...item, ...fields };
  const withinADay = absoluteEnd(item) - absoluteStart(item) <= 1440;
  return withValidEnd(fields.endDayDate === undefined && withinADay ? { ...next, endDayDate: item.dayDate } : next);
}

/** The server refuses a whole itinerary over one item that ends before it starts. */
export function withValidEnd<T extends ItineraryDraftLike>(item: T): T {
  if (item.scheduleType !== "time" || !item.dayDate || !item.startTime || !item.endTime) return item;
  const endDayDate = item.endDayDate ?? item.dayDate;
  const start = absoluteStart(item);
  const end = dayNumber(endDayDate) * 1440 + toMinutes(item.endTime, 0);
  if (end > start) return { ...item, endDayDate };
  const sameDay = toMinutes(item.endTime, 0) > toMinutes(item.startTime, 0);
  return { ...item, endDayDate: fromAbsolute((dayNumber(item.dayDate) + (sameDay ? 0 : 1)) * 1440).day };
}
