/**
 * Geocoding via Nominatim (OpenStreetMap) — free, no API key.
 * Caches results in module-level Map to avoid repeated lookups.
 */

interface GeoResult {
  lat: number;
  lng: number;
}

const cache = new Map<string, GeoResult | null>();

/**
 * Geocode an address string to lat/lng. Returns null on failure.
 * Uses Nominatim with a 1-second rate-limit delay between unique calls.
 */
export async function geocode(address: string): Promise<GeoResult | null> {
  const key = address.trim().toLowerCase();
  if (cache.has(key)) return cache.get(key) ?? null;

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": "BuildBridgeProspects/1.0" },
    });
    if (!res.ok) {
      cache.set(key, null);
      return null;
    }
    const data = await res.json();
    if (!data.length) {
      cache.set(key, null);
      return null;
    }
    const result: GeoResult = {
      lat: parseFloat(data[0].lat),
      lng: parseFloat(data[0].lon),
    };
    cache.set(key, result);
    return result;
  } catch {
    cache.set(key, null);
    return null;
  }
}

interface ReverseGeoResult {
  city: string;
  state: string;
  zip: string;
}

const reverseCache = new Map<string, ReverseGeoResult | null>();

/**
 * Reverse-geocode a GPS fix to city/state/zip via Nominatim. Returns null on
 * failure (never throws) -- callers treat this as a best-effort fill, not a
 * blocking dependency.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeoResult | null> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (reverseCache.has(key)) return reverseCache.get(key) ?? null;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=16&addressdetails=1`;
    const res = await fetch(url, { headers: { "User-Agent": "BuildBridgeProspects/1.0" } });
    if (!res.ok) {
      reverseCache.set(key, null);
      return null;
    }
    const data = await res.json();
    const a = data?.address ?? {};
    const city = a.city || a.town || a.village || a.hamlet || a.municipality || a.county || "";
    const result: ReverseGeoResult = { city, state: a.state_code || a.state || "", zip: a.postcode || "" };
    reverseCache.set(key, result);
    return result;
  } catch {
    reverseCache.set(key, null);
    return null;
  }
}

/** Alias for route optimization usage */
export const geocodeAddress = geocode;

/** Batch geocode with 1s delay between calls to respect Nominatim rate limits. */
export async function geocodeBatch(
  addresses: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, GeoResult | null>> {
  const results = new Map<string, GeoResult | null>();
  for (let i = 0; i < addresses.length; i++) {
    const addr = addresses[i];
    const result = await geocode(addr);
    results.set(addr, result);
    onProgress?.(i + 1, addresses.length);
    if (i < addresses.length - 1) {
      await new Promise((r) => setTimeout(r, 1100));
    }
  }
  return results;
}
