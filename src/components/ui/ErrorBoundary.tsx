// React error boundary: logs the crash and offers a reload.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw, Clipboard } from "lucide-react";
import { buildDiagnostics, persistCrash, type PersistedCrash } from "../../lib/crashLog";

/**
 * Root ErrorBoundary — last-ditch catch for uncaught render errors.
 *
 * BUSINESS RULE: a white-screened field rep can't file a bug or recover
 * their in-progress canvass. This boundary preserves the last 20 crashes
 * in localStorage and gives the rep "Reload" + "Copy diagnostics" actions
 * so they can keep working and we can debug after the fact.
 */

interface Props {
  children: ReactNode;
}

interface State {
  crash: PersistedCrash | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { crash: null };

  static getDerivedStateFromError(error: Error): State {
    return {
      crash: {
        ts: new Date().toISOString(),
        message: error.message,
        stack: error.stack ?? "",
        componentStack: "",
        url: window.location.href,
      },
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const entry: PersistedCrash = {
      ts: new Date().toISOString(),
      message: error.message,
      stack: error.stack ?? "",
      componentStack: info.componentStack ?? "",
      url: window.location.href,
    };
    persistCrash(entry);
    this.setState({ crash: entry });
    console.error("[ErrorBoundary]", error, info);
  }

  reload = (): void => {
    window.location.reload();
  };

  copyDiagnostics = async (): Promise<void> => {
    const text = buildDiagnostics(this.state.crash);
    try {
      await navigator.clipboard.writeText(text);
      alert("Diagnostics copied to clipboard.");
    } catch {
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `crash-diagnostics-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  render(): ReactNode {
    const { crash } = this.state;
    if (!crash) return this.props.children;

    return (
      <div className="min-h-screen bg-page text-fg-strong p-6 flex items-start justify-center">
        <div className="max-w-2xl w-full space-y-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-6 h-6 text-danger-fg" />
            <h1 className="text-lg font-semibold">Something crashed</h1>
          </div>

          <p className="text-sm text-fg-muted">
            The app hit an error it couldn't recover from. Your local data is safe — it's
            persisted in the queue and will sync when you reload. Copy the diagnostics
            below before reloading if you want to send them to support.
          </p>

          <div className="rounded-lg border border-danger/40 bg-surface p-4 space-y-2">
            <div className="text-xs text-fg-subtle">At {crash.ts}</div>
            <div className="font-mono text-sm text-danger-fg break-all">{crash.message}</div>
            {crash.stack && (
              <pre className="text-xs text-fg-subtle overflow-x-auto whitespace-pre-wrap max-h-48">
                {crash.stack}
              </pre>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={this.reload}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded bg-accent hover:bg-accent-strong text-accent-on transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              Reload app
            </button>
            <button
              onClick={this.copyDiagnostics}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded border border-line hover:bg-accent-soft text-fg-2 hover:text-fg-strong transition-colors"
            >
              <Clipboard className="w-4 h-4" />
              Copy diagnostics
            </button>
          </div>
        </div>
      </div>
    );
  }
}
