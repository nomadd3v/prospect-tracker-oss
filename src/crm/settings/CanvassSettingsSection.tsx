// "Canvass" settings section (Fill Near Me tuning) — part of SettingsTab. Presentational only: the
// string-buffer inputs and appConfig update stay in SettingsTab.

import { Target } from "lucide-react";
import { Section } from "./shared";

/** Tuning for the "fill near me" queue builder. */
export default function CanvassSettingsSection({
  fillCountStr,
  setFillCountStr,
  onFillCountBlur,
  fillRadiusStr,
  setFillRadiusStr,
  onFillRadiusBlur,
}: {
  fillCountStr: string;
  setFillCountStr: (v: string) => void;
  onFillCountBlur: () => void;
  fillRadiusStr: string;
  setFillRadiusStr: (v: string) => void;
  onFillRadiusBlur: () => void;
}) {
  return (
    <Section title="Canvass" icon={Target}>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-fg-muted uppercase tracking-wide">Fill Near Me — Stops</label>
          <div className="flex items-center gap-3">
            <input
              type="number"
              value={fillCountStr}
              onChange={(e) => setFillCountStr(e.target.value)}
              onBlur={onFillCountBlur}
              className="w-20 px-3 py-1.5 text-sm bg-page border border-line rounded text-fg focus:outline-none focus:border-accent/50"
            />
            <span className="text-xs text-fg-subtle">stops added per tap</span>
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-fg-muted uppercase tracking-wide">Fill Near Me — Radius</label>
          <div className="flex items-center gap-3">
            <input
              type="number"
              value={fillRadiusStr}
              onChange={(e) => setFillRadiusStr(e.target.value)}
              onBlur={onFillRadiusBlur}
              className="w-20 px-3 py-1.5 text-sm bg-page border border-line rounded text-fg focus:outline-none focus:border-accent/50"
            />
            <span className="text-xs text-fg-subtle">mile search radius</span>
          </div>
        </div>
      </div>
    </Section>
  );
}
