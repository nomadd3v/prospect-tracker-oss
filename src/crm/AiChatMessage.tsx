// Message bubble renderer for AiChatPanel.
// Handles user, assistant (with collapsible SQL + sample-row sections), and
// error variants via a discriminated-union type.

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import type { ChatMessage } from "./AiChatPanel";
import type { ProposedAction, WebSearchSummary, PerRecordNote } from "../lib/askApi";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // no-op
        }
      }}
      className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-fg-subtle hover:text-fg-2 hover:bg-raised transition-colors"
      aria-label="Copy answer"
    >
      {copied ? <><Check size={11} /> Copied</> : <><Copy size={11} /> Copy</>}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_SAMPLE_ROWS = 20;

// ---------------------------------------------------------------------------
// Sub-renderers
// ---------------------------------------------------------------------------

function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div
        className="max-w-[85%] bg-accent-soft border border-accent/30 rounded-2xl rounded-tr-sm px-4 py-2.5 text-[13px] text-fg whitespace-pre-wrap break-words select-text"
        style={{ WebkitUserSelect: "text", userSelect: "text", WebkitTouchCallout: "default" }}
      >
        {content}
      </div>
    </div>
  );
}

function ErrorBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] bg-danger-soft border border-danger/30 rounded-2xl rounded-tl-sm px-4 py-2.5 text-[12px] text-danger-fg whitespace-pre-wrap break-words">
        {content}
      </div>
    </div>
  );
}

function AssistantBubble({
  content,
  sql,
  rowCount,
  sampleRows,
  proposedActions,
  webSearches,
  perRecordNotes,
  savedRecordIds,
  onAction,
  onAppendNote,
}: {
  content: string;
  sql?: string;
  rowCount?: number;
  sampleRows?: unknown[];
  proposedActions?: readonly ProposedAction[];
  webSearches?: readonly WebSearchSummary[];
  perRecordNotes?: readonly PerRecordNote[];
  savedRecordIds?: ReadonlySet<string>;
  onAction?: (action: ProposedAction) => void;
  onAppendNote?: (n: PerRecordNote) => void;
}) {
  const displayRows = sampleRows?.slice(0, MAX_SAMPLE_ROWS) ?? [];

  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] space-y-2">
        {/* Answer prose */}
        <div
          className="bg-raised border border-line-strong rounded-2xl rounded-tl-sm px-4 py-3 text-[13px] text-fg whitespace-pre-wrap break-words leading-relaxed select-text"
          style={{ WebkitUserSelect: "text", userSelect: "text", WebkitTouchCallout: "default" }}
        >
          {content}
        </div>

        {/* Copy */}
        <div className="flex justify-start -mt-1">
          <CopyButton text={content} />
        </div>

        {/* Proposed action buttons */}
        {proposedActions && proposedActions.length > 0 && onAction && (
          <div className="mt-3 space-y-2">
            {proposedActions.map((a, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onAction(a)}
                className="block w-full text-left px-3 py-2 rounded-md border border-accent/30 bg-accent-soft hover:bg-accent/10 transition-colors"
              >
                <div className="text-[13px] font-medium text-accent-fg">{a.label}</div>
                <div className="text-[11px] text-fg-subtle mt-0.5">{a.type}</div>
              </button>
            ))}
          </div>
        )}

        {/* SQL accordion */}
        {sql && (
          <details className="bg-page border border-line rounded-lg overflow-hidden">
            <summary className="px-3 py-2 text-[11px] text-fg-subtle cursor-pointer hover:text-fg-muted select-none list-none flex items-center gap-1.5">
              <span className="font-mono text-accent-fg">SQL</span>
              <span className="text-fg-subtle">— tap to expand</span>
            </summary>
            <pre className="px-3 pb-3 text-[11px] text-fg-muted font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed">
              {sql}
            </pre>
          </details>
        )}

        {/* Sample rows accordion */}
        {typeof rowCount === "number" && (
          <details className="bg-page border border-line rounded-lg overflow-hidden">
            <summary className="px-3 py-2 text-[11px] text-fg-subtle cursor-pointer hover:text-fg-muted select-none list-none flex items-center gap-1.5">
              <span>{rowCount} row{rowCount !== 1 ? "s" : ""}</span>
              {displayRows.length > 0 && (
                <span className="text-fg-subtle">— tap to see sample</span>
              )}
            </summary>
            {displayRows.length > 0 && (
              <pre className="px-3 pb-3 text-[11px] text-fg-muted font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed">
                {JSON.stringify(displayRows, null, 2)}
              </pre>
            )}
          </details>
        )}

        {/* Web searches accordion */}
        {webSearches && webSearches.length > 0 && (
          <details className="bg-page border border-line rounded-lg overflow-hidden">
            <summary className="px-3 py-2 text-[11px] text-fg-subtle cursor-pointer hover:text-fg-muted select-none list-none flex items-center gap-1.5">
              <span>{webSearches.length} web search{webSearches.length !== 1 ? "es" : ""}</span>
              <span className="text-fg-subtle">— tap to see queries</span>
            </summary>
            <ul className="px-3 pb-3 text-[11px] text-fg-muted leading-relaxed space-y-1">
              {webSearches.map((s, i) => (
                <li key={i} className="font-mono">"{s.query}"</li>
              ))}
            </ul>
          </details>
        )}

        {/* Per-record note cards */}
        {perRecordNotes && perRecordNotes.length > 0 && (
          <div className="space-y-2 pt-1">
            {perRecordNotes.map((n) => {
              const isSaved = savedRecordIds?.has(n.recordId) ?? false;
              return (
                <div key={n.recordId} className="bg-page border border-line rounded-lg p-3">
                  <div className="text-[13px] text-fg font-medium">{n.name}</div>
                  <div className="text-[12px] text-fg-muted mt-1 whitespace-pre-wrap">{n.note}</div>
                  <button
                    onClick={() => onAppendNote?.(n)}
                    disabled={isSaved || !onAppendNote}
                    className="mt-2 px-3 py-1.5 rounded bg-accent hover:bg-accent-strong disabled:bg-ok disabled:cursor-default text-[12px] text-accent-on transition-colors"
                  >
                    {isSaved ? "Saved" : `Append to ${n.name}`}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function SkeletonBubble() {
  return (
    <div className="flex justify-start">
      <div className="bg-raised border border-line-strong rounded-2xl rounded-tl-sm px-4 py-3 space-y-2 w-48">
        <div className="h-2.5 bg-hover rounded animate-pulse w-full" />
        <div className="h-2.5 bg-hover rounded animate-pulse w-4/5" />
        <div className="h-2.5 bg-hover rounded animate-pulse w-3/5" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export { SkeletonBubble };

/** One chat message: user bubble or assistant answer with SQL, rows, notes and proposed actions. */
export default function AiChatMessage({
  msg,
  onAction,
  savedRecordIds,
  onAppendNote,
}: {
  msg: ChatMessage;
  onAction?: (action: ProposedAction) => void;
  savedRecordIds?: ReadonlySet<string>;
  onAppendNote?: (n: PerRecordNote) => void;
}) {
  if (msg.role === "user") return <UserBubble content={msg.content} />;
  if (msg.role === "error") return <ErrorBubble content={msg.content} />;
  return (
    <AssistantBubble
      content={msg.content}
      sql={msg.sql}
      rowCount={msg.rowCount}
      sampleRows={msg.sampleRows}
      proposedActions={msg.proposedActions}
      webSearches={msg.webSearches}
      perRecordNotes={msg.perRecordNotes}
      savedRecordIds={savedRecordIds}
      onAction={onAction}
      onAppendNote={onAppendNote}
    />
  );
}
