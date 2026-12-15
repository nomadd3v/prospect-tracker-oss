// Owner-only "Rep features" section: one switch per extra in the feature
// registry (src/lib/features.ts), persisted to app_config.rep_features.
// Reps never see this section (and the registry is the only source of keys).

import { SlidersHorizontal } from "lucide-react";
import { Section } from "./shared";
import { useAppConfig } from "../../hooks/useAppConfig";
import { useRole } from "../../hooks/useRole";
import { FEATURES } from "../../lib/features";

/** Owner-only switches for optional features shown to reps. */
export default function RepFeaturesSection() {
  const { isOwner } = useRole();
  const { config, loading, update } = useAppConfig();
  if (!isOwner) return null;

  const on = new Set(config.repFeatures);
  function toggle(key: string) {
    const next = new Set(on);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    update({ repFeatures: [...next] });
  }

  return (
    <Section title="Rep features" icon={SlidersHorizontal}>
      <p className="text-xs text-fg-subtle mb-4">
        Reps see the core sales workflow only. Switch an extra on here to roll it out to every rep.
        You always see everything unless Preview rep view is on.
      </p>
      <div className="space-y-3">
        {FEATURES.map((f) => {
          const checked = on.has(f.key);
          return (
            <div key={f.key} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">{f.label}</p>
                <p className="text-xs text-fg-subtle mt-0.5">{f.description}</p>
              </div>
              <button
                onClick={() => toggle(f.key)}
                disabled={loading}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none disabled:opacity-40 ${
                  checked ? "bg-accent" : "bg-hover"
                }`}
                role="switch"
                aria-checked={checked}
                aria-label={`Rep feature: ${f.label}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${
                    checked ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
