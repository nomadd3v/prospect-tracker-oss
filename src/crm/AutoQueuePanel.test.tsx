/**
 * The panel must render the RED "never" state without a Supabase client — the
 * absence of signal is exactly what let list-building die unnoticed for 131 days,
 * so the default render is loud, not blank.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";
import AutoQueuePanel from "./AutoQueuePanel";

vi.mock("../lib/supabase", () => ({ getSupabase: () => null }));

describe("AutoQueuePanel", () => {
  it("renders the never-ran state red, with both operator affordances", () => {
    const html = renderToString(<AutoQueuePanel />);
    expect(html).toContain("Weekly Auto-Queue");
    expect(html).toContain("Last auto-queue: never");
    expect(html).toContain("text-danger-fg");
    expect(html).toContain("Build my week now");
    expect(html).toContain("Skip this week");
  });
});
