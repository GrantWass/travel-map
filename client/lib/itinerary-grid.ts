/** Sizes shared by the itinerary's hourly calendars, in pixels. */

/** Hour rows grow to fill the screen, within what stays readable. */
export const MIN_HOUR_HEIGHT = 36;
export const MAX_HOUR_HEIGHT = 72;
/** A folded stretch of night: thin, but still tall enough to tap. */
export const FOLD_HEIGHT = 28;
/** The column of hour labels. */
export const GUTTER = 52;

/** How many day columns stay readable in this width. */
export function fittingDayCount(width: number) {
  return Math.max(1, Math.floor(width / (width < 700 ? 104 : 120)));
}
