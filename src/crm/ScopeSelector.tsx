// ScopeSelector — list scope pill bar for the Database browse view.
// Renders "All records" + one pill per list. Active pill is highlighted.
// Inline create via text input (window.prompt doesn't work in Capacitor WebView);
// delete is two-click confirm (arm then confirm) for the same reason.

import { useMemo, useRef, useState } from "react";
import { Plus, Trash2, Check, X } from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { generateId } from "../lib/uuid";

/** Switches between the personal and team data scope. */
export default function ScopeSelector({ large = false }: { large?: boolean }) {
  const { dbRecords, lists, activeListId, upsertList, deleteList, setActiveList } = useProspects();
  const [creatingName, setCreatingName] = useState<string | null>(null);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Count of records per list — computed once per render from current dbRecords
  const listSizes = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of dbRecords) {
      for (const lid of r.listIds ?? []) {
        map.set(lid, (map.get(lid) ?? 0) + 1);
      }
    }
    return map;
  }, [dbRecords]);

  const activeCount = activeListId ? (listSizes.get(activeListId) ?? 0) : dbRecords.length;

  function commitCreate() {
    // Read from the DOM directly — Android IME emoji composition doesn't always
    // flush to React state before Enter fires, leaving creatingName stale/empty.
    const raw = inputRef.current?.value ?? creatingName ?? "";
    const name = raw.trim();
    if (!name) {
      setCreatingName(null);
      return;
    }
    const now = new Date().toISOString();
    upsertList({ id: generateId(), name, createdAt: now, updatedAt: now });
    setCreatingName(null);
  }

  function handleDeleteActive() {
    if (!activeListId) return;
    if (!deleteArmed) {
      setDeleteArmed(true);
      return;
    }
    deleteList(activeListId);
    setDeleteArmed(false);
  }

  if (large) {
    return (
      <div className="py-1">
        {/* All records row */}
        <button
          onClick={() => setActiveList(null)}
          className={`w-full flex items-center justify-between px-5 min-h-[52px] text-left transition-colors ${
            activeListId === null
              ? "bg-accent-soft text-accent-fg"
              : "text-fg-2 active:bg-raised"
          }`}
        >
          <span className="text-[15px] font-medium">All Records</span>
          <span className="text-sm text-fg-subtle">{dbRecords.length}</span>
        </button>

        {/* One row per list */}
        {lists.map((l) => {
          const isActive = activeListId === l.id;
          const size = listSizes.get(l.id) ?? 0;
          return (
            <button
              key={l.id}
              onClick={() => setActiveList(isActive ? null : l.id)}
              className={`w-full flex items-center justify-between px-5 min-h-[52px] text-left transition-colors ${
                isActive
                  ? "bg-accent-soft text-accent-fg"
                  : "text-fg-2 active:bg-raised"
              }`}
            >
              <span className="text-[15px] font-medium truncate pr-4">{l.name}</span>
              <span className="text-sm text-fg-subtle shrink-0">{size}</span>
            </button>
          );
        })}

        {/* Create + delete */}
        <div className="flex items-center gap-3 px-5 py-3 border-t border-line mt-1">
          {creatingName === null ? (
            <button
              onClick={() => setCreatingName("")}
              className="flex items-center gap-2 min-h-[44px] px-4 rounded-xl text-sm text-accent-fg border border-accent/30 bg-accent-soft active:bg-accent/20 transition-colors"
            >
              <Plus size={14} /> New List
            </button>
          ) : (
            <div className="flex items-center gap-2 flex-1">
              <input
                ref={inputRef}
                autoFocus
                value={creatingName}
                onChange={(e) => setCreatingName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Enter") commitCreate();
                  if (e.key === "Escape") setCreatingName(null);
                }}
                placeholder="List name"
                className="flex-1 px-3 py-2.5 rounded-xl text-sm bg-page border border-accent/40 text-fg placeholder:text-fg-subtle focus:outline-none"
              />
              <button onClick={commitCreate} className="p-2.5 rounded-xl text-ok-fg bg-ok-soft active:bg-ok/20" aria-label="Save list">
                <Check size={16} />
              </button>
              <button onClick={() => setCreatingName(null)} className="p-2.5 rounded-xl text-fg-subtle bg-raised" aria-label="Cancel">
                <X size={16} />
              </button>
            </div>
          )}
          {activeListId && creatingName === null && (
            <button
              onClick={handleDeleteActive}
              onBlur={() => setDeleteArmed(false)}
              className={`flex items-center gap-2 min-h-[44px] px-4 rounded-xl text-sm border transition-colors ${
                deleteArmed
                  ? "bg-danger-soft border-danger/60 text-danger-fg"
                  : "border-danger/20 text-danger-fg active:bg-danger/10"
              }`}
            >
              <Trash2 size={14} /> {deleteArmed ? "Confirm" : "Delete"}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 py-2">
      <span className="text-[11px] text-fg-subtle font-medium mr-0.5 shrink-0">Scope:</span>

      {/* All records pill */}
      <button
        onClick={() => setActiveList(null)}
        className={`px-2.5 py-1 rounded-full text-[12px] font-medium transition-colors ${
          activeListId === null
            ? "bg-accent text-accent-on"
            : "bg-surface border border-line text-fg-muted hover:text-fg hover:border-accent/40"
        }`}
      >
        All ({dbRecords.length})
      </button>

      {/* One pill per list */}
      {lists.map((l) => {
        const isActive = activeListId === l.id;
        const size = listSizes.get(l.id) ?? 0;
        return (
          <button
            key={l.id}
            onClick={() => setActiveList(isActive ? null : l.id)}
            className={`px-2.5 py-1 rounded-full text-[12px] font-medium transition-colors ${
              isActive
                ? "bg-accent text-accent-on"
                : "bg-surface border border-line text-fg-muted hover:text-fg hover:border-accent/40"
            }`}
          >
            {l.name} ({size})
          </button>
        );
      })}

      {/* Create list — inline input (window.prompt doesn't work in Capacitor WebView) */}
      {creatingName === null ? (
        <button
          onClick={() => setCreatingName("")}
          title="New list"
          className="flex items-center gap-1 px-2 py-1 rounded-full text-[11px] text-fg-subtle border border-dashed border-line hover:text-accent-fg hover:border-accent/40 transition-colors"
        >
          <Plus size={11} /> New
        </button>
      ) : (
        <div className="flex items-center gap-1">
          <input
            ref={inputRef}
            autoFocus
            value={creatingName}
            onChange={(e) => setCreatingName(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") commitCreate();
              if (e.key === "Escape") setCreatingName(null);
            }}
            placeholder="List name"
            className="px-2 py-1 rounded-full text-[12px] bg-page border border-accent/40 text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent w-32"
          />
          <button
            onClick={commitCreate}
            className="p-1 rounded-full text-ok-fg hover:bg-ok/10"
            aria-label="Save list"
          >
            <Check size={12} />
          </button>
          <button
            onClick={() => setCreatingName(null)}
            className="p-1 rounded-full text-fg-subtle hover:bg-raised"
            aria-label="Cancel"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* Delete active list — two-click confirm (window.confirm doesn't work in Capacitor WebView) */}
      {activeListId && (
        <button
          onClick={handleDeleteActive}
          onBlur={() => setDeleteArmed(false)}
          title={`Delete this list (${activeCount} records)`}
          className={`flex items-center gap-1 px-2 py-1 rounded-full text-[11px] border border-dashed transition-colors ${
            deleteArmed
              ? "bg-danger-soft border-danger/60 text-danger-fg"
              : "border-danger/20 text-danger-fg hover:text-danger-fg hover:border-danger/40"
          }`}
        >
          <Trash2 size={11} /> {deleteArmed ? "Tap to confirm" : ""}
        </button>
      )}
    </div>
  );
}
