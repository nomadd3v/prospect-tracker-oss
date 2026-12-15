// Per-surface toggle between "all records" and "active list only", persisted by storage key.
import { useEffect, useMemo, useState } from "react";
import type { DbRecord } from "../types/prospect";
import { useProspects } from "../store/ProspectStore";

export type ScopeViewMode = "all" | "scope";

interface ScopeView {
  mode: ScopeViewMode;
  setMode: (m: ScopeViewMode) => void;
  records: DbRecord[];
  hasActiveList: boolean;
  activeListName: string | null;
  allCount: number;
  scopeCount: number;
}

/**
 * Local view-mode toggle for surfaces that compare scope vs corpus
 * (Analytics, Settings export). Unlike `useScopedRecords`, this does NOT mutate
 * the global activeListId — picking "all" here does not deactivate the list
 * for other surfaces. Mode persists per-surface via storageKey.
 *
 * Falls back to "all" automatically when no list is active.
 */
export function useScopeView(storageKey: string): ScopeView {
  const { dbRecords, activeListId, lists } = useProspects();

  const initial = (): ScopeViewMode => {
    if (typeof window === "undefined") return "all";
    const v = window.localStorage.getItem(storageKey);
    return v === "scope" ? "scope" : "all";
  };
  const [mode, setMode] = useState<ScopeViewMode>(initial);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(storageKey, mode);
  }, [storageKey, mode]);

  // Auto-fallback to "all" when no list is active so the surface never breaks
  const hasActiveList = activeListId !== null;
  const effectiveMode: ScopeViewMode = hasActiveList ? mode : "all";

  const activeListName = useMemo(() => {
    if (!activeListId) return null;
    return lists.find((l) => l.id === activeListId)?.name ?? null;
  }, [activeListId, lists]);

  const scopeCount = useMemo(() => {
    if (!activeListId) return 0;
    return dbRecords.filter((r) => r.listIds?.includes(activeListId)).length;
  }, [dbRecords, activeListId]);

  const records = useMemo(() => {
    if (effectiveMode === "all" || !activeListId) return dbRecords;
    return dbRecords.filter((r) => r.listIds?.includes(activeListId));
  }, [dbRecords, activeListId, effectiveMode]);

  return {
    mode: effectiveMode,
    setMode,
    records,
    hasActiveList,
    activeListName,
    allCount: dbRecords.length,
    scopeCount,
  };
}
