// Mirrors a count onto the app icon badge where the platform supports it.
import { useEffect } from "react";
import { Badge } from "@capawesome/capacitor-badge";
import { isNative } from "../lib/platform";

/** Set the app icon badge to `count` (no-op off native); clears it on unmount. */
export function useAppBadge(count: number) {
  useEffect(() => {
    if (!isNative) return;
    Badge.set({ count }).catch(() => {});
    return () => {
      Badge.clear().catch(() => {});
    };
  }, [count]);
}
