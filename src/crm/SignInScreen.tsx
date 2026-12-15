/**
 * SignInScreen — gate shown until a rep session exists.
 *
 * Replaces RepPickerModal. Two states:
 *   1. No session → "Sign in with Google" button
 *   2. Signed in but no rep mapping → "Awaiting onboarding" message
 *      with email + admin contact info
 */

import { useEffect, useState } from "react";
import { Lock, LogIn, AlertCircle } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { App, type URLOpenListenerEvent } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import type { PluginListenerHandle } from "@capacitor/core";
import { getSupabase } from "../lib/supabase";
import { isNative } from "../lib/platform";
import { API_ORIGIN } from "../lib/apiBase";

// Custom-scheme deep link — registered in AndroidManifest.xml and pre-allowed
// in Supabase auth allowlist as agency.buildbridge.prospects://**.
const NATIVE_REDIRECT_URI = "agency.buildbridge.prospects://callback";

interface SignInScreenProps {
  /** When set, render the awaiting-onboarding state instead of sign-in */
  awaitingOnboarding?: { authUser: User; email: string };
}

/** Sign-in screen, or the "awaiting onboarding" notice for unlinked accounts. */
export default function SignInScreen({ awaitingOnboarding }: SignInScreenProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [linkSent, setLinkSent] = useState(false);

  // Native path: listen for the OAuth deep-link callback and complete the
  // exchange. Supports both PKCE (`?code=...`) and implicit (`#access_token=...`)
  // response shapes — supabase-js picks one based on flowType + storage state,
  // and Supabase's external_url path can return either depending on provider.
  // Mounted at SignInScreen mount (not just before Browser.open) so a
  // backgrounded auth tab can still hand control back after a cold resume.
  useEffect(() => {
    if (!isNative) return;
    let listener: PluginListenerHandle | undefined;
    let cancelled = false;
    (async () => {
      const handle = await App.addListener("appUrlOpen", async ({ url }: URLOpenListenerEvent) => {
        if (!url.startsWith(NATIVE_REDIRECT_URI)) return;
        try {
          const parsed = new URL(url);
          const code = parsed.searchParams.get("code");
          // Implicit-flow params live in the fragment, not the query.
          const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
          const accessToken = hashParams.get("access_token");
          const refreshToken = hashParams.get("refresh_token");
          const oauthErr = parsed.searchParams.get("error") ?? hashParams.get("error");
          const oauthErrDesc =
            parsed.searchParams.get("error_description") ?? hashParams.get("error_description");
          const sb = getSupabase();
          if (!sb) {
            setError("Supabase not configured.");
            setSigningIn(false);
            return;
          }
          if (oauthErr) {
            setError(`Sign-in rejected: ${oauthErrDesc ?? oauthErr}`);
            setSigningIn(false);
            return;
          }
          if (code) {
            const { error: exchErr } = await sb.auth.exchangeCodeForSession(code);
            if (exchErr) {
              setError(`Sign-in failed: ${exchErr.message}`);
              setSigningIn(false);
            }
            return;
          }
          if (accessToken && refreshToken) {
            const { error: setErr } = await sb.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken,
            });
            if (setErr) {
              setError(`Sign-in failed: ${setErr.message}`);
              setSigningIn(false);
            }
            return;
          }
          // No code, no access_token, no error — log raw URL so logcat reveals
          // what Supabase actually handed us.
          console.error("[SignInScreen] callback URL had no code/access_token/error:", url);
          setError("Auth callback missing token (see logcat for raw URL).");
          setSigningIn(false);
        } catch (e) {
          setError(`Auth callback failed: ${e instanceof Error ? e.message : String(e)}`);
          setSigningIn(false);
        } finally {
          await Browser.close().catch(() => undefined);
        }
      });
      if (cancelled) {
        handle.remove();
      } else {
        listener = handle;
      }
    })();
    return () => {
      cancelled = true;
      listener?.remove();
    };
  }, []);

  // BuildBridge: email + password against the BuildBridge Supabase project
  // (Google OAuth is not enabled there). Works the same on web and in the APK.
  async function handleSignIn(e?: React.FormEvent) {
    e?.preventDefault();
    const sb = getSupabase();
    if (!sb) { setError("Supabase not configured"); return; }
    setSigningIn(true);
    setError(null);
    if (!password) { setSigningIn(false); setError("Type your password, or use the email link below."); return; }
    const { error: pwErr } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (pwErr) setError(pwErr.message);
    setSigningIn(false);
  }

  // No password needed: email a one-time sign-in link. Nothing about the
  // account changes. The link opens the APK (deep link) or this web app.
  async function handleEmailLink() {
    if (!email.trim()) { setError("Type your email first."); return; }
    setSigningIn(true);
    setError(null);
    try {
      const res = await fetch(`${API_ORIGIN}/api/send-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          redirectTo: isNative ? NATIVE_REDIRECT_URI : window.location.origin + window.location.pathname,
        }),
      });
      if (res.ok) setLinkSent(true);
      else if (res.status === 400) setError("That email doesn't look right.");
      else if (res.status === 429) setError("Too many tries. Wait a minute and try again.");
      else setError("Couldn't send the link. Try again in a minute.");
    } catch {
      setError("No connection. Try again when you're online.");
    }
    setSigningIn(false);
  }

  async function handleSignOut() {
    const sb = getSupabase();
    if (!sb) return;
    await sb.auth.signOut();
  }

  if (awaitingOnboarding) {
    return (
      <div className="fixed inset-0 z-[200] flex items-center justify-center bg-sunk p-6">
        <div className="bg-surface border border-line w-full max-w-sm rounded-xl p-6">
          <div className="flex items-center gap-2 mb-4">
            <AlertCircle size={20} className="text-warn-fg" />
            <h2 className="text-base font-semibold text-fg-strong">Awaiting onboarding</h2>
          </div>
          <p className="text-sm text-fg-2 mb-3">
            You're signed in as <span className="text-alt-fg">{awaitingOnboarding.email}</span>, but
            your rep account hasn't been provisioned yet.
          </p>
          <p className="text-xs text-fg-subtle mb-5">
            An admin needs to add you to the rep list. Only the owner account is set up on this tracker.
          </p>
          <button
            onClick={handleSignOut}
            className="w-full px-3 py-2 rounded-lg border border-line-strong text-fg-2 hover:bg-raised text-sm"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-sunk p-6">
      <div className="bg-surface border border-line w-full max-w-sm rounded-xl p-6">
        <div className="flex items-center gap-2 mb-4">
          <Lock size={20} className="text-alt-fg" />
          <h2 className="text-base font-semibold text-fg-strong">BuildBridge Prospects</h2>
        </div>
        <form onSubmit={handleSignIn} className="space-y-3" data-testid="signin-form">
          <input
            type="email" autoComplete="username" required placeholder="Email"
            value={email} onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg bg-raised border border-line text-fg-strong text-sm"
          />
          <input
            type="password" autoComplete="current-password" placeholder="Password"
            value={password} onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg bg-raised border border-line text-fg-strong text-sm"
          />
          <button
            type="submit"
            disabled={signingIn}
            className="w-full flex items-center justify-center gap-2 px-3 py-3 rounded-lg bg-alt hover:bg-alt-strong active:bg-alt-strong disabled:opacity-50 text-alt-on text-sm font-medium transition-colors"
          >
            <LogIn size={16} />
            {signingIn ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <button
          type="button"
          onClick={handleEmailLink}
          disabled={signingIn}
          data-testid="email-link"
          className="mt-3 w-full px-3 py-2.5 rounded-lg border border-line-strong text-fg-2 hover:bg-raised text-sm disabled:opacity-50"
        >
          No password? Email me a sign-in link
        </button>
        {linkSent && (
          <p className="mt-3 text-xs text-ok-fg" data-testid="link-sent">
            Link sent. Open the email on this phone and tap it.
          </p>
        )}
        {error && (
          <p className="mt-3 text-xs text-danger-fg">{error}</p>
        )}
      </div>
    </div>
  );
}
