// Id generator that works in browsers, workers and older WebViews.
export function generateId(): string {
  // crypto.randomUUID() requires secure context (HTTPS/localhost).
  // Fallback for HTTP over LAN during development.
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    try {
      return crypto.randomUUID();
    } catch {
      // falls through to fallback
    }
  }
  // Fallback: timestamp + random hex
  return (
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 6)
  );
}
