// Voice memo sheet — the "forgot my Plaud" path.
//
// One tap on the Canvass mic FAB opens this AND starts recording. The memo is
// stamped with time + GPS at the START, queued durably on the phone, uploaded
// when there's signal, transcribed free on the server (faster-whisper), and then
// reviewed through the existing Process Transcript flow
// (extract → match → review → apply). The audio stays linked to the stop/lead.
//
// Also hosts the no-stop STOREFRONT PHOTO: snap first, then attach to a nearby
// stop or a GPS-looked-up business (the cheap stand-in for OCR).
//
// The recorder itself (and its pre-roll warm-up) lives in VoiceMemoFab, which
// outlives this sheet — `rec` arrives as a prop so the FAB can start it
// before this sheet even mounts (see useVoiceRecorder.ts / micPreroll.ts).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  X, Mic, Square, Loader2, Camera, MapPin, CloudOff, CheckCircle2, AlertTriangle, Play,
  RefreshCw, FileText, Navigation, Trash2,
} from "lucide-react";
import { MAX_MEMO_MS, type VoiceRecorderApi } from "../../hooks/useVoiceRecorder";
import {
  clockLabel, durationLabel, fetchRecentVoiceMemos, signedUrls, stopsNearFix,
  type FieldMedia, type GeoFix,
} from "../../lib/fieldMedia";
import { mediaQueue, ownership, type QueuedMedia } from "../../lib/mediaQueue";
import { currentRepId, currentUserId, onIdentityChange, refreshRepId } from "../../lib/fieldMedia";
import { linkMedia, mergeMemos, type MemoView } from "../../lib/voiceMemos";
import { captureStorefrontPhoto } from "../../lib/photoCapture";
import { lookupNearby, type PlaceCandidate } from "../../lib/placeLookup";
import { generateId } from "../../lib/uuid";
import { addStopCollision } from "../../lib/visitApply";
import { localTodayStr } from "../../lib/date";
import { logUsage } from "../../lib/usageLog";
import { useProspects } from "../../store/ProspectStore";
import { useToast } from "../../components/ui/Toast";
import { useRole } from "../../hooks/useRole";
import { useBackHandler } from "../../hooks/useBackHandler";
import TranscriptPanel, { type AppliedTarget } from "../TranscriptPanel";
import type { CanvassStop } from "../../types/prospect";

function statusChip(v: MemoView) {
  if (v.where === "local") {
    return v.item.lastError
      ? { icon: CloudOff, cls: "text-warn-fg bg-warn-soft border-warn/30", label: "Not uploaded — retrying" }
      : { icon: CloudOff, cls: "text-warn-fg bg-warn-soft border-warn/30", label: "Waiting for signal" };
  }
  switch (v.media.status) {
    case "uploaded": return { icon: Loader2, cls: "text-fg-2 bg-raised border-line", label: "Queued for transcription", spin: true };
    case "transcribing": return { icon: Loader2, cls: "text-accent-fg bg-accent-soft border-accent/30", label: "Transcribing…", spin: true };
    case "transcribed": return { icon: FileText, cls: "text-ok-fg bg-ok-soft border-ok/30", label: "Ready to review" };
    case "applied": return { icon: CheckCircle2, cls: "text-fg-muted bg-raised border-line", label: "Saved to CRM" };
    case "error": return { icon: AlertTriangle, cls: "text-danger-fg bg-danger-soft border-danger/30", label: "Couldn't transcribe" };
  }
}

/** Sheet with the big record button, queued captures and memo review. */
export default function VoiceMemoSheet({ onClose, rec }: { onClose: () => void; rec: VoiceRecorderApi }) {
  const { toast } = useToast();
  const { isElevated } = useRole();
  const { canvassStops, dispatch } = useProspects();
  const stopsRef = useRef(canvassStops);
  useEffect(() => { stopsRef.current = canvassStops; }, [canvassStops]);
  const [local, setLocal] = useState<QueuedMedia[]>(() => mediaQueue().list());
  const [me, setMe] = useState<{ rep: string | null; uid: string | null }>({ rep: null, uid: null });
  const [authTick, setAuthTick] = useState(0);
  useEffect(() => onIdentityChange(() => setAuthTick((n) => n + 1)), []);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const uid = await currentUserId();
        let rep = await currentRepId();
        // Re-resolve from the server before showing anything as another rep's.
        if (mediaQueue().heldFor(rep, uid).some((h) => h.kind === "other")) {
          rep = await refreshRepId().catch(() => rep);
        }
        if (alive) setMe({ rep, uid });
      } catch { if (alive) setMe({ rep: null, uid: null }); }
    })();
    return () => { alive = false; };
  }, [local, authTick]);
  const [remote, setRemote] = useState<FieldMedia[]>([]);
  const [reviewing, setReviewing] = useState<FieldMedia | null>(null);
  const [typing, setTyping] = useState<FieldMedia | null>(null);
  const [audioUrl, setAudioUrl] = useState<{ id: string; url: string } | null>(null);
  const [photo, setPhoto] = useState<{ id: string; fix: GeoFix | null; url: string } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  useBackHandler(() => { onClose(); return true; });

  const refresh = useCallback(async () => {
    try { setRemote(await fetchRecentVoiceMemos()); } catch { /* offline — local list still shows */ }
  }, []);

  useEffect(() => mediaQueue().subscribe((items) => {
    setLocal(items);
    void refresh();
  }), [refresh]);
  useEffect(() => { void refresh(); }, [refresh]);

  // Only this rep's own captures appear as pending; other reps' held audio is
  // summarised in the banner (never listed with a discard, never counted).
  const mineLocal = useMemo(
    () => (me.rep || me.uid ? local.filter((q) => ownership(q, me.rep, me.uid) === "mine") : []),
    [local, me],
  );
  const views = useMemo(() => mergeMemos(mineLocal, remote), [mineLocal, remote]);
  const waiting = views.some((v) => v.where === "local" || v.media.status === "uploaded" || v.media.status === "transcribing");
  // Poll while anything is in flight on the server.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { void refresh(); void mediaQueue().drain(); }, 15_000);
    return () => clearInterval(t);
  }, [waiting, refresh]);

  const recording = rec.state === "recording" || rec.state === "starting";

  async function play(v: MemoView) {
    const id = v.where === "local" ? v.item.id : v.media.id;
    if (audioUrl?.id === id) { setAudioUrl(null); return; }
    try {
      if (v.where === "local") {
        const blob = await mediaQueue().getBlob(id);
        if (blob) setAudioUrl({ id, url: URL.createObjectURL(blob) });
      } else {
        const u = (await signedUrls([v.media.storagePath]))[v.media.storagePath];
        if (u) setAudioUrl({ id, url: u });
      }
    } catch {
      toast("error", "Can't load audio — offline?");
    }
  }

  async function handleApplied(m: FieldMedia, t: AppliedTarget) {
    // Never mark a memo "applied" against a stop id that is not in local state
    // (the reducer dedups/skips silently): that orphans the memo. Wait a tick
    // so the ADD_STOP dispatched just before onApplied has been reduced.
    if (t.stopId) {
      await new Promise((r) => setTimeout(r, 0));
      if (!stopsRef.current.some((s) => s.id === t.stopId)) {
        toast("warning", "That stop didn't save — the memo stays in Voice memos so you can apply it again");
        void refresh();
        return;
      }
    }
    try {
      await linkMedia(m.id, { stopId: t.stopId ?? null, leadId: t.leadId ?? null }, "applied");
      logUsage("action", "voice_memo_applied", { target: t.stopId ? "stop" : "lead" });
    } catch {
      toast("warning", "Saved to CRM, but couldn't attach the audio — it stays in Voice memos");
    }
    void refresh();
  }

  async function handlePhoto() {
    setPhotoBusy(true);
    try {
      const res = await captureStorefrontPhoto({});
      if (!res) return;
      const blob = await mediaQueue().getBlob(res.item.id);
      setPhoto({ id: res.item.id, fix: res.fix, url: blob ? URL.createObjectURL(blob) : "" });
      logUsage("action", "storefront_photo", { gps: !!res.fix, target: "none" });
    } catch (e) {
      toast("error", e instanceof Error ? e.message : "Couldn't take photo");
    } finally {
      setPhotoBusy(false);
    }
  }

  // --- Sub-screens ----------------------------------------------------------

  if (reviewing) {
    return (
      <TranscriptPanel
        key={reviewing.id}
        initialTranscript={reviewing.transcript ?? ""}
        provenance={{
          source: "memo",
          recordedAt: reviewing.capturedAt,
          fix: reviewing.fix,
          recordingName: `Voice memo · ${clockLabel(reviewing.capturedAt)} · ${durationLabel(reviewing.durationMs)}`,
        }}
        onApplied={(t) => void handleApplied(reviewing, t)}
        onClose={() => setReviewing(null)}
      />
    );
  }
  if (typing) {
    // The server couldn't transcribe: the rep listens and types — same review flow.
    return (
      <TranscriptPanel
        key={`type-${typing.id}`}
        provenance={{ source: "memo", recordedAt: typing.capturedAt, fix: typing.fix, recordingName: "Type what the memo says" }}
        onApplied={(t) => void handleApplied(typing, t)}
        onClose={() => setTyping(null)}
      />
    );
  }
  if (photo) {
    return (
      <PhotoAttach
        photo={photo}
        stops={canvassStops}
        onDone={() => { URL.revokeObjectURL(photo.url); setPhoto(null); }}
        onAttachStop={async (stop) => {
          await linkMedia(photo.id, { stopId: stop.id });
          toast("success", `Photo attached to ${stop.name}`);
        }}
        onAddPlace={async (p) => {
          const clash = addStopCollision(canvassStops, localTodayStr(), p.lat, p.lng);
          if (clash) {
            await linkMedia(photo.id, { stopId: clash.id });
            toast("success", `Photo attached to ${clash.name} (already on today's list)`);
            return;
          }
          const stopId = generateId();
          dispatch({
            type: "ADD_STOP",
            id: stopId,
            stop: {
              name: p.name, address: p.street, city: p.city, state: p.state, zip: p.zip,
              phone: p.phone, email: "", website: p.website, lat: p.lat, lng: p.lng,
              status: "not_visited", date: localTodayStr(), priority: 999, notes: "📷 Added from storefront photo",
              followUpDate: "", fromDbId: "",
            },
          });
          await linkMedia(photo.id, { stopId });
          toast("success", `${p.name} added to today's stops with the photo`);
        }}
      />
    );
  }

  const pendingUploads = mineLocal.length;
  const held = me.rep || me.uid ? mediaQueue().heldFor(me.rep, me.uid) : [];
  const otherHeld = held.filter((h) => h.kind === "other");
  const unstamped = held.filter((h) => h.kind === "legacy");
  const claimable = held.filter((h) => mediaQueue().canClaim(h.item, me.uid, isElevated));

  function reassignHeld() {
    if (!me.rep) return;
    if (!window.confirm(`Reassign ${claimable.length} held recording(s) to you? Only do this if you recorded them.`)) return;
    let n = 0;
    for (const h of claimable) if (mediaQueue().claim(h.item.id, me.rep as string, me.uid, isElevated)) n++;
    logUsage("action", "media_held_reassigned", { n, admin: isElevated });
    setLocal(mediaQueue().list());
    void mediaQueue().drain();
  }
  async function discardHeld() {
    if (!window.confirm(`Discard ${held.length} held recording(s) permanently? This cannot be undone.`)) return;
    const audit = held.map((h) => ({ id: h.item.id, repId: h.item.repId ?? null, userId: h.item.userId ?? null, kind: h.kind }));
    for (const h of held) await mediaQueue().discard(h.item.id);
    logUsage("action", "media_held_discarded", { n: audit.length, items: audit.slice(0, 20) });
    setLocal(mediaQueue().list());
  }
  const heldActions = (
    <span className="flex gap-3 text-xs pt-1">
      {claimable.length > 0 && me.rep && (
        <button className="underline" data-testid="held-reassign" onClick={reassignHeld}>Reassign {claimable.length} to me</button>
      )}
      <button className="underline" data-testid="held-discard" onClick={() => void discardHeld()}>Discard {held.length}</button>
    </span>
  );

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-page" data-testid="voice-memo-sheet">
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
          <Mic size={18} className="text-danger-fg" /> Voice memo
        </h3>
        <div className="flex items-center gap-2">
          {recording && (
            <span
              data-testid="rec-badge"
              className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-danger-soft border border-danger/40 text-danger-fg text-xs font-semibold"
            >
              <span className="w-2 h-2 rounded-full bg-danger animate-pulse" /> REC {durationLabel(rec.elapsedMs)}
            </span>
          )}
          <button onClick={onClose} aria-label="Close voice memo" className="p-2 text-fg-muted hover:text-fg">
            <X size={22} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-5">
        {pendingUploads > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-warn-fg">
            <CloudOff size={16} className="shrink-0" />
            <span className="flex-1">
              {pendingUploads} {pendingUploads === 1 ? "capture" : "captures"} not uploaded yet — saved on this phone
            </span>
            <button onClick={() => void mediaQueue().drain()} className="flex items-center gap-1 text-xs underline">
              <RefreshCw size={12} /> Retry
            </button>
          </div>
        )}

        {otherHeld.length > 0 && (
          <div data-testid="held-other-rep" className="rounded-lg border border-line bg-raised px-3 py-2 text-sm text-fg">
            {otherHeld.length} {otherHeld.length === 1 ? "recording belongs" : "recordings belong"} to another rep - they'll upload when that rep signs in.
            {heldActions}
          </div>
        )}
        {unstamped.length > 0 && (
          <div data-testid="held-unstamped" className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-fg space-y-1">
            <p>
              {unstamped.length} older {unstamped.length === 1 ? "recording has" : "recordings have"} no recorded owner and will not upload automatically.
              {claimable.length === 0 && " Ask an admin to assign them, or discard."}
            </p>
            {otherHeld.length === 0 && heldActions}
          </div>
        )}

        {/* Big record control */}
        <div className="flex flex-col items-center gap-3 pt-2">
          <button
            onClick={() => (recording ? rec.stop() : void rec.start())}
            aria-label={recording ? "Stop recording" : "Start recording"}
            className={`w-44 h-44 rounded-full flex flex-col items-center justify-center gap-2 text-fg-strong shadow-2xl transition-transform active:scale-95 ${
              recording ? "bg-danger animate-pulse" : "bg-danger hover:bg-danger-strong"
            }`}
          >
            {recording ? <Square size={56} fill="currentColor" /> : <Mic size={64} />}
            <span className="text-base font-semibold">{recording ? "Tap to stop" : "Tap to record"}</span>
          </button>
          <div className="text-3xl font-mono tabular-nums text-fg-strong">{durationLabel(rec.elapsedMs)}</div>
          <div className="flex items-center gap-1.5 text-xs text-fg-muted min-h-[1rem]">
            {recording && (rec.fix
              ? <><MapPin size={12} className="text-ok-fg" /> GPS stamped (±{rec.fix.accuracyM ?? "?"} m)</>
              : <><Loader2 size={12} className="animate-spin" /> Getting GPS…</>)}
          </div>
          {recording && (
            <p className="text-[11px] text-fg-subtle text-center max-w-xs">
              Keep the screen on. Start with the business name — "Sunrise Cantina, Riverton".
              Max {Math.round(MAX_MEMO_MS / 60_000)} min.
            </p>
          )}
          {rec.error && <p className="text-sm text-danger-fg text-center max-w-xs">{rec.error}</p>}
        </div>

        {!recording && (
          <button
            onClick={handlePhoto}
            disabled={photoBusy}
            className="w-full flex items-center justify-center gap-2 py-4 rounded-xl text-base font-semibold text-info-fg bg-info-soft border border-info/30 hover:bg-info/20 disabled:opacity-50"
          >
            {photoBusy ? <Loader2 size={20} className="animate-spin" /> : <Camera size={20} />} Storefront photo
          </button>
        )}

        {/* Recent memos */}
        <div className="space-y-2">
          <div className="text-xs uppercase tracking-wider text-fg-subtle">Recent memos</div>
          {views.length === 0 && <div className="text-sm text-fg-subtle">No memos in the last 3 days.</div>}
          {views.map((v) => {
            const id = v.where === "local" ? v.item.id : v.media.id;
            const at = v.where === "local" ? v.item.capturedAt : v.media.capturedAt;
            const dur = v.where === "local" ? v.item.durationMs : v.media.durationMs;
            const hasFix = v.where === "local" ? !!v.item.fix : !!v.media.fix;
            const chip = statusChip(v);
            const Icon = chip.icon;
            return (
              <div key={id} className="rounded-xl border border-line bg-surface p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-fg tabular-nums">{clockLabel(at)}</span>
                  <span className="text-xs text-fg-subtle">{durationLabel(dur)}</span>
                  {hasFix && <MapPin size={11} className="text-ok-fg" aria-label="GPS stamped" />}
                  <span className={`ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] ${chip.cls}`}>
                    <Icon size={11} className={"spin" in chip && chip.spin ? "animate-spin" : ""} /> {chip.label}
                  </span>
                </div>
                {v.where === "local" && v.item.lastError && (
                  <p className="text-[11px] text-warn-fg">{v.item.lastError}</p>
                )}
                {v.where === "remote" && v.media.transcript && (
                  <p className="text-xs text-fg-muted line-clamp-3">{v.media.transcript}</p>
                )}
                {v.where === "remote" && v.media.status === "error" && v.media.error && (
                  <p className="text-[11px] text-danger-fg">{v.media.error}</p>
                )}
                {audioUrl?.id === id && <audio src={audioUrl.url} controls autoPlay className="w-full h-9" />}
                <div className="flex items-center gap-2">
                  <button onClick={() => void play(v)} className="flex items-center gap-1 px-3 py-2 text-xs text-fg-2 bg-page border border-line rounded-lg">
                    <Play size={12} /> {audioUrl?.id === id ? "Hide" : "Play"}
                  </button>
                  {v.where === "remote" && v.media.status === "transcribed" && (
                    <button
                      onClick={() => setReviewing(v.media)}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold text-accent-on bg-accent hover:bg-accent-strong rounded-lg"
                    >
                      <FileText size={14} /> Review &amp; save
                    </button>
                  )}
                  {v.where === "remote" && v.media.status === "error" && (
                    <button
                      onClick={() => setTyping(v.media)}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-sm text-fg bg-raised rounded-lg"
                    >
                      <FileText size={14} /> Type notes instead
                    </button>
                  )}
                  {v.where === "local" && v.item.attempts >= 3 && (
                    <button
                      onClick={() => {
                        if (window.confirm("Delete this recording from the phone? It has NOT been uploaded.")) {
                          void mediaQueue().discard(v.item.id);
                        }
                      }}
                      className="ml-auto flex items-center gap-1 px-2 py-2 text-xs text-danger-fg"
                    >
                      <Trash2 size={12} /> Discard
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// No-stop photo → attach to a nearby stop, or add the GPS-located business
// ---------------------------------------------------------------------------

function PhotoAttach({
  photo, stops, onDone, onAttachStop, onAddPlace,
}: {
  photo: { id: string; fix: GeoFix | null; url: string };
  stops: CanvassStop[];
  onDone: () => void;
  onAttachStop: (s: CanvassStop) => Promise<void>;
  onAddPlace: (p: PlaceCandidate) => Promise<void>;
}) {
  const [places, setPlaces] = useState<PlaceCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const near = useMemo(() => (photo.fix ? stopsNearFix(photo.fix, stops, 0.1, 4) : []), [photo.fix, stops]);

  useEffect(() => {
    if (!photo.fix) { setPlaces([]); return; }
    const ctrl = new AbortController();
    lookupNearby(photo.fix.lat, photo.fix.lng, { signal: ctrl.signal, radiusM: 80 })
      .then((c) => { if (!ctrl.signal.aborted) setPlaces(c.slice(0, 3)); })
      .catch(() => setPlaces([]));
    return () => ctrl.abort();
  }, [photo.fix]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try { await fn(); onDone(); } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-page" data-testid="photo-attach">
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-fg-strong">
          <Camera size={18} className="text-info-fg" /> Attach photo
        </h3>
        <button onClick={onDone} aria-label="Close" className="p-2 text-fg-muted"><X size={22} /></button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-4">
        {photo.url && <img src={photo.url} alt="Storefront" className="w-full max-h-64 object-cover rounded-xl border border-line" />}
        <div className="text-xs text-fg-subtle">
          {photo.fix ? `GPS stamped ±${photo.fix.accuracyM ?? "?"} m` : "No GPS fix — pick the stop from your list later."}
        </div>

        {near.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs uppercase tracking-wider text-fg-subtle">Your stops right here</div>
            {near.map(({ stop, distanceMi }) => (
              <button
                key={stop.id}
                disabled={busy}
                onClick={() => run(() => onAttachStop(stop))}
                className="w-full flex items-center gap-2 px-3 py-3 rounded-lg text-left text-sm text-fg-strong bg-info-soft border border-info/30"
              >
                <MapPin size={14} className="text-info-fg shrink-0" />
                <span className="flex-1 truncate">{stop.name}<span className="text-fg-subtle"> · {stop.city || "—"}</span></span>
                <span className="text-[11px] text-fg-subtle">{Math.round(distanceMi * 5280)} ft</span>
              </button>
            ))}
          </div>
        )}

        <div className="space-y-1.5">
          <div className="text-xs uppercase tracking-wider text-fg-subtle">Business at this spot (GPS lookup)</div>
          {places === null && <div className="flex items-center gap-2 text-sm text-fg-subtle"><Loader2 size={14} className="animate-spin" /> Looking up…</div>}
          {places?.length === 0 && <div className="text-sm text-fg-subtle">Nothing found nearby.</div>}
          {places?.map((p) => (
            <button
              key={`${p.source}-${p.placeId ?? p.name}`}
              disabled={busy}
              onClick={() => run(() => onAddPlace(p))}
              className="w-full flex items-center gap-2 px-3 py-3 rounded-lg text-left text-sm text-fg-strong bg-surface border border-line"
            >
              <Navigation size={14} className="text-accent-fg shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block truncate">Add “{p.name}” as a stop</span>
                {p.street && <span className="block truncate text-[11px] text-fg-subtle">{p.street}{p.city ? `, ${p.city}` : ""}</span>}
              </span>
              {p.distanceM !== undefined && <span className="text-[11px] text-fg-subtle">{p.distanceM} m</span>}
            </button>
          ))}
        </div>

        <button onClick={onDone} className="w-full py-3 text-sm text-fg-muted border border-line rounded-lg">
          Leave unattached (it's still saved)
        </button>
      </div>
    </div>
  );
}
