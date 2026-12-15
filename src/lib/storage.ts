/**
 * Quota-exhaustion handler.
 *
 * Reps run for weeks without clearing storage. The largest single key in the
 * field is `bb-tracks` (legacy) or other historical caches. When localStorage
 * fills up, `setItem` throws silently today — queued offline writes are lost.
 *
 * Strategy on QuotaExceededError:
 *   1. Log the failed key + estimated bytes.
 *   2. Trim `bb-tracks` to the last 14 days of points (largest known key).
 *   3. Retry the original setItem ONCE.
 *   4. If still failing, fire the registered onQuotaExceeded callback so the
 *      app can show a toast warning.
 */

const LOCATION_TRACKS_KEY = "bb-tracks";
const TRIM_WINDOW_DAYS = 14;

type QuotaHandler = (key: string) => void;

let quotaHandler: QuotaHandler = (key) => {
  console.error(`[storage] Quota exceeded; could not save key "${key}"`);
};

/**
 * Register a callback fired when localStorage is full and trimming did not
 * recover enough room. Default handler logs to console.error.
 */
export function setStorageQuotaHandler(fn: QuotaHandler): void {
  quotaHandler = fn;
}

/**
 * Approximate localStorage bytes in use. UTF-16 → 2 bytes/char.
 */
export function getStorageEstimate(): number {
  try {
    return JSON.stringify(localStorage).length * 2;
  } catch {
    return 0;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "QuotaExceededError") return true;
  // Firefox legacy
  if (err.name === "NS_ERROR_DOM_QUOTA_REACHED") return true;
  // Safari/iOS / older browsers expose code 22
  const code = (err as DOMException).code;
  if (code === 22 || code === 1014) return true;
  return false;
}

/**
 * Trim location_tracks to the last N days. Best-effort — swallows all errors.
 */
function trimLocationTracks(): void {
  try {
    const raw = localStorage.getItem(LOCATION_TRACKS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const cutoff = Date.now() - TRIM_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const trimmed = parsed.filter((p: unknown) => {
      if (!p || typeof p !== "object") return false;
      const ts = (p as { ts?: unknown }).ts;
      if (typeof ts !== "string") return false;
      const t = Date.parse(ts);
      return Number.isFinite(t) && t >= cutoff;
    });
    try {
      localStorage.setItem(LOCATION_TRACKS_KEY, JSON.stringify(trimmed));
    } catch {
      // Trimmed write also failed — give up on cleanup.
    }
  } catch {
    // Parse error — leave key untouched.
  }
}

/** Read and parse a JSON value from local storage, falling back on any error. */
export function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Serialize a value into local storage; failures are swallowed (quota, private mode). */
export function saveToStorage(key: string, data: unknown): void {
  const payload = JSON.stringify(data);
  try {
    localStorage.setItem(key, payload);
    return;
  } catch (err) {
    if (!isQuotaError(err)) {
      console.warn(`[storage] Failed to save key "${key}"`);
      return;
    }
    console.warn(
      `[storage] Quota exceeded saving "${key}" (~${getStorageEstimate()} bytes used); trimming location_tracks and retrying once`,
    );
    trimLocationTracks();
    try {
      localStorage.setItem(key, payload);
      return;
    } catch (retryErr) {
      console.warn(`[storage] Retry after trim failed for "${key}":`, retryErr);
      try {
        quotaHandler(key);
      } catch (handlerErr) {
        console.error("[storage] quotaHandler threw:", handlerErr);
      }
    }
  }
}
