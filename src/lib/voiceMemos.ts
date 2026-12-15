// Voice-memo list + linking helpers. Pure / thin so they're unit-testable.
import { updateMedia, type FieldMedia, type GeoFix } from "./fieldMedia";
import { mediaQueue, type QueuedMedia } from "./mediaQueue";
import { rankStopsByDwell, type DwellCandidate } from "./locationMatch";
import type { TranscriptExtraction } from "../types/prospect";

/** A memo row in the list: either still on the phone, or on the server. */
export type MemoView =
  | { where: "local"; item: QueuedMedia }
  | { where: "remote"; media: FieldMedia };

/** Local first (newest), then server rows not still queued. Pure — unit-tested. */
export function mergeMemos(local: QueuedMedia[], remote: FieldMedia[]): MemoView[] {
  const localVoice = local.filter((q) => q.kind === "voice");
  const ids = new Set(localVoice.map((q) => q.id));
  const views: MemoView[] = [
    ...localVoice.map((item) => ({ where: "local" as const, item })),
    ...remote.filter((m) => !ids.has(m.id)).map((media) => ({ where: "remote" as const, media })),
  ];
  const at = (v: MemoView) => (v.where === "local" ? v.item.capturedAt : v.media.capturedAt);
  return views.sort((a, b) => at(b).localeCompare(at(a)));
}

/** Link a capture to a stop/lead whether or not it has uploaded yet. */
export async function linkMedia(id: string, link: { stopId?: string | null; leadId?: string | null }, status?: "applied") {
  const q = mediaQueue();
  if (q.setLink(id, link)) { void q.drain(); return; }
  await updateMedia(id, {
    ...(link.stopId !== undefined ? { stop_id: link.stopId } : {}),
    ...(link.leadId !== undefined ? { lead_id: link.leadId } : {}),
    ...(status ? { status } : {}),
  });
}


/**
 * Stop candidates from the phone's own fix at recording start: a zero-length
 * dwell at `recordedAt`, so the nearest stop (within `maxMi`) comes back flagged
 * `atRecording` — the same "recorded here" signal a trail dwell spanning a Plaud
 * start_at produces.
 */
export function fixCandidates<T extends { id: string; lat?: number | null; lng?: number | null }>(
  fix: GeoFix | null | undefined,
  recordedAt: string | undefined,
  stops: readonly T[],
  maxMi = 0.1,
): DwellCandidate<T>[] {
  if (!fix || !recordedAt) return [];
  return rankStopsByDwell(
    [{ lat: fix.lat, lng: fix.lng, startTs: recordedAt, endTs: recordedAt, durationMin: 0, pointCount: 1 }],
    stops,
    { recordedAt, maxMatchMi: maxMi },
  );
}

/** No-AI fallback (voice memos): the transcript itself becomes the summary, nothing else is guessed. */
export function rawExtraction(transcript: string): TranscriptExtraction {
  return {
    business: { name: "", city: "" },
    fields: { contact: "", phone: "", email: "", priority: "", followUpDate: "" },
    summary: transcript.trim(),
  };
}

