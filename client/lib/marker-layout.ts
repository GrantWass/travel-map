/**
 * Stops at the same address would otherwise stack into one unreadable pin, so
 * markers that share a spot are laid out side by side in screen pixels.
 */

/** Close enough that the pins would cover each other even when zoomed in. */
const SAME_PLACE_METERS = 30;
const MARKERS_PER_ROW = 4;
const GAP = 6;

export interface MarkerSpot {
  latitude: number;
  longitude: number;
  /** Rendered width and height in pixels. */
  size: number;
}

export type MarkerOffset = [x: number, y: number];

type Place = Pick<MarkerSpot, "latitude" | "longitude">;

export function isSamePlace(a: Place, b: Place): boolean {
  // Cheap check first: this runs for every pair of trips on the map.
  if (Math.abs(b.latitude - a.latitude) > 0.001) return false;
  const lngDelta = ((((b.longitude - a.longitude + 180) % 360) + 360) % 360) - 180;
  const x = lngDelta * Math.cos((a.latitude * Math.PI) / 180);
  return Math.hypot(x, b.latitude - a.latitude) * 111_320 <= SAME_PLACE_METERS;
}

/**
 * Pixel offset for each marker, in input order. Lone markers stay put. Markers
 * sharing the anchor's spot (the trip's own pin) line up to the right of it.
 */
export function spreadMarkers(markers: MarkerSpot[], anchor?: MarkerSpot): MarkerOffset[] {
  const offsets: MarkerOffset[] = markers.map(() => [0, 0]);
  const groups: { spot: MarkerSpot; members: number[] }[] = anchor ? [{ spot: anchor, members: [] }] : [];
  markers.forEach((marker, index) => {
    const group = groups.find(({ spot }) => isSamePlace(spot, marker));
    if (group) group.members.push(index);
    else groups.push({ spot: marker, members: [index] });
  });

  for (const { spot, members } of groups) {
    const besideAnchor = spot === anchor;
    if (members.length === 0 || (members.length === 1 && !besideAnchor)) continue;
    const rows: number[][] = [];
    for (let i = 0; i < members.length; i += MARKERS_PER_ROW) rows.push(members.slice(i, i + MARKERS_PER_ROW));
    const rowHeight = Math.max(...members.map((index) => markers[index].size)) + GAP;
    rows.forEach((row, rowIndex) => {
      const width = row.reduce((sum, index) => sum + markers[index].size, 0) + GAP * (row.length - 1);
      let left = besideAnchor ? spot.size / 2 + GAP : -width / 2;
      for (const index of row) {
        const { size } = markers[index];
        offsets[index] = [left + size / 2, (rowIndex - (rows.length - 1) / 2) * rowHeight];
        left += size + GAP;
      }
    });
  }
  return offsets;
}
