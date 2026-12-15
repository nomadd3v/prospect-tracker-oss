// Builders for external navigation links (Waze / Google Maps) from a list of stop addresses.
import { localTodayStr } from "./date";
import type { CanvassStop } from "../types/prospect";
import type { EndpointChoice } from "../hooks/useAppConfig";

// ---------------------------------------------------------------------------
// Pure URL/date helpers for the Route tab. Verbatim extraction from
// RouteTab.tsx (zero React dependency).
// ---------------------------------------------------------------------------

/** Today's date (YYYY-MM-DD, local). */
export function todayStr(): string {
  return localTodayStr();
}

/** One-line mailing address of a stop. */
export function fullAddress(s: CanvassStop): string {
  return `${s.address}, ${s.city}, ${s.state} ${s.zip}`.replace(/,\s*,/g, ",").trim();
}

/** Google Maps search link for an address. */
export function googleMapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

/** Google Maps multi-stop directions link. */
export function googleMapsDirectionsUrl(addresses: string[]): string {
  const encoded = addresses.map((a) => encodeURIComponent(a));
  return `https://www.google.com/maps/dir/${encoded.join("/")}`;
}

/** Waze navigation link for an address. */
export function wazeUrl(address: string): string {
  return `https://waze.com/ul?q=${encodeURIComponent(address)}&navigate=yes`;
}

/** Split an array into chunks of at most `size`. */
export function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

/** Promise that resolves after `ms` milliseconds. */
export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Route start for the DESK surface: the saved app_config choice unless it is
 * GPS (a desk has no meaningful GPS for a future day), else Home, else Work,
 * else open-ended. Field keeps using app_config as-is.
 */
export function deskStartChoice(cfg: { rxlStartChoice: EndpointChoice; rxlHomeAddr: string; rxlWorkAddr: string }): EndpointChoice {
  if (cfg.rxlStartChoice !== "gps") return cfg.rxlStartChoice;
  if (cfg.rxlHomeAddr) return "home";
  if (cfg.rxlWorkAddr) return "work";
  return "none";
}
