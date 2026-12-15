// Client-side fuzzy matching of an extracted business (name + city) against the
// in-memory canvass stop list. The LLM does extraction only and the
// stop list never leaves the device — matching lives here, deterministic and
// unit-testable, with the manual picker as the sub-threshold fallback.

/** Minimum confidence for an auto-match. Below this, fall back to the picker. */
export const MATCH_CONFIDENCE_THRESHOLD = 0.7;

const STOPWORDS = new Set(["the", "a", "an", "and", "of"]);

/** Lowercase, strip punctuation to spaces, drop stopwords, collapse whitespace. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((tok) => tok.length > 0 && !STOPWORDS.has(tok))
    .join(" ")
    .trim();
}

/** Standard Levenshtein edit distance. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length] ?? 0;
}

/** 0..1 edit-distance ratio (1 = identical). */
function editRatio(a: string, b: string): number {
  if (a.length === 0 && b.length === 0) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

/** 0..1 token-set overlap (Jaccard). */
function tokenJaccard(a: string, b: string): number {
  const ta = new Set(a.split(" ").filter(Boolean));
  const tb = new Set(b.split(" ").filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

/**
 * 0..1 similarity between two business names. Combines edit-distance ratio,
 * token overlap, and a substring-containment signal (one name fully inside the
 * other — e.g. "Sunrise Cantina" vs "Sunrise Cantina Grill").
 */
export function nameSimilarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (na === "" || nb === "") return 0;
  if (na === nb) return 1;

  let score = Math.max(editRatio(na, nb), tokenJaccard(na, nb));

  const [shorter, longer] = na.length <= nb.length ? [na, nb] : [nb, na];
  if (shorter.length >= 3 && longer.includes(shorter)) {
    score = Math.max(score, 0.85);
  }
  return score;
}

export interface StopMatch<T> {
  readonly stop: T;
  readonly confidence: number;
}

/**
 * Best-matching stop for an extracted business, or null if there are no stops
 * or the business name is empty. Confidence blends name similarity with city
 * agreement: a matching city nudges confidence up; a conflicting city strongly
 * penalizes (same name in a different town is usually a different location).
 *
 * The caller compares `confidence` to `MATCH_CONFIDENCE_THRESHOLD` to decide
 * auto-match vs. manual picker.
 */
export function matchStop<T extends { id: string; name: string; city: string }>(
  business: { name: string; city: string },
  stops: readonly T[],
): StopMatch<T> | null {
  if (normalize(business.name) === "" || stops.length === 0) return null;

  const bizCity = normalize(business.city);
  let best: StopMatch<T> | null = null;

  for (const stop of stops) {
    const sim = nameSimilarity(business.name, stop.name);
    if (sim === 0) continue;

    const stopCity = normalize(stop.city);
    let confidence: number;
    if (bizCity !== "" && stopCity !== "") {
      confidence = bizCity === stopCity ? Math.min(1, sim + 0.1) : sim * 0.5;
    } else {
      confidence = sim * 0.95;
    }

    if (best === null || confidence > best.confidence) {
      best = { stop, confidence };
    }
  }

  return best;
}
