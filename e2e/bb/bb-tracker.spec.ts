// BuildBridge Prospects: sign-in, data lockdown, pipeline stages, 3 fixes + quote.
import { test, expect, type Page, type Request } from "@playwright/test";
import { PROJECT_REF, USER, REP, LEAD, STOP, BB_STAGE_LABELS } from "./fixtures/bb";

const SUPA = `https://${PROJECT_REF}.supabase.co`;
const API = process.env.API_ORIGIN ?? "https://prospects.example.com";
const BANNED = /Mailchimp|Current POS|\bPOS\b|Square|Handheld|KDS|Stations/;

async function mockSignedIn(page: Page, writes: { url: string; method: string; body: unknown }[]) {
  await page.addInitScript(([ref, user]) => {
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({
      access_token: "e2e.e2e.e2e", refresh_token: "e2e", token_type: "bearer",
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
  }, [PROJECT_REF, USER] as const);
  await page.route(`${SUPA}/auth/v1/**`, (r) => r.fulfill({ json: USER }));
  await page.route(`${SUPA}/realtime/**`, (r) => r.abort());
  await page.route(`${SUPA}/storage/**`, (r) => r.fulfill({ json: [] }));
  await page.route(`${SUPA}/functions/**`, (r) => r.fulfill({ json: {} }));
  await page.route(`${SUPA}/rest/v1/**`, (r) => {
    const req: Request = r.request();
    const url = new URL(req.url());
    const table = url.pathname.split("/rest/v1/")[1];
    if (req.method() !== "GET" && req.method() !== "HEAD") {
      writes.push({ url: req.url(), method: req.method(), body: req.postDataJSON() });
      return r.fulfill({ status: 201, json: [] });
    }
    if (table === "reps") {
      const single = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      return r.fulfill({ json: single ? REP : [REP] });
    }
    if (table === "leads") return r.fulfill({ json: [LEAD], headers: { "content-range": "0-0/1" } });
    if (table === "canvass_stops") return r.fulfill({ json: [STOP], headers: { "content-range": "0-0/1" } });
    if (table.startsWith("rpc/")) return r.fulfill({ json: null });
    if (table === "app_config") return r.fulfill({ json: [{ id: 1 }] });
    return r.fulfill({ json: [], headers: { "content-range": "*/0" } });
  });
}

test("sign-in screen is BuildBridge, email + password, no Google", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("BuildBridge Prospects");
  await expect(page.getByRole("heading", { name: "BuildBridge Prospects" })).toBeVisible();
  await expect(page.getByPlaceholder("Email")).toBeVisible();
  await expect(page.getByPlaceholder("Password")).toBeVisible();
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/Google/);
});

test("no password: a BuildBridge sign-in link is requested from our own API", async ({ page }) => {
  let body: Record<string, unknown> | null = null;
  let supabaseOtp = false;
  await page.route(`${SUPA}/auth/v1/otp**`, async (r) => { supabaseOtp = true; await r.fulfill({ json: {} }); });
  await page.route("**/api/send-link", async (r) => { body = r.request().postDataJSON(); await r.fulfill({ json: { ok: true } }); });
  await page.goto("/");
  await page.getByPlaceholder("Email").fill("owner@example.test");
  await page.getByTestId("email-link").click();
  await expect(page.getByTestId("link-sent")).toBeVisible();
  expect(body).toMatchObject({ email: "owner@example.test" });
  expect(supabaseOtp).toBe(false);
});

test("signed-out visitors cannot read the prospect data", async ({ request }) => {
  test.skip(!!process.env.OFFLINE, "needs the network");
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  test.skip(!key, "VITE_SUPABASE_ANON_KEY not set");
  const res = await request.get(`${SUPA}/rest/v1/leads?select=id&limit=1`, {
    headers: { apikey: key!, "Accept-Profile": "bb_prospect" },
  });
  expect(res.status()).toBe(401);
});

test("pipeline shows BuildBridge stages; 3 fixes and quote save on a lead", async ({ page }) => {
  const writes: { url: string; method: string; body: unknown }[] = [];
  await mockSignedIn(page, writes);
  await page.goto("/");
  await page.getByRole("button", { name: "My Leads" }).first().click();
  await page.getByText(LEAD.name).first().click();
  const panel = page.getByTestId("lead-fixes-quote");
  await expect(panel).toBeVisible();
  const drawerText = await page.locator("body").innerText();
  expect(drawerText).not.toMatch(/Current POS|Stations|Handhelds/);
  for (const label of BB_STAGE_LABELS) await expect(page.getByRole("button", { name: label, exact: true }).first()).toBeVisible();
  await page.getByTestId("fix-1").fill("Site has no https");
  await page.getByTestId("fix-2").fill("No tap-to-call button");
  await page.getByTestId("fix-3").fill("Hours don't match Google");
  await page.getByTestId("quote-amount").fill("750");
  await page.getByTestId("fix-1").focus();
  await expect.poll(() => JSON.stringify(writes), { timeout: 10000 }).toContain("No tap-to-call button");
  await expect.poll(() => JSON.stringify(writes), { timeout: 10000 }).toContain('"quote_amount":750');
});

test("today's walk-in stops show on Canvass without coordinates", async ({ page }) => {
  await mockSignedIn(page, []);
  await page.goto("/");
  await page.getByRole("button", { name: "Canvass" }).first().click();
  await expect(page.getByText(STOP.name).first()).toBeVisible({ timeout: 15000 });
});

test("signed-in tabs show no POS or Mailchimp text", async ({ page }) => {
  await mockSignedIn(page, []);
  await page.goto("/");
  for (const tab of ["Today", "Canvass", "My Leads", "Route", "Settings"]) {
    const btn = page.getByRole("button", { name: tab, exact: true }).first();
    if (!(await btn.count())) continue;
    await btn.click();
    await page.waitForTimeout(400);
    expect(await page.locator("body").innerText(), tab).not.toMatch(BANNED);
  }
});

test.describe("bb-prospects API (live)", () => {
  test.skip(!!process.env.OFFLINE, "needs the network");
  const post = (request: import("@playwright/test").APIRequestContext, path: string, data: unknown, headers: Record<string, string> = {}) =>
    request.post(`${API}/api/${path}`, { data, headers: { Origin: "https://prospects.example.com", ...headers } });

  test("AI, places and ingest-token endpoints refuse signed-out callers", async ({ request }) => {
    for (const path of ["rank", "ask", "extract", "places/searchText", "ingest-token"]) {
      expect((await post(request, path, {})).status(), path).toBe(401);
    }
  });
  test("ingest-tracks refuses a bad secret", async ({ request }) => {
    expect((await post(request, "ingest-tracks", { location: [] }, { "X-Ingest-Secret": "nope" })).status()).toBe(401);
  });
  test("send-link rejects junk and gives non-reps the same reply (no mail sent)", async ({ request }) => {
    expect((await post(request, "send-link", { email: "nope" })).status()).toBe(400);
    const r = await post(request, "send-link", { email: "nobody@example.test" });
    expect(r.status()).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });
  test("other origins are refused", async ({ request }) => {
    const r = await request.post(`${API}/api/send-link`, { data: { email: "nobody@example.test" }, headers: { Origin: "https://evil.example" } });
    expect(r.status()).toBe(403);
  });
});
