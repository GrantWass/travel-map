/** Calendar days as YYYY-MM-DD strings, read in local time so they never shift. */

/** Stops a half-typed year from building thousands of day columns. */
export const MAX_TRIP_DAYS = 730;

export function parseIsoDay(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function isoDay(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(value: Date, amount: number) {
  const next = new Date(value);
  next.setDate(next.getDate() + amount);
  return next;
}

export function daysInclusive(start: string, end: string) {
  return Math.round((parseIsoDay(end).getTime() - parseIsoDay(start).getTime()) / 86_400_000) + 1;
}

/** Every day from start to end, both included; empty when the range isn't valid. */
export function listDays(start: string | null | undefined, end: string | null | undefined): string[] {
  if (!start || !end || end < start) return [];
  const first = parseIsoDay(start);
  return Array.from({ length: Math.min(MAX_TRIP_DAYS, daysInclusive(start, end)) }, (_, index) => isoDay(addDays(first, index)));
}

export function formatShortDay(value: string) {
  return parseIsoDay(value).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** "Tuesday, Mar 2" */
export function formatLongDay(value: string) {
  return parseIsoDay(value).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

/** "Mar 2–8", or "Mar 30 – Apr 5" across months. */
export function formatRange(start: string, end: string) {
  const from = parseIsoDay(start);
  const to = parseIsoDay(end);
  const first = from.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (start === end) return first;
  if (from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear()) return `${first}–${to.getDate()}`;
  return `${first} – ${to.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}
