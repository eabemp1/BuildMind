/**
 * e2e/find-customers-smoke.spec.ts: Find Customers smoke test with SYNTHETIC lead responses. Opt-in, guarded, never searches.
 *
 * What it checks, in a real browser (the lead API responses are replaced in the browser, so the server's search, model and database
 * are never used):
 *   1. a snippet-only result shows no draft and no Copy button;
 *   2. a legacy (unversioned) failed run asks for a fresh search and offers no Retry;
 *   3. a prospect with an opened source and a verified contact route shows its draft and copies it.
 * Every write the page attempts is refused in the browser and never reaches a server. It fails if the page requests a search, a retry,
 * a model route, any write other than the app's background analytics and remembered-settings calls, or any host other than the one under test.
 *
 * Where it runs (it refuses anything else, and always refuses the production host):
 *   LOCAL:   PLAYWRIGHT_BASE_URL=http://localhost:3006 (default) from `DEV_AUTH_ENABLED=1 npm run dev -- -p 3006`, no Supabase.
 *            The local dev sign-in cookie and a synthetic project are set in the browser; nothing is stored anywhere.
 *   PREVIEW: only when E2E_FC_STAGING_VERIFIED=<that exact host> says you checked that this deploy uses the isolated staging
 *            database. Needs E2E_TEST_EMAIL / E2E_TEST_PASSWORD for a staging test account. A preview without that is skipped.
 *   E2E_FIND_CUSTOMERS=1 npx playwright test e2e/find-customers-smoke.spec.ts
 */
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { signIn } from "./helpers";

const base = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3006";
const host = (() => { try { return new URL(base).hostname; } catch { return ""; } })();
const PROD = /(^|\.)buildmind\.live$/i;
const isLocal = host === "localhost" || host === "127.0.0.1";
const verified = !isLocal && process.env.E2E_FC_STAGING_VERIFIED === host && Boolean(process.env.E2E_TEST_EMAIL) && Boolean(process.env.E2E_TEST_PASSWORD);
const ready = process.env.E2E_FIND_CUSTOMERS === "1" && Boolean(host) && !PROD.test(host) && (isLocal || verified);

const LEGACY = "This search was saved by an older version, so I can't verify how its pages were read. Run it again.";
const row = (id: string, name: string, payload: Record<string, unknown>) => ({
  id, lead_name: name, lead_kind: "business", lead_url: `https://${id}.example/`, status: "saved", channel: null, country: "Ghana", city: "Accra",
  created_at: "2026-12-05T10:00:00Z", payload: { location: "confirmed", why_fit: "Matches job seekers with employers.", evidence: "matches job seekers with employers in Accra, Ghana", ...payload },
});
const SNIPPET_ONLY = row("osu", "Osu Recruitment", { tier: "no_contact", source: "snippet", first_message: "Hello Osu Recruitment, SYNTHETIC-SNIPPET-DRAFT." });
const OPENED = row("accra", "Accra Staffing Ltd", { tier: "ready", source: "page", how_to_reach: "Email hello@accrastaff.example", first_message: "Hello Accra Staffing, SYNTHETIC-OPENED-DRAFT one question about how you place graduates." });
const okRun = { id: "r1", status: "done", lead_count: 1, reason: null, error: null, stats: {}, product: null, retryable: false };

async function guard(context: BrowserContext, leadsBody: object) {
  const seen = { writes: [] as string[], searches: [] as string[], models: [] as string[], external: new Set<string>() };
  // Everything is refused unless it is the page host; unknown API reads get an empty answer so no server or database is touched.
  await context.route(/^https?:/, (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== host) { seen.external.add(u.hostname); return route.abort(); }
    return route.fallback();
  });
  await context.route("**/api/**", (route) => {
    const r = route.request(); const url = r.url();
    if (r.method() !== "GET") seen.writes.push(`${r.method()} ${new URL(url).pathname}`);
    if (/\/api\/leads\/(find|retry)\b/.test(url)) seen.searches.push(url);
    if (/\/api\/ai\//.test(url)) seen.models.push(url);
    if (r.method() !== "GET" || /\/api\/(ai|leads\/(find|retry))\b/.test(url)) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ ok: false, error: "blocked by the browser test" }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, values: {} }) });
  });
  await context.route(/\/api\/leads\?/, (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(leadsBody) })
    : route.fallback());
  return seen;
}

async function open(page: Page, context: BrowserContext) {
  if (isLocal) {
    await context.addCookies([{ name: "bm_dev_auth", value: "1", url: base }, { name: "bm_dev_onboarded", value: "1", url: base }]);
    await page.addInitScript(() => {
      localStorage.setItem("bm_dev_auth", "1");
      localStorage.setItem("bm_dev_project", JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", name: "PotentialOS", target_users: "talent matchers in Ghana", description: "Synthetic project for a browser test", stage: "mvp" }));
      localStorage.setItem("bm_active_project_id", "11111111-1111-4111-8111-111111111111");
    });
  } else await signIn(page);
  await page.goto("/customers");
  await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 30_000 });
}
// Every write is refused in the browser and never reaches a server. The app's own background writes (analytics, remembered settings)
// are tolerated; any write to the lead data, a search, a retry or a model call fails the test.
const BACKGROUND = /^(POST \/api\/analytics\/funnel|PATCH \/api\/user\/behavior-state)$/;
function noSearchNoLeadWrites(seen: { writes: string[]; searches: string[]; models: string[] }) {
  expect(seen.searches, "a search or retry was requested").toEqual([]);
  expect(seen.models, "a model route was requested").toEqual([]);
  expect(seen.writes.filter((w) => !BACKGROUND.test(w)), "an unexpected write was attempted (refused in the browser)").toEqual([]);
}
// Third-party hosts are aborted. Only the web-font stylesheet is expected (and harmless); anything else fails the test.
const isNotFont = (h: string) => !/^fonts\.(googleapis|gstatic)\.com$/.test(h);
const copyButtons = (page: Page) => page.getByRole("button", { name: /Copy message/ });

test.describe("find customers smoke (synthetic, no search)", () => {
  test.skip(!ready, "Set E2E_FIND_CUSTOMERS=1 and run against localhost, or a non-production preview with E2E_FC_STAGING_VERIFIED=<host> plus the staging test account.");

  test("1. a snippet-only result has no draft and no Copy button", async ({ page, context }) => {
    const seen = await guard(context, { ok: true, working: [], run: okRun, oneoffs: [], leads: [SNIPPET_ONLY] });
    await open(page, context);
    await expect(page.getByText("Osu Recruitment")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/local prospect to verify/i).first()).toBeVisible();
    await expect(page.getByText(/Their page was not opened here/)).toBeVisible();
    await expect(page.getByText("SYNTHETIC-SNIPPET-DRAFT")).toHaveCount(0);
    await expect(copyButtons(page)).toHaveCount(0);
    noSearchNoLeadWrites(seen);
    expect([...seen.external].filter(isNotFont)).toEqual([]);
  });

  test("2. a legacy run asks for a fresh search and offers no Retry", async ({ page, context }) => {
    const seen = await guard(context, { ok: true, working: [], oneoffs: [], leads: [], run: { id: "r2", status: "failed", lead_count: 0, reason: null, error: LEGACY, stats: {}, product: null, retryable: false } });
    await open(page, context);
    await expect(page.getByText(LEGACY)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: /Retry writing the leads/ })).toHaveCount(0);
    await expect(copyButtons(page)).toHaveCount(0);
    noSearchNoLeadWrites(seen);
    expect([...seen.external].filter(isNotFont)).toEqual([]);
  });

  test("3. a prospect with an opened source and a verified contact can copy its draft", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    const seen = await guard(context, { ok: true, working: [], run: okRun, oneoffs: [], leads: [OPENED] });
    await open(page, context);
    await expect(page.getByText("Accra Staffing Ltd")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/SYNTHETIC-OPENED-DRAFT/)).toBeVisible();
    await expect(copyButtons(page)).toHaveCount(1);
    await copyButtons(page).click();
    await expect(page.getByRole("button", { name: /Copied/ })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("SYNTHETIC-OPENED-DRAFT");
    noSearchNoLeadWrites(seen);
    expect([...seen.external].filter(isNotFont)).toEqual([]);
  });
});
