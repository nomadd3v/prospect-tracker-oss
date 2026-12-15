/**
 * Geographic distance and clustering utilities.
 */

const EARTH_RADIUS_MI = 3958.8;

/** Haversine distance between two lat/lng points in miles. */
export function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.sqrt(a));
}

/**
 * Find the densest anchor point — the record with the most neighbors
 * within `radius` miles.
 */
export function findDensestAnchor<T extends { lat: number; lng: number }>(
  records: T[],
  radius: number,
): T | null {
  if (records.length === 0) return null;
  let best = records[0];
  let bestCount = 0;
  for (const r of records) {
    const count = records.filter(
      (o) => o !== r && haversine(r.lat, r.lng, o.lat, o.lng) <= radius,
    ).length;
    if (count > bestCount) {
      bestCount = count;
      best = r;
    }
  }
  return best;
}

/**
 * Get records within `radius` miles of a center point, sorted by distance.
 */
export function recordsInRadius<T extends { lat: number; lng: number }>(
  records: T[],
  centerLat: number,
  centerLng: number,
  radius: number,
): T[] {
  return records
    .map((r) => ({ r, d: haversine(r.lat, r.lng, centerLat, centerLng) }))
    .filter(({ d }) => d <= radius)
    .sort((a, b) => a.d - b.d)
    .map(({ r }) => r);
}
