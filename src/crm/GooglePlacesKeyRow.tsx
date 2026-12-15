// Settings row for storing a browser Google Places key in local storage.
import { useState } from "react";
import { CheckCircle2, Eye, EyeOff, MapPinned } from "lucide-react";
import { useToast } from "../components/ui/Toast";
import {
  hasEnvGooglePlacesKey,
  loadGooglePlacesKey,
  saveGooglePlacesKey,
} from "../lib/placeLookup";

function maskKey(k: string): string {
  return k.length <= 8 ? "••••••••" : `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

/**
 * Google Places API key — device-local, used by the "Look up" autofill on
 * add-stop / new-lead forms (src/lib/placeLookup.ts). Sits alongside the
 * Outscraper key in OutscraperPanel; independent of it.
 */
export default function GooglePlacesKeyRow() {
  const { toast } = useToast();
  const [key, setKey] = useState(loadGooglePlacesKey);
  const [input, setInput] = useState("");
  const [show, setShow] = useState(false);
  const fromEnv = hasEnvGooglePlacesKey();

  const save = () => {
    const k = input.trim();
    if (!k) return;
    saveGooglePlacesKey(k);
    setKey(k);
    setInput("");
    toast("success", "Google Places key saved");
  };

  const clear = () => {
    saveGooglePlacesKey("");
    setKey("");
    toast("info", "Google Places key cleared");
  };

  return (
    <div className="bg-surface border border-line rounded-xl p-4">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <MapPinned className="w-4 h-4 text-accent-fg shrink-0" />
          <span className="text-sm text-fg-muted whitespace-nowrap">Google Places API key:</span>
          {key ? (
            <>
              <code className="text-sm text-fg-2 font-mono truncate">
                {show ? key : maskKey(key)}
              </code>
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                className="text-fg-subtle hover:text-fg-2"
                aria-label={show ? "Hide key" : "Show key"}
              >
                {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-ok-soft text-ok-fg border border-ok/30">
                <CheckCircle2 className="w-3 h-3" /> {fromEnv ? "from build env" : "configured"}
              </span>
            </>
          ) : (
            <span className="text-xs text-fg-subtle">not set — Look up falls back to Outscraper / OpenStreetMap</span>
          )}
        </div>
        {key && !fromEnv && (
          <button type="button" onClick={clear} className="text-xs text-fg-subtle hover:text-danger-fg transition-colors">
            Clear Key
          </button>
        )}
      </div>
      {!fromEnv && (
        <div className="flex gap-2 mt-3">
          <input
            type="password"
            placeholder={key ? "Replace Google Places API key..." : "Paste your Google Places API key..."}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            aria-label="Google Places API key"
            className="flex-1 px-3 py-2 rounded-lg bg-page border border-line text-fg-strong text-sm placeholder:text-fg-subtle focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            onClick={save}
            disabled={!input.trim()}
            className="px-4 py-2 rounded-lg bg-accent text-accent-on text-sm font-medium hover:bg-accent/80 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Save Key
          </button>
        </div>
      )}
    </div>
  );
}
