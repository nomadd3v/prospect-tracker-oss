// Validates model-proposed UI actions against a known allowlist and the row ids actually returned.

import type { ProposedAction } from "./types.js";

const KNOWN_ACTION_TYPES: ReadonlySet<string> = new Set(["SET_CANVASS_ROUTE"]);

/**
 * Validates and filters a raw (unknown) array of proposed actions.
 * - Drops actions with unrecognised types.
 * - Drops actions whose recordIds reference IDs not present in validIds.
 * - Drops any action that is structurally malformed.
 * Never throws — returns [] on any bad input.
 */
export function filterValidActions(
  actions: unknown,
  validIds: ReadonlySet<string>,
): ProposedAction[] {
  if (!Array.isArray(actions)) return [];

  const result: ProposedAction[] = [];

  for (const item of actions) {
    if (typeof item !== "object" || item === null) continue;

    const raw = item as Record<string, unknown>;

    if (typeof raw["type"] !== "string") continue;
    if (!KNOWN_ACTION_TYPES.has(raw["type"])) {
      console.warn(`[actionGate] Dropping action with unknown type: ${raw["type"]}`);
      continue;
    }

    if (raw["type"] === "SET_CANVASS_ROUTE") {
      const validated = validateSetCanvassRoute(raw, validIds);
      if (validated !== null) result.push(validated);
    }
  }

  return result;
}

function validateSetCanvassRoute(
  raw: Record<string, unknown>,
  validIds: ReadonlySet<string>,
): ProposedAction | null {
  if (typeof raw["label"] !== "string" || raw["label"].trim() === "") return null;

  const payload = raw["payload"];
  if (typeof payload !== "object" || payload === null) return null;

  const p = payload as Record<string, unknown>;
  if (!Array.isArray(p["recordIds"])) return null;
  if (typeof p["date"] !== "string" || p["date"].trim() === "") return null;

  const rawIds = p["recordIds"] as unknown[];
  const filteredIds: string[] = [];

  for (const id of rawIds) {
    if (typeof id !== "string") continue;
    if (!validIds.has(id)) {
      console.warn(`[actionGate] Dropping unknown recordId from SET_CANVASS_ROUTE: ${id}`);
      continue;
    }
    filteredIds.push(id);
  }

  if (filteredIds.length === 0) return null;

  return {
    type: "SET_CANVASS_ROUTE",
    label: raw["label"] as string,
    payload: {
      recordIds: filteredIds,
      date: p["date"] as string,
    },
  };
}
