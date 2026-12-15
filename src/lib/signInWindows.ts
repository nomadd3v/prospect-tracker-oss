// Per-device ledger of when each auth user was active on this device.
//
// Used only to judge whether an UNSTAMPED legacy queue item plausibly belongs
// to the signed-in user: it may be claimed by a non-admin only if its capture
// time falls inside a window in which that same user was the active user here.
// Windows are contiguous per user: a different user touching the ledger closes
// the previous user's window (touch() starts a new entry). Items queued before
// this ledger existed fall in no window, so only an admin can claim those.

const KEY = "bb.signInWindows.v1";
const MAX_ENTRIES = 100;
const MAX_GAP_MS = 12 * 3600_000;

export interface SignInWindow { uid: string; from: string; to: string }

function read(key = KEY): SignInWindow[] {
  try { return JSON.parse(localStorage.getItem(key) ?? "[]") as SignInWindow[]; } catch { return []; }
}

/** Record that `uid` is active now (call whenever the session is read). */
export function touchSignIn(uid: string, now = new Date(), key = KEY): void {
  try {
    const all = read(key);
    const last = all[all.length - 1];
    const iso = now.toISOString();
    if (last && last.uid === uid && now.getTime() - Date.parse(last.to) < MAX_GAP_MS) {
      last.to = iso;
    } else {
      all.push({ uid, from: iso, to: iso });
    }
    localStorage.setItem(key, JSON.stringify(all.slice(-MAX_ENTRIES)));
  } catch { /* storage unavailable: no window recorded, claim stays admin-only */ }
}

/** True if `uid` was the active user on this device at `iso`. */
export function wasActiveAt(uid: string, iso: string, key = KEY): boolean {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return false;
  return read(key).some((w) => w.uid === uid && t >= Date.parse(w.from) && t <= Date.parse(w.to));
}
