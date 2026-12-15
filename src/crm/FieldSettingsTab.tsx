// Field surface Settings tab: a slimmed composition of the section components
// (Display, Rep, Failed Writes only), shown as a single scroll column instead of
// the desk tab's app/data pills.
//
// Hook wiring (useUiMode, useCurrentRep, useToast, queue-counter polling) is
// re-wired here cheaply from SettingsTab.tsx rather than shared, since the
// hooks are idempotent and this keeps the two settings surfaces decoupled.


import { useEffect, useState } from "react";
import { Settings } from "lucide-react";
import { useUiMode } from "../hooks/useUiMode";
import { useCurrentRep } from "../hooks/useCurrentRep";
import { getSupabase } from "../lib/supabase";
import { getQueueLength, getDeadQueueLength, onQueueEvent } from "../lib/offlineQueue";
import { useToast } from "../components/ui/Toast";

import DisplaySection from "./settings/DisplaySection";
import RepSection from "./settings/RepSection";
import FailedWritesSection from "./settings/FailedWritesSection";
import RepFeaturesSection from "./settings/RepFeaturesSection";

/** Settings tab for the field surface. */
export default function FieldSettingsTab() {
  const { toast } = useToast();
  const { mode, toggleUiMode, isOwner } = useUiMode();
  const repState = useCurrentRep();
  const currentRep = repState.state === "ready" ? repState.currentRep : null;
  const authEmail = repState.state === "ready" ? (repState.authUser.email ?? "") : "";

  async function handleSignOut() {
    const sb = getSupabase();
    if (!sb) return;
    await sb.auth.signOut();
  }

  // Offline queue state — refreshed by queue events + a 2s poll, same as
  // SettingsTab, so the rep always sees current depth.
  const [queueLen, setQueueLen] = useState(() => getQueueLength());
  const [deadLen, setDeadLen] = useState(() => getDeadQueueLength());
  useEffect(() => {
    const refresh = () => { setQueueLen(getQueueLength()); setDeadLen(getDeadQueueLength()); };
    const unsub = onQueueEvent(refresh);
    const interval = setInterval(refresh, 2000);
    return () => { unsub(); clearInterval(interval); };
  }, []);

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Settings className="w-5 h-5 text-accent-fg" />
        <h1 className="text-lg font-semibold text-fg-strong">Settings</h1>
      </div>

      <DisplaySection mode={mode} toggleUiMode={toggleUiMode} isOwner={isOwner} />
      <RepFeaturesSection />

      <RepSection currentRep={currentRep} authEmail={authEmail} onSignOut={handleSignOut} />

      <FailedWritesSection queueLen={queueLen} deadLen={deadLen} toast={toast} />
    </div>
  );
}
