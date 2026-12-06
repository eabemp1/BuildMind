/**
 * e2e/discovery-approval.spec.ts: signed-in approval of a Discovery check, on an ISOLATED STAGING deploy only.
 *
 * Proves, in a real browser: the founder signs in, explores with synthetic evidence (the paid research response is replaced in the
 * browser, so no provider is called and DISCOVERY_LIVE_RESEARCH stays off), approves a check for ONE KNOWN project (chosen by id), and
 * the check is still the Today task after browser storage is cleared, that same project is selected again through Projects, and Today
 * is opened and reloaded. Third-party traffic is blocked: only the staging host and Supabase are reachable from the page.
 *
 * Opt-in and guarded. It never runs unless ALL of these are set, and it refuses the production host:
 *   E2E_DISCOVERY_STAGING=1
 *   PLAYWRIGHT_BASE_URL=https://<isolated staging preview>   (that deploy needs NEXT_PUBLIC_DISCOVERY_ENABLED=1)
 *   E2E_TEST_EMAIL / E2E_TEST_PASSWORD                       (the staging test account)
 *   E2E_PROJECT_ID=<uuid>                                    (one of that account's projects with NO chosen Break test pinned)
 *   E2E_ALLOWED_HOSTS=host1,host2                            (optional extra hosts the page may reach; staging host and *.supabase.co are always allowed)
 *   npx playwright test e2e/discovery-approval.spec.ts
 * The test account's Today task for the day IS replaced (the test confirms the replacement prompt if there is one).
 */
import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import { fakeResearchResult, FIXTURE_BUYER, FIXTURE_PLACE, FIXTURE_CHECK } from "./fixtures/discoveryEvidence";

const base = process.env.PLAYWRIGHT_BASE_URL ?? "";
const host = (() => { try { return new URL(base).hostname; } catch { return ""; } })();
const PROD = /^(www\.)?buildmind\.live$/i;
const PROJECT_ID = process.env.E2E_PROJECT_ID ?? "";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const allowedHost = (h: string) => h === host || /(^|\.)supabase\.co$/i.test(h) || (process.env.E2E_ALLOWED_HOSTS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).includes(h.toLowerCase());
const ready = UUID.test(PROJECT_ID) && process.env.E2E_DISCOVERY_STAGING === "1" && Boolean(host) && !PROD.test(host) && Boolean(process.env.E2E_TEST_EMAIL) && Boolean(process.env.E2E_TEST_PASSWORD);

test.describe("discovery approval on staging", () => {
  test.skip(!ready, "Set E2E_DISCOVERY_STAGING=1, PLAYWRIGHT_BASE_URL (not production), E2E_TEST_EMAIL, E2E_TEST_PASSWORD and E2E_PROJECT_ID (a uuid).");

  test("approved check is saved to Today and survives a reload", async ({ page, context }) => {
    const paidCalls: string[] = [];
    let researchServed = 0;
    // Third-party traffic is blocked (registered first, so the specific routes below take precedence for their own URLs).
    const blocked = new Set<string>();
    await context.route(/^https?:/, (route) => { const h = new URL(route.request().url()).hostname; if (allowedHost(h)) return route.fallback(); blocked.add(h); return route.abort(); });
    // No paid provider can be reached from this test: AI routes are refused in the browser, and research is the synthetic fixture.
    await context.route("**/api/ai/**", (route) => { paidCalls.push(route.request().url()); return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ success: false, error: "blocked by the browser test" }) }); });
    await context.route("**/api/discovery/research", (route) => { researchServed++; return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, result: fakeResearchResult() }) }); });

    await signIn(page);
    const res = await page.goto("/discover");
    expect(res?.status(), "/discover is 404: the staging deploy needs NEXT_PUBLIC_DISCOVERY_ENABLED=1").not.toBe(404);

    await page.getByRole("button", { name: /Help me find a problem/ }).click();
    await page.getByLabel(/Which people or businesses/).fill(FIXTURE_BUYER);
    await page.getByLabel(/Where are those buyers/).fill(FIXTURE_PLACE);
    await page.getByRole("button", { name: /Find evidence/ }).click();
    await page.getByRole("button", { name: /Search for evidence/ }).first().click();
    await page.getByRole("button", { name: /Prepare this check/ }).first().click();

    await page.getByLabel(/The check, in your words/).fill(FIXTURE_CHECK);
    // Wait for the known project to load into the picker, then choose it by id (never "the first option").
    const select = page.getByLabel(/Which project is it for/);
    await expect(select.locator(`option[value="${PROJECT_ID}"]`), "the known staging project did not load: wrong E2E_PROJECT_ID or account?").toHaveCount(1, { timeout: 20_000 });
    await select.selectOption(PROJECT_ID);
    await expect(select).toHaveValue(PROJECT_ID);

    const isApproval = (r: { url(): string; request(): { method(): string; postData(): string | null } }) => {
      if (!r.url().endsWith("/api/discovery/decide") || r.request().method() !== "POST") return false;
      try { return JSON.parse(r.request().postData() ?? "{}").projectId === PROJECT_ID; } catch { return false; }
    };
    const decides: { status: number; body: { ok?: boolean; pinned?: boolean } }[] = [];
    page.on("response", async (r) => { if (isApproval(r)) decides.push({ status: r.status(), body: await r.json().catch(() => ({})) }); });
    const accepted = page.waitForResponse((r) => isApproval(r) && r.status() === 200, { timeout: 20_000 });
    await page.getByRole("button", { name: /Put this on Today/ }).click();

    const dialog = page.getByRole("alertdialog", { name: /Replace the task on Today/ });
    const done = page.getByRole("status").filter({ hasText: /Done\./ });
    await expect(dialog.or(done)).toBeVisible({ timeout: 15_000 });
    if (await dialog.isVisible()) await dialog.getByRole("button", { name: /Replace it/ }).click();
    const approval = await accepted;
    expect((await approval.json()).ok, "the approval request for the known project was not accepted").toBe(true);
    expect(decides.some((d) => d.status === 409 && d.body.pinned), "this project has a chosen Break test pinned: use a project without one").toBe(false);
    await expect(done).toBeVisible({ timeout: 15_000 });

    // Read Today back from the server: clear browser storage, make the SAME project current from Projects, open Today, then reload.
    await page.goto("/today");
    await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* ignore */ } });
    const callsAfterClearing = paidCalls.length; // from here on, Today must read the saved check, not generate one
    await page.goto("/projects");
    const card = page.locator("li").filter({ has: page.locator(`a[href="/projects/${PROJECT_ID}"]`) }).first();
    await expect(card, "the known project is not listed on Projects").toBeVisible({ timeout: 20_000 });
    const projectName = ((await card.locator("h2").first().textContent()) ?? "").trim();
    // Choosing it saves the current project in this browser and on the server; wait for both before leaving the page.
    const persisted = page.waitForResponse((r) => r.url().includes("/api/user/behavior-state") && r.request().method() === "PATCH" && (r.request().postData() ?? "").includes(PROJECT_ID), { timeout: 15_000 });
    await card.getByRole("button", { name: /More options for/ }).click();
    await card.getByRole("button", { name: /Make this the current project/ }).click();
    await expect(card.getByText("Current", { exact: true }), "the project never showed Current").toBeVisible({ timeout: 15_000 });
    expect((await persisted).ok(), "the current project was not saved").toBe(true);

    await page.goto("/today");
    await expect(page.getByText(FIXTURE_CHECK).first()).toBeVisible({ timeout: 20_000 });
    // The saved task belongs to the project we chose (the server's copy, read with the signed-in session).
    const saved = await (await page.request.get("/api/user/behavior-state?keys=today_action_cache")).json() as { values?: { today_action_cache?: { projectId?: string; data?: { action?: string } } } };
    expect(saved.values?.today_action_cache?.projectId, `Today's saved task is not for ${projectName || PROJECT_ID}`).toBe(PROJECT_ID);
    expect(saved.values?.today_action_cache?.data?.action).toBe(FIXTURE_CHECK);

    await page.reload();
    await expect(page.getByText(FIXTURE_CHECK).first()).toBeVisible({ timeout: 20_000 });
    expect(paidCalls.slice(callsAfterClearing).filter((u) => u.includes("today-action")), "Today generated a replacement instead of reading the approved check").toEqual([]);
    test.info().annotations.push({ type: "blocked third-party hosts", description: [...blocked].join(", ") || "none" });
    expect(researchServed).toBeGreaterThan(0); // the synthetic fixture, not a provider, supplied the evidence
  });
});
