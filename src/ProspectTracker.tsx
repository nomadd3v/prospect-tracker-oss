// App shell: tab navigation, header/sidebar chrome and the active tab, driven by the surface registry.
import { useState, useEffect, useCallback, useRef } from "react";
import { useBackHandler } from "./hooks/useBackHandler";
import { useFollowUpNotification } from "./hooks/useFollowUpNotification";
import { useAppBadge } from "./hooks/useAppBadge";
import { Target, Menu, X } from "lucide-react";
import { useProspects } from "./store/ProspectStore";
import { useToast } from "./components/ui/Toast";
import ThemePicker from "./components/ThemePicker";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { setStorageQuotaHandler } from "./lib/storage";
import { logUsage } from "./lib/usageLog";
import AiChatPanel from "./crm/AiChatPanel";
import type { AskScope } from "./lib/askApi";
import SyncDot from "./components/SyncDot";
import { localTodayStr } from "./lib/date";
import { useFeature } from "./hooks/useFeature";
import surfaceConfig from "@surface";

// ---------------------------------------------------------------------------
// Tab definitions — sourced from the build-time surface registry
// (field or desk, chosen by VITE_SURFACE).
// ---------------------------------------------------------------------------

const TAB_KEYS = new Set(surfaceConfig.tabs.map((t) => t.key));

// AskScope is a fixed API contract :
// every field tab key is one of its 7 values, but desk's "inbox" key is not.
// Map unknown tab keys to "database" (the desk admin-review default) instead
// of widening AskScope. For field this is a no-op — every field tab key is
// already a valid AskScope.
const ASK_SCOPES = new Set<AskScope>([
  "canvass",
  "leads",
  "today",
  "database",
  "route",
  "analytics",
  "settings",
]);
function resolveAskScope(tab: string): AskScope {
  return (ASK_SCOPES.has(tab as AskScope) ? tab : "database") as AskScope;
}

// ---------------------------------------------------------------------------
// ProspectTracker — CRM Shell
// ---------------------------------------------------------------------------

/** App shell: renders the active surface's tabs with tab-bar or sidebar chrome. */
export default function ProspectTracker() {
  const [activeTab, setActiveTab] = useState<string>(surfaceConfig.defaultTab);
  const [tabHistory, setTabHistory] = useState<string[]>([]);
  const [showAiChat, setShowAiChat] = useState(false);
  const aiChatEnabled = useFeature("ai_chat");

  const navigateTo = useCallback((tab: string) => {
    if (!TAB_KEYS.has(tab)) {
      // Cross-tab navigation to a tab that doesn't exist on the active
      // surface (e.g. CanvassTab navigating to a tab field doesn't carry) —
      // no-op rather than crash.
      console.warn(`[ProspectTracker] navigateTo: unknown tab "${tab}" for surface "${surfaceConfig.name}"`);
      return;
    }
    setTabHistory((prev) => [...prev, activeTab]);
    setActiveTab(tab);
    logUsage("tab", tab); // usage telemetry
  }, [activeTab]);

  // Log the initial tab once on mount (not reached via navigateTo).
  useEffect(() => {
    logUsage("tab", surfaceConfig.defaultTab);
  }, []);

  useBackHandler(() => {
    if (tabHistory.length > 0) {
      setActiveTab(tabHistory[tabHistory.length - 1]);
      setTabHistory((h) => h.slice(0, -1));
      return true;
    }
    return false;
  });
  const { leads, canvassStops, followUps } = useProspects();
  const { toast } = useToast();
  
  // Surface localStorage quota exhaustion to the rep so silent write loss is
  // visible. Wired once on mount; cleared on unmount to avoid stale closures.
  useEffect(() => {
    setStorageQuotaHandler(() => {
      toast("error", "Storage full — old location data trimmed; some queued writes may be lost");
    });
    return () => {
      setStorageQuotaHandler(() => {});
    };
  }, [toast]);

  // Quick stats for tab badges
  const activeLeads = leads.filter((l) => l.stage !== "won" && l.stage !== "lost").length;
  const today = localTodayStr();
  const todayStops = canvassStops.filter((s) => s.date === today).length;
  const overdueFollowUps = leads.filter(
    (l) => l.followUpDate && l.followUpDate < today && l.followUps.some((fu) => !fu.completed)
  ).length;

  // Account follow-up notification counts
  const acctOverdue = followUps.filter((fu) => !fu.completed && fu.date < today).length;
  const acctDueToday = followUps.filter((fu) => !fu.completed && fu.date === today).length;
  useFollowUpNotification(acctOverdue, acctDueToday);
  useAppBadge(acctOverdue);

  // Desk sidebar below md (<768px): the rail becomes an off-canvas drawer opened
  // from the top bar's menu button. Overlay + Esc + backdrop close it, Tab is trapped.
  const [navOpen, setNavOpen] = useState(false);
  const isNarrow = useMediaQuery("(max-width: 767px)");
  const drawerRef = useRef<HTMLElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const drawerActive = isNarrow && navOpen;
  useEffect(() => {
    if (!drawerActive) return;
    const drawer = drawerRef.current;
    const focusables = () =>
      Array.from(drawer?.querySelectorAll<HTMLElement>("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])") ?? []);
    focusables()[0]?.focus();
    const opener = menuBtnRef.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setNavOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const f = focusables();
      if (f.length === 0) return;
      const first = f[0];
      const last = f[f.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !drawer?.contains(active))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !drawer?.contains(active))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [drawerActive]);

  // Desk sidebar shell. "tabs" chrome
  // (field) falls through to the top-tab-bar
  // layout below, untouched.
  if (surfaceConfig.chrome === "sidebar") {
    const activeTabConfig = surfaceConfig.tabs.find((tab) => tab.key === activeTab);
    return (
      <div className="h-full flex" style={{ paddingTop: "var(--sat)" }}>
        {/* Drawer backdrop (<md only) */}
        {drawerActive && (
          <div className="md:hidden fixed inset-0 z-40 bg-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" data-testid="nav-backdrop" />
        )}
        {/* Sidebar: static rail at md+, off-canvas drawer below */}
        <aside
          ref={drawerRef}
          id="desk-nav"
          data-chrome="rail"
          aria-label="Main navigation"
          {...(drawerActive ? { role: "dialog", "aria-modal": true } : {})}
          inert={isNarrow && !navOpen}
          className={`chrome w-[220px] shrink-0 bg-surface border-r border-line flex flex-col max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-[272px] max-md:max-w-[85vw] max-md:pt-[var(--sat)] max-md:shadow-2xl max-md:transition-transform max-md:duration-200 ${
            navOpen ? "max-md:translate-x-0" : "max-md:-translate-x-full"
          }`}
        >
          <div className="flex items-center gap-2.5 px-4 py-4">
            <div className="w-8 h-8 rounded-lg bg-accent-soft flex items-center justify-center shrink-0">
              <Target className="w-4 h-4 text-accent-fg" />
            </div>
            <div>
              <h1 className="text-[13px] font-bold text-fg-strong leading-tight">BuildBridge Prospects</h1>
              <p className="text-[10px] text-fg-subtle">Admin Console</p>
            </div>
            <button
              type="button"
              onClick={() => setNavOpen(false)}
              className="md:hidden ml-auto p-2 -mr-1 rounded-lg text-fg-muted hover:text-fg hover:bg-raised"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex-1 flex flex-col gap-0.5 px-2 overflow-y-auto">
            {surfaceConfig.tabs.map((tab) => {
              const active = activeTab === tab.key;
              // Same badge counts the top tab bar's header pills show — only
              // "leads" has an obviously-matching one (overdue follow-ups).
              const badge = tab.key === "leads" && overdueFollowUps > 0 ? overdueFollowUps : null;
              return (
                <button
                  key={tab.key}
                  onClick={() => { navigateTo(tab.key); setNavOpen(false); }}
                  data-nav="rail"
                  data-active={active}
                  className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12.5px] font-medium text-left transition-colors ${
                    active
                      ? "bg-accent-soft text-fg-strong"
                      : "text-fg-muted hover:text-fg hover:bg-raised"
                  }`}
                >
                  <tab.icon className="w-[15px] h-[15px] shrink-0" />
                  <span className="flex-1 truncate">{tab.label}</span>
                  {badge !== null && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-danger-soft text-danger-fg">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* SyncDot alone carries sync state — a static text label here could
              contradict it (it could read "Synced" while offline/pending/failed). */}
          <div className="px-3 py-3 border-t border-line flex items-center justify-between gap-2">
            <SyncDot />
            <div className="md:hidden"><ThemePicker /></div>
          </div>
        </aside>

        {/* Main */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <header className="flex items-center justify-between gap-2 md:gap-3 px-3 md:px-6 py-3 md:py-3.5 border-b border-line">
            <div className="flex items-center gap-2 md:gap-3 min-w-0">
              <button
                ref={menuBtnRef}
                type="button"
                onClick={() => setNavOpen(true)}
                className="md:hidden shrink-0 w-9 h-9 rounded-lg flex items-center justify-center text-fg-2 bg-raised hover:bg-hover"
                aria-label="Open menu"
                aria-expanded={drawerActive}
                aria-controls="desk-nav"
              >
                <Menu className="w-4 h-4" />
              </button>
              <h2 className="text-[16px] font-bold text-fg-strong truncate">{activeTabConfig?.label}</h2>
              {/* Same quick badges the tabs chrome shows in its header (so the
                  active-leads count is visible on desk too).
                  todayStops is intentionally absent — Today is field-only. */}
              {activeLeads > 0 && (
                <span className="text-[11px] text-accent-fg bg-accent-soft border border-accent/20 px-2 md:px-2.5 py-1 rounded-full font-medium whitespace-nowrap shrink-0">
                  {activeLeads} active lead{activeLeads !== 1 ? "s" : ""}
                </span>
              )}
              {overdueFollowUps > 0 && (
                <span className="hidden sm:inline text-[11px] text-danger-fg bg-danger-soft border border-danger/20 px-2.5 py-1 rounded-full font-medium whitespace-nowrap">
                  {overdueFollowUps} overdue
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {aiChatEnabled && <button
                type="button"
                onClick={() => { logUsage("action", "ai_chat", { scope: activeTab }); setShowAiChat(true); }}
                className="w-9 h-9 rounded-lg bg-accent-soft flex items-center justify-center hover:bg-accent/30 transition-colors"
                aria-label="Ask AI"
              >
                <Target className="w-4 h-4 text-accent-fg" />
              </button>}
              <div className="hidden md:block"><ThemePicker /></div>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto p-3 md:p-6" style={{ paddingBottom: "var(--sab)" }}>
            {activeTabConfig?.render({ navigateTo })}
          </div>
        </div>

        {showAiChat && (
          <AiChatPanel scope={resolveAskScope(activeTab)} onClose={() => setShowAiChat(false)} />
        )}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div
        className="chrome border-b border-line bg-page"
        style={{ paddingTop: "var(--sat)" }}
      >
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-0">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <div className="flex items-center gap-3">
              {aiChatEnabled ? <button
                type="button"
                onClick={() => { logUsage("action", "ai_chat", { scope: activeTab }); setShowAiChat(true); }}
                className="w-9 h-9 rounded-lg bg-accent-soft flex items-center justify-center hover:bg-accent/30 transition-colors"
                aria-label="Ask AI"
              >
                <Target className="w-5 h-5 text-accent-fg" />
              </button> : (
                <div className="w-9 h-9 rounded-lg bg-accent-soft flex items-center justify-center" aria-hidden="true">
                  <Target className="w-5 h-5 text-accent-fg" />
                </div>
              )}
              <div>
                <h1 className="text-[17px] font-bold text-fg-strong">BuildBridge Prospects</h1>
                <p className="text-[11px] text-fg-subtle">Walk-ins, fixes, quotes</p>
              </div>
            </div>

            {/* Quick badges — hidden on mobile to avoid overflow */}
            <div className="flex items-center gap-3">
              <div className="hidden sm:flex items-center gap-3">
                {activeLeads > 0 && (
                  <span className="text-[11px] text-accent-fg bg-accent-soft border border-accent/20 px-2.5 py-1 rounded-full font-medium">
                    {activeLeads} active lead{activeLeads !== 1 ? "s" : ""}
                  </span>
                )}
                {todayStops > 0 && (
                  <span className="text-[11px] text-ok-fg bg-ok-soft border border-ok/20 px-2.5 py-1 rounded-full font-medium">
                    {todayStops} stop{todayStops !== 1 ? "s" : ""} today
                  </span>
                )}
                {overdueFollowUps > 0 && (
                  <span className="text-[11px] text-danger-fg bg-danger-soft border border-danger/20 px-2.5 py-1 rounded-full font-medium">
                    {overdueFollowUps} overdue
                  </span>
                )}
              </div>
              <SyncDot />
              <ThemePicker />
            </div>
          </div>

          {/* Tab bar — icon-only on mobile, icon+label on sm+ */}
          <div className="flex gap-0.5">
            {surfaceConfig.tabs.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  onClick={() => navigateTo(tab.key)}
                  aria-label={tab.label}
                  data-nav="tab"
                  data-active={active}
                  className={`flex items-center justify-center gap-2 flex-1 sm:flex-none px-3 sm:px-4 py-2.5 text-[12px] font-medium rounded-t-md transition-colors ${
                    active
                      ? "bg-surface text-fg-strong border-t border-x border-line"
                      : "text-fg-subtle hover:text-fg-2 hover:bg-surface/50"
                  }`}
                >
                  <tab.icon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tab content */}
      <div
        className="flex-1 overflow-y-auto"
        style={{ paddingBottom: "var(--sab)" }}
      >
        {surfaceConfig.tabs.find((tab) => tab.key === activeTab)?.render({ navigateTo })}
      </div>

      {/* Field's tab keys are all valid AskScope values, so resolveAskScope
          is a no-op here; it exists to give desk's "inbox" key (not an
          AskScope) a sensible fallback instead of widening AskScope, which
          is a fixed API contract. See resolveAskScope above. */}
      {showAiChat && <AiChatPanel scope={resolveAskScope(activeTab)} onClose={() => setShowAiChat(false)} />}
    </div>
  );
}
