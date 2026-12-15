/**
 * Verbose debug logging — three ways to enable:
 *
 *   1. URL param (mobile-friendly, persists to localStorage):
 *        navigate to  ?app_debug=1   to enable
 *        navigate to  ?app_debug=0   to disable
 *
 *   2. Console (desktop):
 *        window.__APP_DEBUG = true
 *
 *   3. localStorage (survives reloads):
 *        localStorage.setItem('app:debug', '1')
 */

declare global {
  interface Window {
    __APP_DEBUG?: boolean
  }
}

function init(): void {
  if (typeof window === 'undefined') return
  try {
    const params = new URLSearchParams(window.location.search)
    const param = params.get('app_debug')
    if (param === '1') {
      localStorage.setItem('app:debug', '1')
      window.__APP_DEBUG = true
      console.info('[app:debug] verbose logging ENABLED (persisted)')
    } else if (param === '0') {
      localStorage.removeItem('app:debug')
      window.__APP_DEBUG = false
      console.info('[app:debug] verbose logging DISABLED')
    } else if (localStorage.getItem('app:debug') === '1') {
      window.__APP_DEBUG = true
      console.info('[app:debug] verbose logging ENABLED (from localStorage)')
    }
  } catch {
    // localStorage unavailable — ignore
  }
}

init()

function isEnabled(): boolean {
  return typeof window !== 'undefined' && window.__APP_DEBUG === true
}

/** Log a tagged debug message when verbose logging is enabled. */
export function dbg(tag: string, ...args: unknown[]): void {
  if (isEnabled()) console.log(`[app:${tag}]`, ...args)
}

/** Log a tagged warning when verbose logging is enabled. */
export function dbgWarn(tag: string, ...args: unknown[]): void {
  if (isEnabled()) console.warn(`[app:${tag}]`, ...args)
}

/** Start a tagged timer; call the returned function to log the elapsed time. */
export function dbgTime(tag: string): () => void {
  if (!isEnabled()) return () => {}
  const label = `[app:${tag}]`
  console.time(label)
  return () => console.timeEnd(label)
}
