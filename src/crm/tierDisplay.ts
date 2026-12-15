// Shared display config for the curated-import revenue tier.
// Tier is the calibrated revenue signal — it anchors the card and the default
// sort. Kept here so the card, Browse, and the import preview render it identically.

import type { RecordMetadata } from "../types/prospect";

export type RevenueTier = NonNullable<RecordMetadata["rv_revenue_tier"]>;

export interface TierStyle {
  /** Short money chip, e.g. "$$$". */
  sigil: string;
  label: RevenueTier;
  /** Text color class. */
  color: string;
  /** Chip background class. */
  bg: string;
  /** Left-edge accent bar color class. */
  bar: string;
}

export const TIER_CONFIG: Record<RevenueTier, TierStyle> = {
  HIGH:    { sigil: "$$$", label: "HIGH",    color: "text-ok-fg", bg: "bg-ok-soft", bar: "bg-ok" },
  MID:     { sigil: "$$",  label: "MID",     color: "text-warn-fg",   bg: "bg-warn-soft",   bar: "bg-warn" },
  LOW:     { sigil: "$",   label: "LOW",     color: "text-fg-muted",   bg: "bg-raised",   bar: "bg-hover" },
  UNKNOWN: { sigil: "·",   label: "UNKNOWN", color: "text-fg-subtle",   bg: "bg-raised",   bar: "bg-transparent" },
};

/** Sort rank for a tier (lower = hotter). Null/absent tiers sort last. */
export const TIER_SORT_ORDER: Record<string, number> = { HIGH: 0, MID: 1, LOW: 2, UNKNOWN: 3 };

/** Style for a record's tier, or null when there's no meaningful tier to show. */
export function tierStyle(tier: RecordMetadata["rv_revenue_tier"] | undefined): TierStyle | null {
  if (tier == null || tier === "UNKNOWN") return null;
  return TIER_CONFIG[tier];
}

/** Sort key for a tier value (handles null/undefined → last). */
export function tierRank(tier: RecordMetadata["rv_revenue_tier"] | undefined): number {
  return TIER_SORT_ORDER[tier ?? "UNKNOWN"] ?? 3;
}
