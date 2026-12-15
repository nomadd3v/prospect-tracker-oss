// Counts the signed-in rep's queued field captures (voice memos and photos) for badges.
import { useEffect, useState } from "react";
import { mediaQueue } from "../lib/mediaQueue";
import { currentRepId, currentUserId, onIdentityChange } from "../lib/fieldMedia";

/** Count of queued captures that belong to the signed-in rep (others' held audio is excluded). */
export function useQueueMineCount(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const recount = async () => {
      try {
        const [rep, uid] = await Promise.all([currentRepId().catch(() => null), currentUserId()]);
        if (alive) setN(rep || uid ? mediaQueue().mineFor(rep, uid).length : 0);
      } catch { if (alive) setN(0); }
    };
    void recount();
    const unsub = mediaQueue().subscribe(() => { void recount(); });
    // A shared-tablet user switch changes ownership without touching the queue.
    const unauth = onIdentityChange(() => { void recount(); });
    return () => { alive = false; unsub(); unauth(); };
  }, []);
  return n;
}
