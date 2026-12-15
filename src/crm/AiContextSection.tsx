// AiContextSection — collapsed section in RecordDetail showing persisted AI notes.
// On mount fetches count only (cheap HEAD query). Expands to load full notes.

import { useState, useEffect, useCallback } from "react";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { db, rowToAiNote } from "../lib/supabase";
import { isSupabaseEnabled } from "../lib/supabase";
import type { AiNoteRow } from "../types/prospect";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function relativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface Props {
  recordId: string;
  recordName: string;
}

/** Collapsible AI research notes for a database record. */
export default function AiContextSection({ recordId, recordName }: Props) {
  const [count, setCount] = useState<number | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [notes, setNotes] = useState<AiNoteRow[]>([]);
  const [isLoadingNotes, setIsLoadingNotes] = useState(false);

  // Fetch count on mount (cheap HEAD query)
  useEffect(() => {
    if (!isSupabaseEnabled()) return;
    db.aiNotes.countByRecord(recordId).then((n) => setCount(n ?? 0));
  }, [recordId]);

  const loadNotes = useCallback(async () => {
    if (!isSupabaseEnabled()) return;
    setIsLoadingNotes(true);
    const rows = await db.aiNotes.fetchByRecord(recordId);
    if (rows) setNotes(rows.map(rowToAiNote));
    setIsLoadingNotes(false);
  }, [recordId]);

  const handleToggle = useCallback(() => {
    const next = !isOpen;
    setIsOpen(next);
    if (next && notes.length === 0) loadNotes();
  }, [isOpen, notes.length, loadNotes]);

  const handleDelete = useCallback(async (noteId: string) => {
    if (!window.confirm("Delete this AI note?")) return;
    await db.aiNotes.delete(noteId);
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
    setCount((prev) => (prev !== null ? Math.max(0, prev - 1) : null));
  }, []);

  if (!isSupabaseEnabled()) return null;

  const label = count === null
    ? "AI context"
    : count === 0
      ? "AI context · none"
      : `AI context · ${count}`;

  return (
    <div className="border-t border-line pt-2 mt-1">
      <button
        onClick={handleToggle}
        className="flex items-center gap-1.5 w-full text-left text-[11px] text-fg-subtle hover:text-fg-2 transition-colors select-none"
      >
        {isOpen
          ? <ChevronUp size={13} className="shrink-0" />
          : <ChevronDown size={13} className="shrink-0" />}
        <span className="font-medium uppercase tracking-wider">{label}</span>
      </button>

      {isOpen && (
        <div className="mt-2 space-y-2">
          {isLoadingNotes && (
            <div className="text-[11px] text-fg-subtle italic">Loading…</div>
          )}
          {!isLoadingNotes && notes.length === 0 && (
            <div className="text-[11px] text-fg-subtle italic">
              No AI notes yet for {recordName}. Ask the assistant about this record to generate notes.
            </div>
          )}
          {notes.map((n) => (
            <div key={n.id} className="bg-page border border-line rounded-lg p-2.5 group">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] text-fg-subtle">{relativeTime(n.createdAt)}</span>
                <button
                  onClick={() => handleDelete(n.id)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity text-fg-subtle hover:text-danger-fg"
                  title="Delete note"
                >
                  <Trash2 size={11} />
                </button>
              </div>
              <p className="text-[12px] text-fg-2 mt-1 whitespace-pre-wrap leading-relaxed">{n.note}</p>
              {n.question && (
                <p className="text-[10px] text-fg-subtle mt-1.5 italic">
                  Q: {n.question}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
