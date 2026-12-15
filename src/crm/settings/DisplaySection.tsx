// "Display" settings section (simple/advanced interface toggle) — part of SettingsTab. Presentational only.

import { Layers } from "lucide-react";
import { Section } from "./shared";
import type { useUiMode } from "../../hooks/useUiMode";
import { useTextSize } from "../../hooks/useTextSize";

/** Simple/advanced interface toggle. */
export default function DisplaySection({
  mode,
  toggleUiMode,
  isOwner,
}: {
  mode: ReturnType<typeof useUiMode>["mode"];
  toggleUiMode: ReturnType<typeof useUiMode>["toggleUiMode"];
  isOwner: boolean;
}) {
  const { textSize, toggleTextSize } = useTextSize();
  return (
    <Section title="Display" icon={Layers}>
      {isOwner && (
        <div className="flex items-center justify-between mb-4">
          <div>
            <p className="text-sm font-medium text-fg">Preview rep view</p>
            <p className="text-xs text-fg-subtle mt-0.5">
              {mode === "simple"
                ? "On — you see exactly what a rep sees"
                : "Off — you see everything"}
            </p>
          </div>
          <button
            onClick={toggleUiMode}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
              mode === "simple" ? "bg-accent" : "bg-hover"
            }`}
            role="switch"
            aria-checked={mode === "simple"}
            aria-label="Preview rep view"
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${
                mode === "simple" ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      )}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-fg">Large Text</p>
          <p className="text-xs text-fg-subtle mt-0.5">Bigger text and buttons everywhere</p>
        </div>
        <button
          onClick={toggleTextSize}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
            textSize === "large" ? "bg-accent" : "bg-hover"
          }`}
          role="switch"
          aria-checked={textSize === "large"}
          aria-label="Toggle large text"
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${
              textSize === "large" ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </div>
    </Section>
  );
}
