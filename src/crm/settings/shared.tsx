// Shared presentational primitives for the SettingsTab section components.
// Non-component helpers (constants, formatters) live in
// ./helpers.tsx instead, per react-refresh/only-export-components.

import { Settings, Download } from "lucide-react";

/** Titled card wrapper used by every settings section. */
export function Section({ title, icon: Icon, children, danger }: {
  title: string;
  icon: typeof Settings;
  children: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <div className={`rounded-lg border ${danger ? "border-danger/40" : "border-line"} bg-surface overflow-hidden`}>
      <div className={`flex items-center gap-2 px-5 py-3.5 border-b ${danger ? "border-danger/40" : "border-line"}`}>
        <Icon className={`w-4 h-4 ${danger ? "text-danger-fg" : "text-accent-fg"}`} />
        <h2 className={`text-sm font-semibold ${danger ? "text-danger-fg" : "text-fg"}`}>{title}</h2>
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

/** Export button card with icon, title and description. */
export function ExportCard({
  label,
  sublabel,
  count,
  icon: Icon,
  disabled,
  onClick,
}: {
  label: string;
  sublabel?: string;
  count: number;
  icon: typeof Download;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex flex-col items-center gap-2 p-4 rounded-lg border transition-colors text-center ${
        disabled
          ? "border-line bg-page opacity-40 cursor-not-allowed"
          : "border-line bg-page hover:border-accent/30 hover:bg-accent-soft cursor-pointer"
      }`}
    >
      <Icon className={`w-5 h-5 ${disabled ? "text-fg-subtle" : "text-accent-fg"}`} />
      <div>
        <span className="text-xs font-medium text-fg block">{label}</span>
        {sublabel && <span className="text-[10px] text-fg-subtle">{sublabel}</span>}
      </div>
      <span className={`text-xs ${disabled ? "text-fg-subtle" : "text-fg-subtle"}`}>
        {count} {count === 1 ? "record" : "records"}
      </span>
    </button>
  );
}
