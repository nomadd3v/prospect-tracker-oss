// "Route Settings" section (nav provider + home/office + RouteXL creds) — part of SettingsTab. Presentational
// only: the underlying localStorage-backed state stays in SettingsTab.

import { Navigation, Home, Building2, Key, Map } from "lucide-react";
import { Section } from "./shared";

/** Navigation provider, home/office addresses and route-planner credentials. */
export default function RouteSettingsSection({
  routeProvider,
  setRouteProvider,
  homeAddress,
  setHomeAddress,
  officeAddress,
  setOfficeAddress,
  routexlUsername,
  setRoutexlUsername,
  routexlPassword,
  setRoutexlPassword,
}: {
  routeProvider: "google" | "waze";
  setRouteProvider: (v: "google" | "waze") => void;
  homeAddress: string;
  setHomeAddress: (v: string) => void;
  officeAddress: string;
  setOfficeAddress: (v: string) => void;
  routexlUsername: string;
  setRoutexlUsername: (v: string) => void;
  routexlPassword: string;
  setRoutexlPassword: (v: string) => void;
}) {
  return (
    <Section title="Route Settings" icon={Navigation}>
      <div className="space-y-4">
        {/* Route provider toggle */}
        <div className="space-y-2">
          <label className="text-xs font-medium text-fg-muted uppercase tracking-wide">Navigation App</label>
          <div className="flex gap-2">
            <button
              onClick={() => setRouteProvider("google")}
              className={`flex items-center gap-2 px-4 py-2 text-sm rounded-lg border transition-colors ${
                routeProvider === "google"
                  ? "bg-accent-soft border-accent/50 text-accent-fg"
                  : "bg-page border-line text-fg-subtle hover:text-fg-2"
              }`}
            >
              <Map className="w-4 h-4" />
              Google Maps
            </button>
            <button
              onClick={() => setRouteProvider("waze")}
              className={`flex items-center gap-2 px-4 py-2 text-sm rounded-lg border transition-colors ${
                routeProvider === "waze"
                  ? "bg-accent-soft border-accent/50 text-accent-fg"
                  : "bg-page border-line text-fg-subtle hover:text-fg-2"
              }`}
            >
              <Navigation className="w-4 h-4" />
              Waze
            </button>
          </div>
        </div>

        {/* Home address */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
            <Home className="w-3.5 h-3.5" />
            Home Address
          </label>
          <input
            value={homeAddress}
            onChange={(e) => setHomeAddress(e.target.value)}
            placeholder="123 Main St, City, State ZIP"
            className="w-full px-3 py-1.5 text-sm bg-page border border-line rounded text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>

        {/* Office address */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
            <Building2 className="w-3.5 h-3.5" />
            Office Address
          </label>
          <input
            value={officeAddress}
            onChange={(e) => setOfficeAddress(e.target.value)}
            placeholder="456 Office Park Dr, City, State ZIP"
            className="w-full px-3 py-1.5 text-sm bg-page border border-line rounded text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
          />
        </div>

        {/* RouteXL credentials */}
        <div className="pt-3 border-t border-line space-y-3">
          <label className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
            <Key className="w-3.5 h-3.5" />
            RouteXL API (Route Optimization)
          </label>
          <div className="grid grid-cols-2 gap-3">
            <input
              value={routexlUsername}
              onChange={(e) => setRoutexlUsername(e.target.value)}
              placeholder="RouteXL username"
              className="px-3 py-1.5 text-sm bg-page border border-line rounded text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
            />
            <input
              type="password"
              value={routexlPassword}
              onChange={(e) => setRoutexlPassword(e.target.value)}
              placeholder="RouteXL password"
              className="px-3 py-1.5 text-sm bg-page border border-line rounded text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent/50"
            />
          </div>
          <p className="text-xs text-fg-subtle">Used by "Optimize Route" button on the Route tab. Free tier: 5 stops.</p>
        </div>
      </div>
    </Section>
  );
}
