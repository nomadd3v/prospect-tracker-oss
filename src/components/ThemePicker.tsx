// Theme selector control.
import { Moon, Sun, CircuitBoard } from "lucide-react";
import { THEMES, useTheme, type Theme } from "../hooks/useTheme";

const META: Record<Theme, { label: string; Icon: typeof Sun }> = {
  dark: { label: "Dark", Icon: Moon },
  light: { label: "Light", Icon: Sun },
  circuit: { label: "Circuit", Icon: CircuitBoard },
};

/** 3-way theme picker (Dark / Light / Circuit). Icon-only below sm. */
export default function ThemePicker() {
  const { theme, setTheme } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="inline-flex items-center rounded-lg border border-line-strong p-0.5 gap-0.5 bg-surface"
    >
      {THEMES.map((t) => {
        const { label, Icon } = META[t];
        const active = theme === t;
        return (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${label} theme`}
            title={`${label} theme`}
            data-testid={`theme-${t}`}
            onClick={() => setTheme(t)}
            className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors ${
              active ? "bg-accent text-accent-on" : "text-fg-muted hover:text-fg hover:bg-hover"
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
