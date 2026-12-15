// Captures the README screenshots from the built app with a mocked backend and synthetic data
// only (made-up businesses, 555 numbers). Also fails on any Content-Security-Policy violation,
// since `vite preview` serves the production headers (see vite.config.ts).
//   npm run build && npx playwright test -c playwright.bb.config.ts screenshots
import { test, expect, type Page } from "@playwright/test";
import { PROJECT_REF, USER, REP } from "./fixtures/bb";

const SUPA = `https://${PROJECT_REF}.supabase.co`;
const OUT = "docs/screenshots";
const iso = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; // local date, as the app uses

const lead = (i: number, name: string, type: string, stage: string, priority: string, value: number, notes: string, fixes: string[] = [], quote: number | null = null) => ({
  id: `demo-lead-${i}`, name, contact: "", phone: `(555) 010-${String(100 + i).slice(-3)}`, email: "", address: `${10 + i} Harbor St`, city: "Fairview", state: "IL", zip: "12345",
  type, stations: 0, handhelds: null, kds_screens: null, value, monthly_recurring: 0, source: "walk-in", priority, stage, notes, current_pos: "", website: "", menu_link: "",
  owner: "Alex", follow_up_date: "", last_contact: iso(i), lost_reason: "", referred_by: "", tags: [type], activities: [], follow_ups: [], created_at: iso(10 + i), updated_at: iso(i),
  fixes, quote_amount: quote,
});
const LEADS = [
  lead(1, "Harbor Plumbing Co", "trades", "visited", "hot", 900, "Site has no https; owner wants to see a mockup."),
  lead(2, "Maple Street Salon", "salon", "fixes_given", "warm", 600, "Booking is by phone only.", ["No online booking", "Hours differ from Google", "No tap-to-call"]),
  lead(3, "Fairview Auto Repair", "trades", "interested", "hot", 1200, "Asked for a quote on a new site.", ["Site is not mobile friendly", "No reviews section", "Slow load"]),
  lead(4, "Corner Bakery Demo", "restaurant", "quoted", "warm", 750, "Quote sent, following up Friday.", ["Menu is a PDF", "No ordering link", "Missing hours"], 750),
  lead(5, "Lakeside Dental Demo", "dental", "won", "hot", 1800, "Signed. Kickoff next week.", ["No https", "No online forms", "Outdated photos"], 1800),
  lead(6, "Pine Ridge Landscaping", "trades", "new", "cold", 500, "Found on a map search."),
  lead(7, "Sunrise Yoga Studio", "fitness", "visited", "warm", 650, "Liked the demo; checking with a partner."),
];
const STOPS = ["Oak Avenue Florist", "Riverside Hardware", "Downtown Tailor", "Greenway Pet Supply", "Bluebird Coffee Demo"].map((name, i) => ({
  id: `demo-stop-${i}`, name, address: `${100 + i * 7} Main St`, city: "Fairview", state: "IL", zip: "12345", phone: `(555) 020-${String(100 + i).slice(-3)}`, email: "", website: "",
  status: i === 0 ? "visited" : "not_visited", date: today, priority: i + 1, notes: "Walk-in visit", notes_log: [], history: [], follow_up_date: "", from_db_id: null,
  converted_lead_id: null, created_at: iso(1), updated_at: iso(0), lat: null, lng: null, rep_id: REP.id, is_square_opportunity: false, decision_maker: null, place_id: null,
  terminals: null, handhelds: null, kds_screens: null, entity_split: null, fixes: [],
}));

async function mock(page: Page) {
  await page.addInitScript(([ref, user]) => {
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({
      access_token: "demo.demo.demo", refresh_token: "demo", token_type: "bearer", expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
  }, [PROJECT_REF, USER] as const);
  await page.route(`${SUPA}/auth/v1/**`, (r) => r.fulfill({ json: USER }));
  await page.route(`${SUPA}/realtime/**`, (r) => r.abort());
  await page.route(`${SUPA}/storage/**`, (r) => r.fulfill({ json: [] }));
  await page.route(`${SUPA}/functions/**`, (r) => r.fulfill({ json: {} }));
  await page.route(`${SUPA}/rest/v1/**`, (r) => {
    const req = r.request();
    const table = new URL(req.url()).pathname.split("/rest/v1/")[1];
    if (req.method() !== "GET" && req.method() !== "HEAD") return r.fulfill({ status: 201, json: [] });
    const single = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    if (table === "reps") return r.fulfill({ json: single ? REP : [REP] });
    if (table === "leads") return r.fulfill({ json: LEADS, headers: { "content-range": `0-${LEADS.length - 1}/${LEADS.length}` } });
    if (table === "canvass_stops") return r.fulfill({ json: STOPS, headers: { "content-range": `0-${STOPS.length - 1}/${STOPS.length}` } });
    if (table.startsWith("rpc/")) return r.fulfill({ json: null });
    if (table === "app_config") return r.fulfill({ json: [{ id: 1 }] });
    return r.fulfill({ json: [], headers: { "content-range": "*/0" } });
  });
}

test("capture screenshots and check for CSP violations", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (m) => { if (/Content.Security.Policy/i.test(m.text())) violations.push(m.text()); });
  await mock(page);
  await page.goto("/");
  await page.getByRole("button", { name: "My Leads" }).first().click();
  await expect(page.getByText(LEADS[0].name).first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/leads.png` });
  await page.getByText(LEADS[3].name).first().click();
  await expect(page.getByTestId("lead-fixes-quote")).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/lead-detail.png` });
  await page.goto("/");
  await page.getByRole("button", { name: "Canvass" }).first().click();
  await expect(page.getByText(STOPS[1].name).first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(400);
  // Crop above the toast stack: the mocked backend has no sync data, so it would show a misleading error toast.
  await page.screenshot({ path: `${OUT}/canvass.png`, clip: { x: 0, y: 0, width: 412, height: 700 } });
  expect(violations, violations.join("\n")).toEqual([]);
});
