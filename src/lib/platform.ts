// Platform detection — Capacitor-aware with safe fallback for web-only builds
// Values are set synchronously from window if Capacitor is loaded, otherwise defaults to web.

function detect() {
  try {
    // Capacitor injects itself onto window when running in a native shell
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cap = (window as any).Capacitor;
    if (cap) {
      return {
        isNative: cap.isNativePlatform?.() ?? false,
        isAndroid: cap.getPlatform?.() === "android",
        isWeb: cap.getPlatform?.() === "web",
      };
    }
  } catch {
    // not available
  }
  return { isNative: false, isAndroid: false, isWeb: true };
}

const platform = detect();

/** True when running inside the native (Capacitor) shell. */
export const isNative: boolean = platform.isNative;
/** True when running in the Android shell. */
export const isAndroid: boolean = platform.isAndroid;
/** True when running in a plain browser. */
export const isWeb: boolean = platform.isWeb;
