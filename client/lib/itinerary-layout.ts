/**
 * Pure itinerary helpers: put dated travel on its days, lay overlapping blocks
 * side by side, and spot real conflicts (the same people double-booked).
 */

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

/** Empty list = everyone. Two groups clash when they share at least one person. */
export function sharePeople(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return true;
  const lower = new Set(a.map((name) => name.toLowerCase()));
  return b.some((name) => lower.has(name.toLowerCase()));
}

export interface Conflict {
  a: string;
  b: string;
  day: string;
  /** Who is double-booked, or null when it affects everyone. */
  people: string[] | null;
}

/**
 * Timed items that overlap for at least one shared person. Two pieces of travel
 * at once usually means different people coming from different places, so those
 * only clash when both name the same traveller.
 */
export function findConflicts<T extends ItineraryDraftLike>(drafts: T[], travelersOf: (item: T) => string[]): Conflict[] {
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
      const peopleA = travelersOf(first);
      const peopleB = travelersOf(second);
      const bothTravel = first.sourceType === "journey" && second.sourceType === "journey";
      if (bothTravel && (peopleA.length === 0 || peopleB.length === 0)) continue;
      if (!sharePeople(peopleA, peopleB)) continue;
      const shared = peopleA.length === 0 ? peopleB : peopleB.length === 0 ? peopleA : peopleA.filter((n) => peopleB.some((m) => m.toLowerCase() === n.toLowerCase()));
      conflicts.push({ a: first.key, b: second.key, day: second.dayDate!, people: shared.length ? shared : null });
    }
  }
  return conflicts;
}
