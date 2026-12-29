/**
 * Decides how pins share the map at a given zoom. Everything is measured in
 * screen pixels, because that is where pins collide:
 *  - pins that would cover each other become one group with a count;
 *  - from street level, pins at the same address line up side by side instead;
 *  - a selected pin always shows, and counts the pins it covers.
 */

/** Close enough to count as the same address. */
const SAME_PLACE_METERS = 30;
/** From here the few pixels between side-by-side pins are a few doors, not miles. */
export const SPREAD_ZOOM = 15;
/** From here nothing is grouped: any pins that collide line up instead, so zooming in reaches every one. */
export const UNGROUPED_ZOOM = 17;
const PINS_PER_ROW = 4;
const GAP = 6;
/** Pins may overlap this little before they are grouped. */
const CROWDING = 0.85;

export type MarkerOffset = [x: number, y: number];

export interface LayoutPin {
  latitude: number;
  longitude: number;
  /** Rendered width and height in pixels at full scale. */
  size: number;
  /** Trips group with trips, and stops with stops. */
  kind: "trip" | "stop";
  /** Selected: never disappears into a group. */
  active?: boolean;
}

export type PlacedPin =
  | { type: "pin"; index: number; latitude: number; longitude: number; offset: MarkerOffset; covers: number[] }
  | { type: "group"; members: number[]; latitude: number; longitude: number };

type Place = { latitude: number; longitude: number };

export function isSamePlace(a: Place, b: Place): boolean {
  // Cheap check first: this runs for many pairs.
  if (Math.abs(b.latitude - a.latitude) > 0.001) return false;
  const lngDelta = ((((b.longitude - a.longitude + 180) % 360) + 360) % 360) - 180;
  const x = lngDelta * Math.cos((a.latitude * Math.PI) / 180);
  return Math.hypot(x, b.latitude - a.latitude) * 111_320 <= SAME_PLACE_METERS;
}

/** Pins shrink as the map covers more ground, so they don't blanket whole states. */
export function pinScale(zoom: number): number {
  return Math.min(1, Math.max(0.7, 0.7 + (zoom - 4) * 0.05));
}

/** Web Mercator, in pixels at this zoom. */
function toPixels({ latitude, longitude }: Place, zoom: number): { x: number; y: number } {
  const world = 256 * 2 ** zoom;
  const sin = Math.sin((Math.max(-85, Math.min(85, latitude)) * Math.PI) / 180);
  return { x: (longitude / 360 + 0.5) * world, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world };
}

/** Offsets that center pins of these sizes in rows around one point. */
function rowOffsets(sizes: number[]): { offsets: MarkerOffset[]; width: number; height: number } {
  const offsets: MarkerOffset[] = [];
  const rowCount = Math.ceil(sizes.length / PINS_PER_ROW);
  const rowHeight = Math.max(...sizes) + GAP;
  let widest = 0;
  for (let row = 0; row < rowCount; row += 1) {
    const rowSizes = sizes.slice(row * PINS_PER_ROW, (row + 1) * PINS_PER_ROW);
    const width = rowSizes.reduce((sum, size) => sum + size, 0) + GAP * (rowSizes.length - 1);
    widest = Math.max(widest, width);
    let left = -width / 2;
    for (const size of rowSizes) {
      offsets.push([left + size / 2, (row - (rowCount - 1) / 2) * rowHeight]);
      left += size + GAP;
    }
  }
  return { offsets, width: widest, height: rowHeight * rowCount - GAP };
}

interface Box { x: number; y: number; width: number; height: number }

function crowds(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) < ((a.width + b.width) / 2) * CROWDING
    && Math.abs(a.y - b.y) < ((a.height + b.height) / 2) * CROWDING;
}

/** Longitudes must already be on the same side of the date line. */
export function layoutPins(pins: LayoutPin[], zoom: number): PlacedPin[] {
  const scale = pinScale(zoom);
  // A unit is a pin, or a side-by-side row, that groups as a whole.
  type Unit = Box & { members: number[]; kind: LayoutPin["kind"]; anchored: boolean; at: Place; covers: number[]; grouped: boolean };
  let units: Unit[] = [];

  pins.forEach((pin, index) => {
    const size = pin.size * scale;
    const box = { ...toPixels(pin, zoom), width: size, height: size };
    const neighbor = zoom >= SPREAD_ZOOM
      ? units.find((unit) => (zoom >= UNGROUPED_ZOOM || isSamePlace(unit.at, pin)) && crowds(unit, box))
      : undefined;
    if (neighbor) {
      neighbor.members.push(index);
      const { width, height } = rowOffsets(neighbor.members.map((member) => pins[member].size));
      neighbor.width = width;
      neighbor.height = height;
      neighbor.anchored ||= Boolean(pin.active);
    } else {
      units.push({ ...box, members: [index], kind: pin.kind, anchored: Boolean(pin.active), at: { latitude: pin.latitude, longitude: pin.longitude }, covers: [], grouped: false });
    }
  });

  if (zoom < UNGROUPED_ZOOM) {
    // Selected pins hold their place and take in whatever they would cover.
    const anchors = units.filter((unit) => unit.anchored);
    units = units.filter((unit) => {
      if (unit.anchored) return true;
      const anchor = anchors.find((candidate) => crowds(candidate, unit));
      anchor?.covers.push(...unit.members);
      return !anchor;
    });

    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < units.length; i += 1) {
        for (let j = i + 1; j < units.length; j += 1) {
          const a = units[i];
          const b = units[j];
          if (a.anchored || b.anchored || a.kind !== b.kind || !crowds(a, b)) continue;
          // The group sits in the middle of its members.
          const total = a.members.length + b.members.length;
          const middle = (left: number, right: number) => (left * a.members.length + right * b.members.length) / total;
          const size = Math.max(...[...a.members, ...b.members].map((member) => pins[member].size)) * scale;
          units[i] = {
            ...a,
            x: middle(a.x, b.x),
            y: middle(a.y, b.y),
            at: { latitude: middle(a.at.latitude, b.at.latitude), longitude: middle(a.at.longitude, b.at.longitude) },
            width: size,
            height: size,
            members: [...a.members, ...b.members],
            grouped: true,
          };
          units.splice(j, 1);
          j -= 1;
          merged = true;
        }
      }
    }
  }

  return units.flatMap((unit): PlacedPin[] => {
    if (unit.grouped) return [{ type: "group", members: unit.members, ...unit.at }];
    const { offsets } = rowOffsets(unit.members.map((member) => pins[member].size));
    const holder = unit.members.find((member) => pins[member].active);
    return unit.members.map((index, position) => ({
      type: "pin",
      index,
      latitude: unit.at.latitude,
      longitude: unit.at.longitude,
      offset: offsets[position],
      covers: index === holder ? unit.covers : [],
    }));
  });
}
