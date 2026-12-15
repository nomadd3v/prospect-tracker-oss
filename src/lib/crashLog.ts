/**
 * Crash log — persisted circular buffer of the most recent N render
 * errors caught by the root ErrorBoundary. Kept separate from the
 * component so the file refresh rule is satisfied.
 */

const CRASH_LOG_KEY = "bb-crash-log";
const MAX_CRASHES = 20;

export interface PersistedCrash {
  ts: string;
  message: string;
  stack: string;
  componentStack: string;
  url: string;
}

/** Read crash entries persisted by the error boundary. */
export function readCrashLog(): PersistedCrash[] {
  try {
    return JSON.parse(localStorage.getItem(CRASH_LOG_KEY) || "[]");
  } catch {
    return [];
  }
}

/** Delete all persisted crash entries. */
export function clearCrashLog(): void {
  localStorage.removeItem(CRASH_LOG_KEY);
}

/** Persist a crash entry, keeping only the most recent few. */
export function persistCrash(entry: PersistedCrash): void {
  try {
    const existing = readCrashLog();
    const next = [entry, ...existing].slice(0, MAX_CRASHES);
    localStorage.setItem(CRASH_LOG_KEY, JSON.stringify(next));
  } catch {
    // Storage quota / serialization failure — the fallback UI still renders,
    // just without persistence. Nothing we can do from inside the boundary.
  }
}

/** Build a JSON diagnostics bundle (current crash, recent crashes, offline queues) to copy into a bug report. */
export function buildDiagnostics(current: PersistedCrash | null): string {
  const log = readCrashLog();
  const payload = {
    current,
    recent: log,
    queue: localStorage.getItem("bb-offline-queue") || "[]",
    deadQueue: localStorage.getItem("bb-offline-queue-dead") || "[]",
    userAgent: navigator.userAgent,
    url: window.location.href,
    capturedAt: new Date().toISOString(),
  };
  return JSON.stringify(payload, null, 2);
}
