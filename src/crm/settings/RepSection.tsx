// "Rep" settings section (current rep identity + sign out) — part of SettingsTab. Presentational only.

import { Users } from "lucide-react";
import { Section } from "./shared";
import type { Rep, Role } from "../../types/prospect";

/** owner > admin > rep. "owner" is the top tier,
 * never shown as something the UI can grant -- it just reflects the DB. */
const ROLE_BADGE: Record<Role, { label: string; className: string }> = {
  owner: { label: "Owner", className: "bg-warn-soft text-warn-fg border-warn/30" },
  admin: { label: "Admin", className: "bg-alt-soft text-alt-fg border-alt/30" },
  rep: { label: "Rep", className: "bg-raised text-fg-muted border-line" },
};

/** Current rep identity and sign out. */
export default function RepSection({
  currentRep,
  authEmail,
  onSignOut,
}: {
  currentRep: Rep | null;
  authEmail: string;
  onSignOut: () => void;
}) {
  const badge = ROLE_BADGE[currentRep?.role ?? "rep"];
  return (
    <Section title="Rep" icon={Users}>
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-full bg-alt-soft border border-alt/30 flex items-center justify-center flex-shrink-0">
          <span className="text-sm font-bold text-alt-fg">
            {currentRep?.initials ?? "?"}
          </span>
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-fg truncate">
              {currentRep?.name ?? "Not set"}
            </p>
            {currentRep && (
              <span
                className={`shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${badge.className}`}
              >
                {badge.label}
              </span>
            )}
          </div>
          <p className="text-xs text-fg-subtle mt-0.5 truncate">
            {authEmail || "Active rep"}
          </p>
        </div>
        <button
          onClick={onSignOut}
          className="text-xs text-alt-fg hover:text-alt-fg border border-alt/30 hover:border-alt/50 px-2.5 py-1.5 rounded-md transition-colors flex-shrink-0"
        >
          Sign out
        </button>
      </div>
    </Section>
  );
}
