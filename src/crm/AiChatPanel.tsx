// Stealth AI chat panel — right-side drawer mirroring LeadDetailDrawer.
// Single-turn: each question is independent. Scrollback is display-only.

import { useEffect, useRef, useState, useCallback } from "react";
import { useBackHandler } from "../hooks/useBackHandler";
import { ArrowLeft, Send, StopCircle, Download } from "lucide-react";
import { useToast } from "../components/ui/Toast";
import { askQuestion, appendAiNote, AskApiError } from "../lib/askApi";
import type { AskScope, ProposedAction, WebSearchSummary, PerRecordNote } from "../lib/askApi";
import { exportFile } from "../lib/exportFile";
import AiChatMessage, { SkeletonBubble } from "./AiChatMessage";
import { useActionDispatcher } from "./aiActions";
import { useProspects } from "../store/ProspectStore";
import { generateId } from "../lib/uuid";

// ---------------------------------------------------------------------------
// Types (exported for AiChatMessage)
// ---------------------------------------------------------------------------

export type ChatMessage =
  | { role: "user"; content: string; id: string }
  | {
      role: "assistant";
      content: string;
      sql?: string;
      rowCount?: number;
      sampleRows?: unknown[];
      proposedActions?: readonly ProposedAction[];
      webSearches?: readonly WebSearchSummary[];
      perRecordNotes?: readonly PerRecordNote[];
      question?: string;
      sessionId?: string;
      id: string;
    }
  | { role: "error"; content: string; id: string };

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const EMPTY_STATE_TEXT =
  "Ask anything about your prospects, leads, or canvass activity. All answers come from your own data.";

const ERROR_TOAST_MSG = "Couldn't answer that";

let msgSeq = 0;
function nextId(): string {
  return `msg-${++msgSeq}`;
}

function messagesToMarkdown(messages: ChatMessage[]): string {
  const lines: string[] = [`# AI Chat — ${new Date().toLocaleString()}`, ""];
  for (const m of messages) {
    if (m.role === "user") {
      lines.push(`## You`, "", m.content, "");
    } else if (m.role === "assistant") {
      lines.push(`## Claude`, "", m.content, "");
      if (m.sql) lines.push(`<details><summary>SQL</summary>`, "", "```sql", m.sql, "```", "</details>", "");
      if (m.webSearches && m.webSearches.length > 0) {
        lines.push(`**Web searches:**`);
        for (const s of m.webSearches) lines.push(`- "${s.query}"`);
        lines.push("");
      }
      if (m.perRecordNotes && m.perRecordNotes.length > 0) {
        lines.push(`**Per-record notes:**`);
        for (const n of m.perRecordNotes) lines.push(`- **${n.name}** — ${n.note}`);
        lines.push("");
      }
    } else {
      lines.push(`## Error`, "", m.content, "");
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Input area
// ---------------------------------------------------------------------------

function ChatInput({
  onSend,
  isLoading,
  onAbort,
  draft,
  setDraft,
  cooldownUntil,
}: {
  onSend: (q: string) => void;
  isLoading: boolean;
  onAbort: () => void;
  draft: string;
  setDraft: (v: string) => void;
  cooldownUntil: number;
}) {
  const [now, setNow] = useState(() => Date.now());

  // Tick once per second while a cooldown is active so the disabled state
  // releases automatically when the timer expires.
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  const cooldownRemaining = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const inCooldown = cooldownRemaining > 0;
  const canSend = !isLoading && !inCooldown && draft.trim().length > 0;

  const handleSend = useCallback(() => {
    if (!canSend) return;
    onSend(draft.trim());
    setDraft("");
  }, [canSend, draft, onSend, setDraft]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex-none border-t border-line bg-page px-4 pt-3" style={{ paddingBottom: "calc(var(--sab) + 0.75rem)" }}>
      <div className="flex items-end gap-2">
        <textarea
          className="flex-1 bg-surface border border-line rounded-xl px-3 py-2.5 text-[13px] text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/40 resize-none leading-relaxed"
          placeholder="Ask about your data…"
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isLoading}
          aria-label="Question"
        />
        {isLoading ? (
          <button
            onClick={onAbort}
            className="flex-none p-2.5 rounded-xl bg-danger-soft border border-danger/30 text-danger-fg hover:text-danger-fg hover:bg-danger/20 transition-colors"
            aria-label="Abort"
          >
            <StopCircle className="w-5 h-5" />
          </button>
        ) : (
          <button
            onClick={handleSend}
            disabled={!canSend}
            className="flex-none p-2.5 rounded-xl bg-accent-soft border border-accent/30 text-accent-fg hover:text-accent-fg hover:bg-accent/30 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            aria-label={inCooldown ? `Send (cooldown ${cooldownRemaining}s)` : "Send"}
          >
            <Send className="w-5 h-5" />
          </button>
        )}
      </div>
      <p className="text-[10px] text-fg-subtle mt-1.5 text-right">
        {inCooldown ? `Cooling down — ${cooldownRemaining}s` : "Cmd/Ctrl + Enter to send"}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export default function AiChatPanel({
  onClose,
  scope,
}: {
  onClose: () => void;
  scope?: AskScope;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [savedNoteIds, setSavedNoteIds] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState("");
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const cooldownTimerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();
  const dispatchAction = useActionDispatcher();
  const { activeListId, lists } = useProspects();

  useBackHandler(() => { onClose(); return true; });

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, isLoading]);

  useEffect(() => {
    return () => { if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current); };
  }, []);

  const handleAbort = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleAppendNote = useCallback(async (note: PerRecordNote, question: string, sessionId: string | null) => {
    const result = await appendAiNote({
      recordId: note.recordId,
      recordName: note.name,
      question,
      note: note.note,
      sessionId,
      webSearches: [],
    });
    if (result.ok) {
      setSavedNoteIds((prev) => new Set([...prev, note.recordId]));
      toast("success", `Saved note for ${note.name}`);
    } else {
      toast("error", `Failed to save note: ${result.error}`);
    }
  }, [toast]);

  const handleSend = useCallback(async (question: string) => {
    setMessages((prev) => [
      ...prev,
      { role: "user", content: question, id: nextId() },
    ]);
    setIsLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const activeList = activeListId
      ? { id: activeListId, name: lists.find((l) => l.id === activeListId)?.name ?? "" }
      : undefined;

    const sessionId = generateId();

    try {
      const result = await askQuestion(question, { scope, signal: controller.signal, activeList });
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: result.answer,
          sql: result.sql,
          rowCount: result.rowCount,
          sampleRows: result.sampleRows,
          proposedActions: result.proposedActions,
          webSearches: result.webSearches,
          perRecordNotes: result.perRecordNotes,
          question,
          sessionId,
          id: nextId(),
        },
      ]);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setMessages((prev) => [
          ...prev,
          { role: "error", content: "Request cancelled.", id: nextId() },
        ]);
      } else if (err instanceof AskApiError) {
        // Recoverable upstream throttle/quota — restore the rep's question,
        // surface a contextual toast, and (for 429) start a 30s cooldown.
        const friendly =
          err.code === "RATE_LIMIT"
            ? "AI is busy — try again in 30 seconds"
            : "AI quota exhausted — check Anthropic account";
        setMessages((prev) => [
          ...prev,
          { role: "error", content: friendly, id: nextId() },
        ]);
        setDraft(question);
        if (err.code === "RATE_LIMIT") {
          const until = Date.now() + 30_000;
          setCooldownUntil(until);
          if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
          cooldownTimerRef.current = window.setTimeout(() => {
            setCooldownUntil((curr) => (curr === until ? 0 : curr));
            cooldownTimerRef.current = null;
          }, 30_000);
        }
        toast("error", friendly);
      } else {
        const msg = err instanceof Error ? err.message : "Unknown error";
        setMessages((prev) => [
          ...prev,
          { role: "error", content: msg, id: nextId() },
        ]);
        toast("error", ERROR_TOAST_MSG);
      }
    } finally {
      setIsLoading(false);
      abortRef.current = null;
    }
  }, [toast, scope, activeListId, lists]);

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-40 bg-scrim" onClick={onClose} />

      {/* Drawer */}
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full sm:max-w-xl bg-surface border-l border-line animate-in slide-in-from-right overflow-hidden flex flex-col">
        {/* Header */}
        <div
          className="flex-none sticky top-0 bg-surface border-b border-line px-5 py-4 z-10"
          style={{ paddingTop: "calc(var(--sat) + 1rem)" }}
        >
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              aria-label="Back"
              className="text-fg-muted hover:text-fg shrink-0 -ml-1 p-1 rounded hover:bg-raised"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-[15px] font-semibold text-fg-strong flex-1">Chat</h2>
            <button
              onClick={async () => {
                if (messages.length === 0) return;
                const md = messagesToMarkdown(messages);
                const fname = `ai-chat-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
                const r = await exportFile(fname, md, "text/markdown");
                toast("success", `Transcript → ${r.location}`);
              }}
              disabled={messages.length === 0}
              aria-label="Export transcript"
              className="text-fg-muted hover:text-fg shrink-0 p-1 rounded hover:bg-raised disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <Download className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Message list */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-4 py-4 space-y-4"
        >
          {messages.length === 0 && !isLoading && (
            <p className="text-[12px] text-fg-subtle text-center leading-relaxed mt-8 px-4">
              {EMPTY_STATE_TEXT}
            </p>
          )}

          {messages.map((msg) => (
            <AiChatMessage
              key={msg.id}
              msg={msg}
              onAction={dispatchAction}
              savedRecordIds={savedNoteIds}
              onAppendNote={msg.role === "assistant" && msg.question
                ? (n: PerRecordNote) => handleAppendNote(n, msg.question!, msg.sessionId ?? null)
                : undefined}
            />
          ))}

          {isLoading && <SkeletonBubble />}
        </div>

        {/* Input */}
        <ChatInput
          onSend={handleSend}
          isLoading={isLoading}
          onAbort={handleAbort}
          draft={draft}
          setDraft={setDraft}
          cooldownUntil={cooldownUntil}
        />
      </div>
    </>
  );
}
