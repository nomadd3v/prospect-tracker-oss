// Analytics tab: pipeline and canvass statistics, charts and mileage history.
import { useMemo, useState } from "react";
import {
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip,
  Cell,
} from "recharts";
import {
  BarChart3,
  TrendingUp,
  DollarSign,
  Trophy,
  Target,
  Percent,
  Users,
  MapPin,
  ShieldCheck,
  Clock,
  AlertCircle,
  Download,
  FileDown,
  DatabaseBackup,
  Layers,
  Zap,
} from "lucide-react";
import { useProspects } from "../store/ProspectStore";
import { useScopeView } from "../hooks/useScopeView";
import ScopePillSelector from "../components/ui/ScopePillSelector";
import { exportFile } from "../lib/exportFile";
import { localDateStr, localTodayStr } from "../lib/date";
import MileagePanel from "./MileagePanel";
import AutoQueuePanel from "./AutoQueuePanel";
import type {
  Stage,
  DbRecord,
  FollowUp,
} from "../types/prospect";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STAGE_ORDER: Stage[] = ["new", "visited", "fixes", "interested", "quoted", "won"];
const STAGE_LABELS: Record<Stage, string> = {
  new: "New",
  visited: "Visited",
  fixes: "Fixes Given",
  interested: "Interested",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
};
const STAGE_COLORS: Record<Stage, string> = {
  new: "bg-accent",
  visited: "bg-alt",
  fixes: "bg-warn",
  interested: "bg-hot",
  quoted: "bg-hot",
  won: "bg-ok",
  lost: "bg-danger",
};
const STAGE_WEIGHTS: Record<Stage, number> = {
  new: 0.1,
  visited: 0.15,
  fixes: 0.25,
  interested: 0.5,
  quoted: 0.75,
  won: 1.0,
  lost: 0,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt$(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function pct(n: number, d: number): string {
  if (d === 0) return "0%";
  return `${((n / d) * 100).toFixed(1)}%`;
}

function today(): string {
  return localTodayStr();
}

function endOfWeek(): string {
  const d = new Date();
  d.setDate(d.getDate() + (7 - d.getDay()));
  return localDateStr(d);
}

function downloadFile(filename: string, content: string, type: string) {
  return exportFile(filename, content, type);
}

function toCsv(headers: string[], rows: string[][]): string {
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join("\n");
}

// ---------------------------------------------------------------------------
// Shared UI pieces
// ---------------------------------------------------------------------------

function SectionHeader({ icon: Icon, title }: { icon: React.ElementType; title: string }) {
  return (
    <div className="flex items-center gap-2 mb-4">
      <div className="w-7 h-7 rounded-lg bg-accent-soft flex items-center justify-center">
        <Icon className="w-3.5 h-3.5 text-accent-fg" />
      </div>
      <h3 className="text-sm font-semibold text-fg-strong">{title}</h3>
    </div>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`bg-surface border border-line rounded-lg p-5 ${className}`}>
      {children}
    </div>
  );
}

function ProgressBar({ value, max, color = "bg-accent" }: { value: number; max: number; color?: string }) {
  const w = max === 0 ? 0 : Math.min(100, (value / max) * 100);
  return (
    <div className="h-2 w-full rounded-full bg-raised overflow-hidden">
      <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${w}%` }} />
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return <p className="text-sm text-fg-subtle italic py-4 text-center">{message}</p>;
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export default function AnalyticsTab() {
  const { leads, canvassStops, dayLogs } = useProspects();
  // Scope-aware view of dbRecords for territory/data-quality/backup.
  // Pill at top toggles between corpus and active list (auto-hides when no list).
  //
  const view = useScopeView("vpt.analytics.scopeView");
  const dbRecords = view.records;

  // ---- Computed data -------------------------------------------------------

  const pipeline = useMemo(() => {
    const active = leads.filter((l) => l.stage !== "won" && l.stage !== "lost");
    const won = leads.filter((l) => l.stage === "won");
    const lost = leads.filter((l) => l.stage === "lost");
    const totalValue = active.reduce((s, l) => s + l.value, 0);
    const wonRevenue = won.reduce((s, l) => s + l.value, 0);
    const mrr = won.reduce((s, l) => s + l.monthlyRecurring, 0);
    const avgDeal = active.length > 0 ? totalValue / active.length : 0;
    const winRate = won.length + lost.length > 0 ? (won.length / (won.length + lost.length)) * 100 : 0;
    return { active, won, lost, totalValue, wonRevenue, mrr, avgDeal, winRate };
  }, [leads]);

  const stageCounts = useMemo(() => {
    const counts: Record<Stage, number> = { new: 0, visited: 0, fixes: 0, interested: 0, quoted: 0, won: 0, lost: 0 };
    leads.forEach((l) => counts[l.stage]++);
    return counts;
  }, [leads]);

  const maxStageCount = useMemo(() => Math.max(1, ...STAGE_ORDER.map((s) => stageCounts[s])), [stageCounts]);

  const sourceBreakdown = useMemo(() => {
    const map = new Map<string, { count: number; value: number; won: number; closed: number }>();
    leads.forEach((l) => {
      const src = l.source || "Unknown";
      const cur = map.get(src) || { count: 0, value: 0, won: 0, closed: 0 };
      cur.count++;
      cur.value += l.value;
      if (l.stage === "won") cur.won++;
      if (l.stage === "won" || l.stage === "lost") cur.closed++;
      map.set(src, cur);
    });
    return [...map.entries()]
      .map(([source, d]) => ({
        source,
        ...d,
        convRate: d.closed > 0 ? (d.won / d.closed) * 100 : 0,
      }))
      .sort((a, b) => b.value - a.value);
  }, [leads]);

  const canvassPerf = useMemo(() => {
    const sorted = [...dayLogs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14).reverse();
    const totalStops = sorted.reduce((s, d) => s + d.stopsVisited, 0);
    const totalConv = sorted.reduce((s, d) => s + d.conversions, 0);
    const avgStops = sorted.length > 0 ? totalStops / sorted.length : 0;
    const convRate = totalStops > 0 ? (totalConv / totalStops) * 100 : 0;
    const maxStops = Math.max(1, ...sorted.map((d) => d.stopsVisited));
    return { days: sorted, totalStops, totalConv, avgStops, convRate, maxStops };
  }, [dayLogs]);

  const territory = useMemo(() => {
    const map = new Map<string, { total: number; worked: number; converted: number; scores: number[] }>();
    dbRecords.forEach((r) => {
      const area = r.area || "Unassigned";
      const cur = map.get(area) || { total: 0, worked: 0, converted: 0, scores: [] };
      cur.total++;
      if (r.status !== "unworked") cur.worked++;
      if (r.status === "converted" || r.status === "lead") cur.converted++;
      cur.scores.push(r.score);
      map.set(area, cur);
    });
    return [...map.entries()]
      .map(([area, d]) => ({
        area,
        ...d,
        workedPct: d.total > 0 ? (d.worked / d.total) * 100 : 0,
        convertedPct: d.total > 0 ? (d.converted / d.total) * 100 : 0,
        avgScore: d.scores.length > 0 ? d.scores.reduce((a, b) => a + b, 0) / d.scores.length : 0,
      }))
      .sort((a, b) => b.convertedPct - a.convertedPct);
  }, [dbRecords]);

  const dataQuality = useMemo(() => {
    if (dbRecords.length === 0) return null;
    const total = dbRecords.length;
    const has = (fn: (r: DbRecord) => boolean) => dbRecords.filter(fn).length;
    const metrics = [
      { label: "Phone", count: has((r) => !!(r.verifiedPhone || r.scrapedPhone)), color: "bg-accent" },
      { label: "Email", count: has((r) => !!(r.verifiedEmail || r.scrapedEmail)), color: "bg-alt" },
      { label: "Website", count: has((r) => !!r.website), color: "bg-info" },
      { label: "Contact Name", count: has((r) => !!(r.verifiedContactName || r.scrapedContactName)), color: "bg-ok" },
      { label: "Menu Link", count: has((r) => !!r.menuLink), color: "bg-warn" },
      { label: "Reviews", count: has((r) => r.reviews > 0), color: "bg-hot" },
    ];
    const overallScore = Math.round(
      metrics.reduce((s, m) => s + (m.count / total) * 100, 0) / metrics.length
    );
    return { metrics, total, overallScore };
  }, [dbRecords]);

  const followUpHealth = useMemo(() => {
    const now = today();
    const eow = endOfWeek();
    const allFollowUps: (FollowUp & { leadName: string })[] = [];
    leads.forEach((l) =>
      l.followUps.forEach((f) => {
        if (!f.completed) allFollowUps.push({ ...f, leadName: l.name });
      })
    );
    const overdue = allFollowUps.filter((f) => f.date < now);
    const dueToday = allFollowUps.filter((f) => f.date === now);
    const dueThisWeek = allFollowUps.filter((f) => f.date > now && f.date <= eow);
    return { total: allFollowUps.length, overdue, dueToday, dueThisWeek };
  }, [leads]);

  const forecast = useMemo(() => {
    const rows = STAGE_ORDER.map((stage) => {
      const stageLeads = leads.filter((l) => l.stage === stage);
      const totalVal = stageLeads.reduce((s, l) => s + l.value, 0);
      const weighted = totalVal * STAGE_WEIGHTS[stage];
      return { stage, count: stageLeads.length, totalVal, weighted };
    });
    const totalWeighted = rows.reduce((s, r) => s + r.weighted, 0);
    return { rows, totalWeighted };
  }, [leads]);

  // ---- Export handlers ------------------------------------------------------

  const exportLeadsCsv = () => {
    const headers = [
      "Name","Contact","Phone","Email","City","State","Stage","Priority",
      "Value","Monthly Recurring","Source","Type","Created",
    ];
    const rows = leads.map((l) => [
      l.name, l.contact, l.phone, l.email, l.city, l.state, l.stage, l.priority,
      String(l.value), String(l.monthlyRecurring), l.source, l.type,
      l.createdAt,
    ]);
    downloadFile("leads-export.csv", toCsv(headers, rows), "text/csv");
  };

  const exportDayLogsCsv = () => {
    const headers = ["Date", "Stops Visited", "Conversions", "No Answers", "Not Interested", "Come Back", "Notes"];
    const rows = dayLogs.map((d) => [
      d.date, String(d.stopsVisited), String(d.conversions), String(d.noAnswers),
      String(d.notInterested), String(d.comeBack), d.notes,
    ]);
    downloadFile("day-logs-export.csv", toCsv(headers, rows), "text/csv");
  };

  const exportFullBackup = () => {
    const payload = { leads, canvassStops, dbRecords, dayLogs, exportedAt: new Date().toISOString() };
    downloadFile("crm-full-backup.json", JSON.stringify(payload, null, 2), "application/json");
  };

  // ---- Sub-tab state --------------------------------------------------------

  const [analyticsTab, setAnalyticsTab] = useState<"pipeline" | "field" | "data">("pipeline");

  // ---- Render ---------------------------------------------------------------

  const isScoped = view.mode === "scope";
  const scopedSuffix = isScoped ? " (scoped)" : "";

  return (
    <div className="space-y-4">
      {/* Sub-tab pill selector */}
      <div className="flex gap-2">
        {(["pipeline", "field", "data"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setAnalyticsTab(t)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              analyticsTab === t
                ? "bg-accent text-accent-on"
                : "bg-surface text-fg-muted hover:text-fg border border-line"
            }`}
          >
            {t === "pipeline" ? "Pipeline" : t === "field" ? "Field" : "Data"}
          </button>
        ))}
      </div>

      {/* ── Pipeline tab ──────────────────────────────────────────────────── */}
      {analyticsTab === "pipeline" && (
        <div className="space-y-6">
          {/* KPI strip: 2-col grid on phones, horizontal scroll from sm */}
          <div className="grid grid-cols-2 gap-3 sm:flex sm:overflow-x-auto sm:pb-2 sm:-mx-1 sm:px-1 sm:snap-x scrollbar-hide">
            {[
              { icon: Target, label: "Active Leads", value: String(pipeline.active.length), color: "text-accent-fg" },
              { icon: DollarSign, label: "Pipeline Value", value: fmt$(pipeline.totalValue), color: "text-ok-fg" },
              { icon: Trophy, label: "Won Deals", value: `${pipeline.won.length} (${fmt$(pipeline.wonRevenue)})`, color: "text-ok-fg" },
              { icon: TrendingUp, label: "Monthly Recurring", value: fmt$(pipeline.mrr), color: "text-info-fg" },
              { icon: Layers, label: "Avg Deal Size", value: fmt$(pipeline.avgDeal), color: "text-alt-fg" },
              { icon: Percent, label: "Win Rate", value: `${pipeline.winRate.toFixed(1)}%`, color: "text-warn-fg" },
            ].map((card) => (
              <div key={card.label} className="min-w-0 sm:min-w-[140px] sm:flex-shrink-0 sm:snap-start bg-surface border border-line rounded-lg p-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-7 h-7 rounded-lg bg-accent-soft flex items-center justify-center">
                    <card.icon className={`w-3.5 h-3.5 ${card.color}`} />
                  </div>
                </div>
                <p className="text-[11px] text-fg-subtle uppercase tracking-wider mb-1">{card.label}</p>
                <p className="text-lg font-bold text-fg-strong truncate">{card.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Conversion Funnel */}
            <Card>
              <SectionHeader icon={BarChart3} title="Conversion Funnel" />
              {leads.length === 0 ? (
                <EmptyState message="No leads to display" />
              ) : (
                <div className="space-y-3">
                  {STAGE_ORDER.map((stage, i) => {
                    const count = stageCounts[stage];
                    const prevCount = i > 0 ? stageCounts[STAGE_ORDER[i - 1]] : 0;
                    const convPct = i > 0 && prevCount > 0 ? ((count / prevCount) * 100).toFixed(1) : null;
                    return (
                      <div key={stage}>
                        {convPct !== null && (
                          <div className="flex items-center gap-1 mb-1 ml-1">
                            <Zap className="w-3 h-3 text-fg-subtle" />
                            <span className="text-[10px] text-fg-subtle">{convPct}% conversion</span>
                          </div>
                        )}
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-fg-muted w-20 shrink-0">{STAGE_LABELS[stage]}</span>
                          <div className="flex-1 h-7 rounded bg-raised overflow-hidden relative">
                            <div
                              className={`h-full rounded ${STAGE_COLORS[stage]} transition-all`}
                              style={{ width: `${(count / maxStageCount) * 100}%` }}
                            />
                            <span className="absolute inset-0 flex items-center px-2 text-xs font-semibold text-fg-strong drop-shadow">
                              {count}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Revenue Forecast */}
            <Card>
              <SectionHeader icon={TrendingUp} title="Revenue Forecast (Weighted)" />
              {leads.length === 0 ? (
                <EmptyState message="No leads to forecast" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-fg-subtle border-b border-line">
                        <th className="text-left py-2 font-medium">Stage</th>
                        <th className="text-right py-2 font-medium">Deals</th>
                        <th className="text-right py-2 font-medium">Total Value</th>
                        <th className="text-right py-2 font-medium">Weight</th>
                        <th className="text-right py-2 font-medium">Weighted Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {forecast.rows.map((r) => (
                        <tr key={r.stage} className="border-b border-line/50 hover:bg-accent-soft/40">
                          <td className="py-2 text-fg-2">
                            <span className={`inline-block w-2 h-2 rounded-full ${STAGE_COLORS[r.stage]} mr-2`} />
                            {STAGE_LABELS[r.stage]}
                          </td>
                          <td className="py-2 text-right text-fg-muted">{r.count}</td>
                          <td className="py-2 text-right text-fg-2">{fmt$(r.totalVal)}</td>
                          <td className="py-2 text-right text-fg-subtle">{(STAGE_WEIGHTS[r.stage] * 100).toFixed(0)}%</td>
                          <td className="py-2 text-right text-fg-strong font-semibold">{fmt$(r.weighted)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-line">
                        <td colSpan={4} className="py-2 text-fg-muted font-medium">Total Weighted Pipeline</td>
                        <td className="py-2 text-right text-accent-fg font-bold text-sm">{fmt$(forecast.totalWeighted)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </Card>

            {/* Lead Sources */}
            <Card>
              <SectionHeader icon={Users} title="Lead Sources" />
              {sourceBreakdown.length === 0 ? (
                <EmptyState message="No lead data yet" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-fg-subtle border-b border-line">
                        <th className="text-left py-2 font-medium">Source</th>
                        <th className="text-right py-2 font-medium">Leads</th>
                        <th className="text-right py-2 font-medium">Value</th>
                        <th className="text-right py-2 font-medium">Conv. Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sourceBreakdown.map((s, i) => (
                        <tr
                          key={s.source}
                          className={`border-b border-line/50 hover:bg-accent-soft/40 ${
                            i === 0 ? "bg-accent-soft" : ""
                          }`}
                        >
                          <td className="py-2 text-fg-2">
                            {i === 0 && <span className="text-warn-fg mr-1">*</span>}
                            {s.source}
                          </td>
                          <td className="py-2 text-right text-fg-muted">{s.count}</td>
                          <td className="py-2 text-right text-fg-2">{fmt$(s.value)}</td>
                          <td className="py-2 text-right text-fg-muted">{s.convRate.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {/* Follow-Up Health */}
            <Card>
              <SectionHeader icon={Clock} title="Follow-Up Health" />
              {followUpHealth.total === 0 ? (
                <EmptyState message="No open follow-ups" />
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                    <div className="bg-page rounded-lg p-3 text-center">
                      <p className="text-lg font-bold text-fg-strong">{followUpHealth.total}</p>
                      <p className="text-[10px] text-fg-subtle uppercase">Open</p>
                    </div>
                    <div className="bg-page rounded-lg p-3 text-center border border-danger/20">
                      <p className="text-lg font-bold text-danger-fg">{followUpHealth.overdue.length}</p>
                      <p className="text-[10px] text-danger-fg uppercase">Overdue</p>
                    </div>
                    <div className="bg-page rounded-lg p-3 text-center border border-warn/20">
                      <p className="text-lg font-bold text-warn-fg">{followUpHealth.dueToday.length}</p>
                      <p className="text-[10px] text-warn-fg uppercase">Due Today</p>
                    </div>
                    <div className="bg-page rounded-lg p-3 text-center border border-ok/20">
                      <p className="text-lg font-bold text-ok-fg">{followUpHealth.dueThisWeek.length}</p>
                      <p className="text-[10px] text-ok-fg uppercase">This Week</p>
                    </div>
                  </div>

                  {followUpHealth.overdue.length > 0 && (
                    <div>
                      <p className="text-[11px] text-danger-fg font-medium mb-2 flex items-center gap-1">
                        <AlertCircle className="w-3 h-3" /> Overdue Follow-Ups
                      </p>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {followUpHealth.overdue.slice(0, 10).map((f) => (
                          <div
                            key={f.id}
                            className="flex items-center justify-between bg-danger-soft border border-danger/10 rounded px-3 py-1.5 text-xs"
                          >
                            <span className="text-fg-2 truncate mr-2">{f.leadName}</span>
                            <div className="flex items-center gap-3 shrink-0">
                              <span className="text-fg-subtle text-[11px]">{f.note || "No note"}</span>
                              <span className="text-danger-fg text-[11px] font-mono">{f.date}</span>
                            </div>
                          </div>
                        ))}
                        {followUpHealth.overdue.length > 10 && (
                          <p className="text-[11px] text-fg-subtle text-center">
                            +{followUpHealth.overdue.length - 10} more
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* ── Field tab ─────────────────────────────────────────────────────── */}
      {analyticsTab === "field" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Canvass Performance */}
          <Card>
            <SectionHeader icon={MapPin} title="Canvass Performance (Last 14 Days)" />
            {canvassPerf.days.length === 0 ? (
              <EmptyState message="No canvass day logs recorded" />
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                  <div className="bg-page rounded-lg p-3 text-center">
                    <p className="text-lg font-bold text-fg-strong">{canvassPerf.totalStops}</p>
                    <p className="text-[10px] text-fg-subtle uppercase">Total Stops</p>
                  </div>
                  <div className="bg-page rounded-lg p-3 text-center">
                    <p className="text-lg font-bold text-ok-fg">{canvassPerf.totalConv}</p>
                    <p className="text-[10px] text-fg-subtle uppercase">Conversions</p>
                  </div>
                  <div className="bg-page rounded-lg p-3 text-center">
                    <p className="text-lg font-bold text-fg-strong">{canvassPerf.avgStops.toFixed(1)}</p>
                    <p className="text-[10px] text-fg-subtle uppercase">Avg Stops/Day</p>
                  </div>
                  <div className="bg-page rounded-lg p-3 text-center">
                    <p className="text-lg font-bold text-accent-fg">{canvassPerf.convRate.toFixed(1)}%</p>
                    <p className="text-[10px] text-fg-subtle uppercase">Conv. Rate</p>
                  </div>
                </div>

                {/* Daily Visits Sparkline (Recharts) */}
                <div className="mb-3" style={{ height: 80, minWidth: 0 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <RechartsBarChart data={canvassPerf.days.map((d) => ({ date: d.date.slice(5), stops: d.stopsVisited, conv: d.conversions }))} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                      <XAxis dataKey="date" tick={false} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "var(--c-surface)", border: "1px solid var(--c-line)", borderRadius: 8, fontSize: 11, color: "var(--c-fg-strong)" }}
                        labelStyle={{ color: "var(--c-fg-muted)", fontSize: 10 }}
                        formatter={(value) => [value, String(value)]}
                      />
                      <Bar dataKey="stops" fill="var(--c-accent-fg)" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="conv" fill="var(--c-ok-fg)" radius={[3, 3, 0, 0]} />
                    </RechartsBarChart>
                  </ResponsiveContainer>
                </div>

                <div className="overflow-x-auto max-h-48 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-surface">
                      <tr className="text-fg-subtle border-b border-line">
                        <th className="text-left py-1.5 font-medium">Date</th>
                        <th className="text-right py-1.5 font-medium">Stops</th>
                        <th className="text-right py-1.5 font-medium">Conv.</th>
                        <th className="text-right py-1.5 font-medium">No Ans.</th>
                        <th className="text-right py-1.5 font-medium">Not Int.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {canvassPerf.days.map((d) => (
                        <tr key={d.id} className="border-b border-line/50 hover:bg-accent-soft/40">
                          <td className="py-1.5 text-fg-muted font-mono">{d.date.slice(5)}</td>
                          <td className="py-1.5 text-right text-fg-2">{d.stopsVisited}</td>
                          <td className="py-1.5 text-right text-ok-fg">{d.conversions}</td>
                          <td className="py-1.5 text-right text-fg-subtle">{d.noAnswers}</td>
                          <td className="py-1.5 text-right text-fg-subtle">{d.notInterested}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          {/* Mileage Tracking */}
          <Card>
            <SectionHeader icon={MapPin} title="Mileage Tracking" />
            <MileagePanel />
          </Card>
        </div>
      )}

      {/* ── Data tab ──────────────────────────────────────────────────────── */}
      {analyticsTab === "data" && (
        <div className="space-y-6">
          {/* Scope selector — only visible in Data tab */}
          {view.hasActiveList && (
            <div>
              <ScopePillSelector
                mode={view.mode}
                onChange={view.setMode}
                hasActiveList={view.hasActiveList}
                activeListName={view.activeListName}
                allCount={view.allCount}
                scopeCount={view.scopeCount}
              />
              <p className="text-[11px] text-fg-subtle -mt-1">
                Scope affects <span className="text-fg-2">Territory Breakdown</span>, <span className="text-fg-2">Data Quality</span>, and exports. Leads-based cards (pipeline, sources, forecast, follow-ups) and day-log cards (canvass performance) are always corpus-wide.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Territory Breakdown */}
            <Card>
              <SectionHeader icon={MapPin} title={`Territory Breakdown${scopedSuffix}`} />
              {territory.length === 0 ? (
                <EmptyState message="No database records to analyze" />
              ) : (
                <>
                  {territory.length > 0 && (
                    <div className="mb-4" style={{ height: Math.max(80, territory.length * 28 + 16), minWidth: 0 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <RechartsBarChart
                          data={territory.slice(0, 10).map((t) => ({ area: t.area, rate: parseFloat(t.convertedPct.toFixed(1)) }))}
                          layout="vertical"
                          margin={{ top: 0, right: 8, bottom: 0, left: 4 }}
                        >
                          <XAxis type="number" tick={{ fontSize: 10, fill: "var(--c-fg-subtle)" }} axisLine={false} tickLine={false} unit="%" />
                          <YAxis type="category" dataKey="area" tick={{ fontSize: 10, fill: "var(--c-fg-muted)" }} axisLine={false} tickLine={false} width={80} />
                          <Tooltip
                            contentStyle={{ backgroundColor: "var(--c-surface)", border: "1px solid var(--c-line)", borderRadius: 8, fontSize: 11, color: "var(--c-fg-strong)" }}
                            formatter={(value) => [`${value}%`, "Conv. Rate"]}
                          />
                          <Bar dataKey="rate" radius={[0, 4, 4, 0]}>
                            {territory.slice(0, 10).map((t) => (
                              <Cell
                                key={t.area}
                                fill={t.convertedPct >= 15 ? "var(--c-ok-fg)" : t.convertedPct >= 5 ? "var(--c-warn-fg)" : "var(--c-hot-fg)"}
                              />
                            ))}
                          </Bar>
                        </RechartsBarChart>
                      </ResponsiveContainer>
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-subtle border-b border-line">
                          <th className="text-left py-2 font-medium">Area</th>
                          <th className="text-right py-2 font-medium">Total</th>
                          <th className="text-right py-2 font-medium">Worked</th>
                          <th className="text-right py-2 font-medium">Converted</th>
                          <th className="text-right py-2 font-medium">Avg Score</th>
                        </tr>
                      </thead>
                      <tbody>
                        {territory.map((t) => {
                          const rowColor =
                            t.convertedPct >= 15
                              ? "bg-ok-soft border-l-2 border-l-green-500"
                              : t.convertedPct >= 5
                              ? "bg-warn-soft border-l-2 border-l-yellow-500"
                              : t.convertedPct > 0
                              ? "bg-hot-soft border-l-2 border-l-orange-500"
                              : "border-l-2 border-l-transparent";
                          return (
                            <tr
                              key={t.area}
                              className={`border-b border-line/50 hover:bg-accent-soft/40 ${rowColor}`}
                            >
                              <td className="py-2 pl-2 text-fg-2 font-medium">{t.area}</td>
                              <td className="py-2 text-right text-fg-muted">{t.total}</td>
                              <td className="py-2 text-right text-fg-muted">{t.workedPct.toFixed(0)}%</td>
                              <td className="py-2 text-right text-fg-2">{t.convertedPct.toFixed(1)}%</td>
                              <td className="py-2 text-right">
                                <span
                                  className={
                                    t.avgScore >= 75
                                      ? "text-ok-fg"
                                      : t.avgScore >= 55
                                      ? "text-warn-fg"
                                      : "text-fg-subtle"
                                  }
                                >
                                  {t.avgScore.toFixed(0)}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Card>

            {/* Data Quality Score */}
            <Card>
              <SectionHeader icon={ShieldCheck} title={`Data Quality Score${scopedSuffix}`} />
              {!dataQuality ? (
                <EmptyState message="No database records to score" />
              ) : (
                <>
                  <div className="flex items-center gap-4 mb-5">
                    <div className="relative w-16 h-16">
                      <svg viewBox="0 0 36 36" className="w-16 h-16 -rotate-90">
                        <circle
                          cx="18" cy="18" r="15.5"
                          fill="none" stroke="var(--c-line)" strokeWidth="3"
                        />
                        <circle
                          cx="18" cy="18" r="15.5"
                          fill="none"
                          stroke={
                            dataQuality.overallScore >= 75
                              ? "var(--c-ok-fg)"
                              : dataQuality.overallScore >= 50
                              ? "var(--c-warn-fg)"
                              : "var(--c-danger-fg)"
                          }
                          strokeWidth="3"
                          strokeDasharray={`${(dataQuality.overallScore / 100) * 97.4} 97.4`}
                          strokeLinecap="round"
                        />
                      </svg>
                      <span className="absolute inset-0 flex items-center justify-center text-sm font-bold text-fg-strong">
                        {dataQuality.overallScore}
                      </span>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-fg-strong">
                        {dataQuality.overallScore >= 75
                          ? "Good"
                          : dataQuality.overallScore >= 50
                          ? "Fair"
                          : "Needs Work"}
                      </p>
                      <p className="text-xs text-fg-subtle">{dataQuality.total} records analyzed</p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {dataQuality.metrics.map((m) => (
                      <div key={m.label}>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs text-fg-muted">{m.label}</span>
                          <span className="text-xs text-fg-2 font-medium">
                            {pct(m.count, dataQuality.total)}
                          </span>
                        </div>
                        <ProgressBar value={m.count} max={dataQuality.total} color={m.color} />
                      </div>
                    ))}
                  </div>
                </>
              )}
            </Card>

            {/* Auto-queue heartbeat (full width in the 2-col grid) */}
            <div className="lg:col-span-2">
              <AutoQueuePanel />
            </div>

            {/* Export (full width in the 2-col grid) */}
            <Card className="lg:col-span-2">
              <SectionHeader icon={Download} title="Export Data" />
              <div className="flex flex-wrap gap-3">
                <button
                  onClick={exportLeadsCsv}
                  disabled={leads.length === 0}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-accent-soft text-accent-fg hover:bg-accent/25 border border-accent/20 transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Export Leads CSV
                </button>
                <button
                  onClick={exportDayLogsCsv}
                  disabled={dayLogs.length === 0}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-alt-soft text-alt-fg hover:bg-alt/25 border border-alt/20 transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Export Day Logs CSV
                </button>
                <button
                  onClick={exportFullBackup}
                  disabled={leads.length === 0 && dbRecords.length === 0}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-ok-soft text-ok-fg hover:bg-ok/25 border border-ok/20 transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <DatabaseBackup className="w-3.5 h-3.5" />
                  Full Backup JSON
                </button>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
