// Today tab: the field home screen with the day's queue, mileage controls and quick actions.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CalendarCheck, CheckCircle2, RefreshCw, Trash2, ExternalLink,
  Phone, Mail, Share2, Search, Presentation, FileText, AlertTriangle,
  MessageSquare, Footprints,
} from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { localTodayStr } from "../lib/date";
import type { AccountFollowUp, FollowUpType } from "../types/prospect";
import { FOLLOW_UP_TYPE_LABELS } from "../types/prospect";

// Non-legacy types available for type-change picker
const CHANGEABLE_TYPES: FollowUpType[] = [
  "call", "text", "visit", "email", "social", "research", "demo", "proposal",
];
import OutcomeSheet from "./OutcomeSheet";
import { useFeature } from "../hooks/useFeature";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function addDaysToDate(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round(
    (new Date(by, bm - 1, bd).getTime() - new Date(ay, am - 1, ad).getTime()) / 86400000,
  );
}

const TYPE_SORT_ORDER: FollowUpType[] = [
  "demo", "proposal", "visit", "call", "text", "call_text", "email", "social", "research",
];

const TYPE_ICON: Record<FollowUpType, React.ElementType> = {
  call: Phone,
  text: MessageSquare,
  visit: Footprints,
  call_text: Phone,
  email: Mail,
  social: Share2,
  research: Search,
  demo: Presentation,
  proposal: FileText,
};

const TYPE_COLOR: Record<FollowUpType, string> = {
  call: "text-ok-fg bg-ok-soft",
  text: "text-ok-fg bg-ok-soft",
  visit: "text-warn-fg bg-warn-soft",
  call_text: "text-ok-fg bg-ok-soft",
  email: "text-accent-fg bg-accent-soft",
  social: "text-alt-fg bg-alt-soft",
  research: "text-warn-fg bg-warn-soft",
  demo: "text-hot-fg bg-hot-soft",
  proposal: "text-danger-fg bg-danger-soft",
};

const OUTCOME_TYPES = new Set<FollowUpType>(["call", "text", "visit", "demo", "call_text"]);

function buildCalendarUrl(
  businessName: string,
  contact: string,
  phone: string,
  address: string,
  city: string,
  date: string,
  time: string,
): string {
  const [h, min] = time.split(":").map(Number);
  const d = new Date(`${date}T${String(h).padStart(2, "0")}:${String(min ?? 0).padStart(2, "0")}:00`);
  const fmt = (dt: Date) =>
    dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const start = fmt(d);
  const end = fmt(new Date(d.getTime() + 3_600_000));
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `Website walkthrough — ${businessName}`,
    dates: `${start}/${end}`,
    details: `Contact: ${contact || "—"}\nPhone: ${phone || "—"}`,
    location: [address, city].filter(Boolean).join(", "),
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

// ---------------------------------------------------------------------------
// Section component
// ---------------------------------------------------------------------------

interface SectionProps {
  title: string;
  count: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
  action?: React.ReactNode;
}

function Section({ title, count, defaultOpen = true, children, action }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mb-4">
      <div className="flex items-center px-4 py-2">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-2 flex-1 text-xs font-semibold uppercase tracking-wider text-fg-muted hover:text-fg transition-colors"
        >
          <span>{title}</span>
          <span className="bg-raised text-fg-2 rounded-full px-2 py-0.5 text-[11px] font-medium">{count}</span>
          <span className="text-fg-subtle">{open ? "▲" : "▼"}</span>
        </button>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {open && <div className="space-y-2 px-3">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// FollowUpCard
// ---------------------------------------------------------------------------

interface CardProps {
  fu: AccountFollowUp;
  businessName: string;
  phone: string;
  contact: string;
  address: string;
  city: string;
  today: string;
  lastTouchDays: number | null;
  lastNote: string | null;
  onDone: (fu: AccountFollowUp) => void;
}

function FollowUpCard({
  fu, businessName, phone, contact, address, city, today,
  lastTouchDays, lastNote, onDone,
}: CardProps) {
  const { dispatch } = useProspects();
  const [rescheduleMode, setRescheduleMode] = useState(false);
  const [newDate, setNewDate] = useState(fu.date);
  const [demoTime, setDemoTime] = useState("10:00");
  const [showCalendar, setShowCalendar] = useState(false);
  const [showTypePicker, setShowTypePicker] = useState(false);

  const daysOverdue = fu.date < today ? daysBetween(fu.date, today) : 0;
  const Icon = TYPE_ICON[fu.type] ?? Phone;

  const borderClass =
    daysOverdue >= 14
      ? "border-danger/60 animate-pulse"
      : daysOverdue >= 7
      ? "border-danger/40"
      : daysOverdue >= 1
      ? "border-hot/40"
      : "border-line";

  function handleDelete() {
    dispatch({ type: "DELETE_ACCOUNT_FOLLOW_UP", id: fu.id });
  }

  function handleReschedule() {
    if (!newDate) return;
    dispatch({ type: "RESCHEDULE_ACCOUNT_FOLLOW_UP", id: fu.id, date: newDate });
    setRescheduleMode(false);
  }

  function handleTypeChange(newType: FollowUpType) {
    if (newType === fu.type) { setShowTypePicker(false); return; }
    dispatch({ type: "CHANGE_ACCOUNT_FOLLOW_UP_TYPE", id: fu.id, followUpType: newType });
    setShowTypePicker(false);
  }

  return (
    <div className={`bg-surface border rounded-xl p-3 ${borderClass}`}>
      {/* Header row */}
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex flex-col gap-1 min-w-0">
          {/* Badge row + type picker trigger */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Tappable type badge — opens inline picker */}
            <button
              type="button"
              onClick={() => setShowTypePicker((p) => !p)}
              title="Tap to change type"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 transition-opacity hover:opacity-80 ${TYPE_COLOR[fu.type] ?? "text-fg-muted bg-raised"}`}
            >
              <Icon className="w-3 h-3" />
              {FOLLOW_UP_TYPE_LABELS[fu.type]}
            </button>
            {daysOverdue >= 14 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-danger-fg bg-danger-soft px-2 py-0.5 rounded-full shrink-0">
                <AlertTriangle className="w-3 h-3" />
                Stale
              </span>
            )}
          </div>
          {/* Inline type picker — shown when badge is tapped */}
          {showTypePicker && (
            <div className="flex flex-wrap gap-1 pt-1">
              {CHANGEABLE_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleTypeChange(t)}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                    t === fu.type
                      ? "bg-accent border-accent text-accent-on"
                      : "bg-page border-line text-fg-muted hover:border-accent/40 hover:text-fg"
                  }`}
                >
                  {FOLLOW_UP_TYPE_LABELS[t]}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="text-[11px] text-fg-subtle shrink-0">
          {daysOverdue > 0 ? `${daysOverdue}d overdue` : fu.date}
        </span>
      </div>

      {/* Business info */}
      <p className="text-sm font-semibold text-fg-strong truncate mb-0.5">{businessName}</p>
      {(contact || phone) && (
        <p className="text-[12px] text-fg-muted truncate">
          {[contact, phone].filter(Boolean).join(" · ")}
        </p>
      )}

      {/* Last touch context */}
      {lastTouchDays !== null && (
        <p className="text-[11px] text-fg-subtle mt-0.5">
          Last touch {lastTouchDays === 0 ? "today" : `${lastTouchDays}d ago`}
          {lastNote && ` · "${lastNote.slice(0, 55)}${lastNote.length > 55 ? "…" : ""}"`}
        </p>
      )}

      {/* Note */}
      {fu.note && (
        <p className="text-[12px] text-fg-muted mt-1.5 italic line-clamp-2">{fu.note}</p>
      )}

      {/* Reschedule inline form */}
      {rescheduleMode && (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="date"
            value={newDate}
            min={today}
            onChange={(e) => setNewDate(e.target.value)}
            className="flex-1 bg-page border border-line rounded-lg px-2 py-1 text-sm text-fg-strong"
          />
          <button
            onClick={handleReschedule}
            className="text-sm bg-accent hover:bg-accent-strong text-accent-on px-3 py-1 rounded-lg font-medium"
          >
            Save
          </button>
          <button
            onClick={() => { setRescheduleMode(false); setNewDate(fu.date); }}
            className="text-sm text-fg-muted hover:text-fg px-2 py-1"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Demo calendar form */}
      {fu.type === "demo" && showCalendar && (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="flex-1 bg-page border border-line rounded-lg px-2 py-1 text-sm text-fg-strong"
          />
          <input
            type="time"
            value={demoTime}
            onChange={(e) => setDemoTime(e.target.value)}
            className="w-28 bg-page border border-line rounded-lg px-2 py-1 text-sm text-fg-strong"
          />
          <a
            href={buildCalendarUrl(businessName, contact, phone, address, city, newDate, demoTime)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm bg-hot hover:bg-hot-strong text-hot-on px-3 py-1 rounded-lg font-medium"
          >
            <ExternalLink className="w-3 h-3" />
            Open
          </a>
          <button
            onClick={() => setShowCalendar(false)}
            className="text-sm text-fg-muted hover:text-fg px-2 py-1"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Action row */}
      {!rescheduleMode && !showCalendar && (
        <div className="flex items-center gap-2 mt-2.5 pt-2 border-t border-line">
          <button
            onClick={() => onDone(fu)}
            className="flex items-center gap-1 text-[12px] text-ok-fg hover:text-ok-fg font-medium"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Done
          </button>
          <button
            onClick={() => setRescheduleMode(true)}
            className="flex items-center gap-1 text-[12px] text-accent-fg hover:text-accent-fg font-medium"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reschedule
          </button>
          {fu.type === "demo" && (
            <button
              onClick={() => setShowCalendar(true)}
              className="flex items-center gap-1 text-[12px] text-hot-fg hover:text-hot-fg font-medium"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Calendar
            </button>
          )}
          <button
            onClick={handleDelete}
            className="ml-auto flex items-center gap-1 text-[12px] text-fg-subtle hover:text-danger-fg font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// TodayTab
// ---------------------------------------------------------------------------

export default function TodayTab({ header }: { header?: ReactNode } = {}) {
  const { followUps, dbRecords, canvassStops, dispatch } = useProspects();
  const canRescheduleAll = useFeature("reschedule_all");
  const today = localTodayStr();
  const weekEnd = addDaysToDate(today, 7);

  // Stamp agingWarnedAt on follow-ups that have crossed the 14-day threshold
  useEffect(() => {
    const threshold = addDaysToDate(today, -14);
    followUps
      .filter((fu) => !fu.completed && fu.date <= threshold && !fu.agingWarnedAt)
      .forEach((fu) => dispatch({ type: "STAMP_AGING_WARNED", id: fu.id }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [outcomeTarget, setOutcomeTarget] = useState<AccountFollowUp | null>(null);

  const dbMap = useMemo(() => {
    const m = new Map<string, typeof dbRecords[0]>();
    for (const r of dbRecords) m.set(r.id, r);
    return m;
  }, [dbRecords]);

  // Last canvass stop per db_record — for last-touch context on cards
  const lastStopByDbId = useMemo(() => {
    const m = new Map<string, typeof canvassStops[0]>();
    for (const s of canvassStops) {
      if (!s.fromDbId) continue;
      const existing = m.get(s.fromDbId);
      if (!existing || s.date > existing.date) m.set(s.fromDbId, s);
    }
    return m;
  }, [canvassStops]);

  const open = useMemo(
    () => followUps.filter((fu) => !fu.completed),
    [followUps],
  );

  const overdue = useMemo(
    () => open.filter((fu) => fu.date < today).sort((a, b) => a.date.localeCompare(b.date)),
    [open, today],
  );

  const dueToday = useMemo(
    () =>
      open
        .filter((fu) => fu.date === today)
        .sort((a, b) => TYPE_SORT_ORDER.indexOf(a.type) - TYPE_SORT_ORDER.indexOf(b.type)),
    [open, today],
  );

  const upcoming = useMemo(
    () =>
      open
        .filter((fu) => fu.date > today && fu.date <= weekEnd)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [open, today, weekEnd],
  );

  function cardProps(fu: AccountFollowUp) {
    const rec = dbMap.get(fu.dbRecordId);
    const lastStop = lastStopByDbId.get(fu.dbRecordId);
    const lastTouchDays = lastStop ? daysBetween(lastStop.date, today) : null;
    const lastNote = lastStop?.notes || lastStop?.notesLog?.[0]?.text || null;
    // on the phone the store only holds the working set, so a
    // follow-up may point at a record that is not on the device. Degrade to
    // the originating stop's details (canvass stops are always hydrated in
    // full), and finally to an explicit "not on phone" label — never a blank.
    const originStop = fu.canvassStopId
      ? canvassStops.find((s) => s.id === fu.canvassStopId)
      : undefined;
    const fallback = originStop ?? lastStop;
    return {
      fu,
      businessName: rec?.businessName ?? fallback?.name ?? "Record not on phone",
      phone: rec?.verifiedPhone || rec?.scrapedPhone || fallback?.phone || "",
      contact: rec?.verifiedContactName || rec?.scrapedContactName || "",
      address: rec?.address ?? fallback?.address ?? "",
      city: rec?.city ?? fallback?.city ?? "",
      today,
      lastTouchDays,
      lastNote: lastNote ?? null,
      onDone: handleDone,
    };
  }

  function handleDone(fu: AccountFollowUp) {
    if (OUTCOME_TYPES.has(fu.type)) {
      setOutcomeTarget(fu);
    } else {
      dispatch({ type: "COMPLETE_ACCOUNT_FOLLOW_UP", id: fu.id });
    }
  }

  function handleOutcomeSave(note: string) {
    if (!outcomeTarget) return;
    dispatch({ type: "COMPLETE_ACCOUNT_FOLLOW_UP", id: outcomeTarget.id });
    if (note) {
      dispatch({ type: "UPDATE_FOLLOW_UP_NOTE", id: outcomeTarget.id, note });
    }
    setOutcomeTarget(null);
  }

  if (open.length === 0) {
    return (
      <>
        {header}
        <div className="flex flex-col items-center justify-center h-full text-center p-8 gap-4">
          <CalendarCheck className="w-12 h-12 text-ok-fg" />
          <div>
            <p className="text-fg-2 font-semibold text-lg">All caught up</p>
            <p className="text-fg-subtle text-sm mt-1">No open follow-ups in the next 7 days</p>
          </div>
          <p className="text-fg-subtle text-xs max-w-xs">
            Follow-ups are created automatically when you mark a canvass stop as "Come Back", "DMU Unavailable", or "Dropped Folder", and when you convert a stop to a lead.
          </p>
        </div>
      </>
    );
  }

  return (
    <div className="py-3">
      {header}
      {overdue.length > 0 && (
        <Section
          title="Overdue"
          count={overdue.length}
          defaultOpen
          action={
            canRescheduleAll && overdue.length > 1 ? (
              <button
                onClick={() => overdue.forEach((fu) =>
                  dispatch({ type: "RESCHEDULE_ACCOUNT_FOLLOW_UP", id: fu.id, date: today })
                )}
                className="text-[11px] text-warn-fg hover:text-warn-fg underline"
              >
                Reschedule all to today
              </button>
            ) : undefined
          }
        >
          {overdue.map((fu) => (
            <FollowUpCard key={fu.id} {...cardProps(fu)} />
          ))}
        </Section>
      )}

      {dueToday.length > 0 && (
        <Section title="Due Today" count={dueToday.length} defaultOpen>
          {dueToday.map((fu) => (
            <FollowUpCard key={fu.id} {...cardProps(fu)} />
          ))}
        </Section>
      )}

      {upcoming.length > 0 && (
        <Section title="Next 7 Days" count={upcoming.length} defaultOpen={false}>
          {upcoming.map((fu) => (
            <FollowUpCard key={fu.id} {...cardProps(fu)} />
          ))}
        </Section>
      )}

      {followUps.length > open.length && (
        <p className="text-center text-[12px] text-fg-subtle mt-4 pb-2">
          {followUps.length - open.length} completed follow-up{followUps.length - open.length !== 1 ? "s" : ""} hidden
        </p>
      )}

      {outcomeTarget && (
        <OutcomeSheet
          followUp={outcomeTarget}
          onClose={() => setOutcomeTarget(null)}
          onSave={handleOutcomeSave}
        />
      )}
    </div>
  );
}
