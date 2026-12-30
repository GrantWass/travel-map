/** Whether something has a real spot on the map. */
export function hasCoordinates<T extends { latitude?: number | null; longitude?: number | null }>(
  value: T,
): value is T & { latitude: number; longitude: number } {
  const { latitude, longitude } = value;
  return typeof latitude === "number" && typeof longitude === "number"
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

/** Keep storage/API coordinates canonical; map coordinates may cross ±180°. */
export function wrapLongitude(longitude: number): number {
  return ((longitude + 180) % 360 + 360) % 360 - 180;
}

export function nearbyLongitude(longitude: number, reference: number): number {
  return longitude + 360 * Math.round((reference - longitude) / 360);
}

/** Remove the largest empty longitude gap to fit the smallest connected arc. */
export function unwrapPoints(points: [number, number][], reference = 0): [number, number][] {
  if (!points.length) return [];
  const sorted = points.map(([, lng]) => wrapLongitude(lng)).sort((a, b) => a - b);
  let gap = -1;
  let start = sorted[0];
  for (let i = 0; i < sorted.length; i++) {
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + 360;
    if (next - sorted[i] > gap) {
      gap = next - sorted[i];
      start = wrapLongitude(next);
    }
  }
  const center = start + (360 - gap) / 2;
  const shift = nearbyLongitude(center, reference) - center;
  return points.map(([lat, lng]) => {
    const normalized = wrapLongitude(lng);
    return [lat, normalized + (normalized < start ? 360 : 0) + shift];
  });
}

export function viewportBounds(south: number, north: number, west: number, east: number) {
  const wholeWorld = east - west >= 360;
  return {
    minLat: Math.max(-90, south),
    maxLat: Math.min(90, north),
    minLng: wholeWorld ? -180 : wrapLongitude(west),
    maxLng: wholeWorld ? 180 : wrapLongitude(east),
  };
}
