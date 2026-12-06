/**
 * e2e/discovery-approval.spec.ts: signed-in approval of a Discovery check, on an ISOLATED STAGING deploy only.
 *
 * Proves, in a real browser: the founder signs in, explores with synthetic evidence (the paid research response is replaced in the
 * browser, so no provider is called and DISCOVERY_LIVE_RESEARCH stays off), approves a check for one of the account's projects, and the
 * check is still the Today task after a reload with browser storage cleared (so Today is read back from the server).
 *
 * Opt-in and guarded. It never runs unless ALL of these are set, and it refuses the production host:
 *   E2E_DISCOVERY_STAGING=1
 *   PLAYWRIGHT_BASE_URL=https://<isolated staging preview>   (that deploy needs NEXT_PUBLIC_DISCOVERY_ENABLED=1)
 *   E2E_TEST_EMAIL / E2E_TEST_PASSWORD                       (the staging test account, with at least one project)
 *   npx playwright test e2e/discovery-approval.spec.ts
 * The test account's Today task for the day IS replaced (the test confirms the replacement prompt if there is one).
 */
import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";
import { fakeResearchResult, FIXTURE_BUYER, FIXTURE_PLACE, FIXTURE_CHECK } from "./fixtures/discoveryEvidence";

const base = process.env.PLAYWRIGHT_BASE_URL ?? "";
const host = (() => { try { return new URL(base).hostname; } catch { return ""; } })();
const PROD = /^(www\.)?buildmind\.live$/i;
const ready = process.env.E2E_DISCOVERY_STAGING === "1" && Boolean(host) && !PROD.test(host) && Boolean(process.env.E2E_TEST_EMAIL) && Boolean(process.env.E2E_TEST_PASSWORD);

test.describe("discovery approval on staging", () => {
  test.skip(!ready, "Set E2E_DISCOVERY_STAGING=1, PLAYWRIGHT_BASE_URL (not production), E2E_TEST_EMAIL and E2E_TEST_PASSWORD.");

  test("approved check is saved to Today and survives a reload", async ({ page, context }) => {
    const paidCalls: string[] = [];
    let researchServed = 0;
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
    const select = page.getByLabel(/Which project is it for/);
    const options = await select.locator("option").all();
    expect(options.length, "the staging test account needs at least one project").toBeGreaterThan(1);
    await select.selectOption({ index: 1 });
    await page.getByRole("button", { name: /Put this on Today/ }).click();

    const dialog = page.getByRole("alertdialog", { name: /Replace the task on Today/ });
    const done = page.getByRole("status").filter({ hasText: /Done\./ });
    await expect(dialog.or(done)).toBeVisible({ timeout: 15_000 });
    if (await dialog.isVisible()) await dialog.getByRole("button", { name: /Replace it/ }).click();
    await expect(done).toBeVisible({ timeout: 15_000 });

    // Read Today back from the server: clear browser storage first so a local cache cannot answer for it.
    await page.goto("/today");
    await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* ignore */ } });
    const callsBeforeReload = paidCalls.length;
    await page.reload();
    await expect(page.getByText(FIXTURE_CHECK).first()).toBeVisible({ timeout: 20_000 });
    expect(paidCalls.slice(callsBeforeReload).filter((u) => u.includes("today-action")), "Today regenerated its task instead of reading the approved one").toEqual([]);
    expect(researchServed).toBeGreaterThan(0); // the synthetic fixture, not a provider, supplied the evidence
  });
});
