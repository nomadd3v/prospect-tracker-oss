// Thumbnails + voice-memo chips for a stop / lead. Mounted only inside
// detail sheets, so it costs one query when a sheet opens — never one per card.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Loader2, MapPin, Play, X, CloudOff } from "lucide-react";
import {
  clockLabel,
  durationLabel,
  fetchMediaFor,
  signedUrls,
  type FieldMedia,
} from "../../lib/fieldMedia";
import { mediaQueue, type QueuedMedia } from "../../lib/mediaQueue";
import { captureStorefrontPhoto } from "../../lib/photoCapture";
import { useToast } from "../../components/ui/Toast";
import { logUsage } from "../../lib/usageLog";

interface Props {
  stopIds?: string[];
  leadIds?: string[];
  /** Where a new photo attaches. */
  attachTo: { stopId?: string; leadId?: string };
}

/** Thumbnails and voice-memo chips for the given stops/leads. */
export default function MediaStrip({ stopIds = [], leadIds = [], attachTo }: Props) {
  const { toast } = useToast();
  const [remote, setRemote] = useState<FieldMedia[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [queued, setQueued] = useState<QueuedMedia[]>([]);
  const [localUrls, setLocalUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viewer, setViewer] = useState<{ url: string; media?: FieldMedia | QueuedMedia } | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  const queuedCount = useRef(0);
  const stopKey = stopIds.join(",");
  const leadKey = leadIds.join(",");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await fetchMediaFor({ stopIds: stopKey ? stopKey.split(",") : [], leadIds: leadKey ? leadKey.split(",") : [] });
      setRemote(rows);
      const photoPaths = rows.filter((r) => r.kind === "photo").map((r) => r.storagePath);
      if (photoPaths.length) setUrls(await signedUrls(photoPaths));
    } catch {
      // Offline or signed out: queued local items still render.
    } finally {
      setLoading(false);
    }
  }, [stopKey, leadKey]);

  // Local (not yet uploaded) items for this target, with blob previews.
  useEffect(() => {
    const q = mediaQueue();
    const mine = (items: QueuedMedia[]) =>
      items.filter((i) =>
        (i.stopId && stopKey.split(",").includes(i.stopId)) || (i.leadId && leadKey.split(",").includes(i.leadId)));
    const update = (items: QueuedMedia[]) => {
      const next = mine(items);
      if (next.length < queuedCount.current) void refresh(); // something just uploaded
      queuedCount.current = next.length;
      setQueued(next);
    };
    update(q.list());
    return q.subscribe(update);
  }, [stopKey, leadKey, refresh]);

  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    void (async () => {
      const next: Record<string, string> = {};
      for (const item of queued.filter((q) => q.kind === "photo")) {
        const blob = await mediaQueue().getBlob(item.id);
        if (blob) { const u = URL.createObjectURL(blob); made.push(u); next[item.id] = u; }
      }
      if (alive) setLocalUrls(next);
    })();
    return () => { alive = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [queued]);

  useEffect(() => { void refresh(); }, [refresh]);

  const queuedIds = useMemo(() => new Set(queued.map((q) => q.id)), [queued]);
  const photos = remote.filter((m) => m.kind === "photo" && !queuedIds.has(m.id));
  const memos = remote.filter((m) => m.kind === "voice");

  async function handleTakePhoto() {
    setBusy(true);
    try {
      const res = await captureStorefrontPhoto(attachTo);
      if (res) {
        toast("success", res.fix ? "Photo saved with GPS" : "Photo saved (no GPS fix)");
        logUsage("action", "storefront_photo", { gps: !!res.fix, target: attachTo.stopId ? "stop" : "lead" });
      }
    } catch (e) {
      toast("error", e instanceof Error ? e.message : "Couldn't take photo");
    } finally {
      setBusy(false);
    }
  }

  async function playMemo(m: FieldMedia) {
    try {
      const u = urls[m.storagePath] ?? (await signedUrls([m.storagePath]))[m.storagePath];
      if (u) {
        setUrls((prev) => ({ ...prev, [m.storagePath]: u }));
        setPlaying(m.id);
      }
    } catch {
      toast("error", "Can't load audio — offline?");
    }
  }

  const hasAny = photos.length + queued.length + memos.length > 0;

  return (
    <div className="space-y-2" data-testid="media-strip">
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          onClick={handleTakePhoto}
          disabled={busy}
          aria-label="Take storefront photo"
          className="shrink-0 w-16 h-16 flex flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-info/40 bg-info-soft text-info-fg hover:bg-info/10 disabled:opacity-50"
        >
          {busy ? <Loader2 size={18} className="animate-spin" /> : <Camera size={18} />}
          <span className="text-[9px] font-medium">Photo</span>
        </button>
        {queued.filter((q) => q.kind === "photo").map((q) => (
          <button
            key={q.id}
            onClick={() => localUrls[q.id] && setViewer({ url: localUrls[q.id], media: q })}
            className="relative shrink-0 w-16 h-16 rounded-lg overflow-hidden border border-warn/40 bg-page"
            title={q.lastError ? `Waiting to upload: ${q.lastError}` : "Waiting for signal to upload"}
          >
            {localUrls[q.id] && <img src={localUrls[q.id]} alt="Storefront (not uploaded yet)" className="w-full h-full object-cover" />}
            <span className="absolute bottom-0 inset-x-0 flex items-center justify-center gap-0.5 bg-scrim text-[8px] text-warn-fg">
              <CloudOff size={8} /> queued
            </span>
          </button>
        ))}
        {photos.map((p) => (
          <button
            key={p.id}
            onClick={() => urls[p.storagePath] && setViewer({ url: urls[p.storagePath], media: p })}
            className="shrink-0 w-16 h-16 rounded-lg overflow-hidden border border-line bg-page"
          >
            {urls[p.storagePath]
              ? <img src={urls[p.storagePath]} alt={`Storefront ${clockLabel(p.capturedAt)}`} className="w-full h-full object-cover" />
              : <Loader2 size={14} className="m-auto animate-spin text-fg-subtle" />}
          </button>
        ))}
        {loading && !hasAny && <Loader2 size={14} className="animate-spin text-fg-subtle" />}
      </div>

      {memos.length > 0 && (
        <div className="space-y-1">
          {memos.map((m) => (
            <div key={m.id} className="rounded-lg border border-line bg-page px-2.5 py-1.5">
              <div className="flex items-center gap-2 text-[11px] text-fg-muted">
                <button onClick={() => playMemo(m)} className="flex items-center gap-1 text-accent-fg hover:text-accent-fg">
                  <Play size={11} /> Voice memo {durationLabel(m.durationMs)}
                </button>
                <span className="text-fg-subtle">{new Date(m.capturedAt).toLocaleDateString()} {clockLabel(m.capturedAt)}</span>
              </div>
              {playing === m.id && urls[m.storagePath] && (
                <audio src={urls[m.storagePath]} controls autoPlay className="mt-1 w-full h-8" />
              )}
              {m.transcript && (
                <p className="mt-1 text-[11px] text-fg-subtle line-clamp-2">{m.transcript}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {viewer && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-black/90" onClick={() => setViewer(null)}>
          <div className="flex items-center justify-between p-3 text-xs text-fg-2">
            <span className="flex items-center gap-1">
              {viewer.media && clockLabel(viewer.media.capturedAt)}
              {viewer.media && "fix" in viewer.media && viewer.media.fix && (
                <><MapPin size={11} /> {viewer.media.fix.lat.toFixed(5)}, {viewer.media.fix.lng.toFixed(5)}</>
              )}
            </span>
            <button aria-label="Close photo"><X size={20} /></button>
          </div>
          <img src={viewer.url} alt="Storefront" className="flex-1 min-h-0 object-contain" />
        </div>
      )}
    </div>
  );
}
