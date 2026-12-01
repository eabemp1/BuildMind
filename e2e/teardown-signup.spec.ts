import { expect, test } from "@playwright/test";

const idea = "A private inventory tool for local grocers, with stock tracking.";

test("teardown header goes straight to sign-up while Sign in remains available", async ({ page }) => {
  await page.route("**/api/analytics/funnel-event", (route) => route.fulfill({ json: { ok: true } }));
  await page.goto("/break");
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/auth/login");
  await page.getByRole("link", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/login\?tab=signup$/);
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
});

test("preview and signup preserve first touch without sending idea text to analytics or URLs", async ({ page }) => {
  const events: Record<string, string>[] = [];
  // Only the preview and analytics network boundaries are stubbed.
  await page.route("**/api/analytics/funnel-event", (route) => {
    events.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/ai/break-public", (route) => route.fulfill({ json: {
    success: true, preview: true, needsAccount: true, data: {
      verdict: "Talk to a grocer first.", survival_probability: 45,
      kill_reasons: ["Demand is untested"], survive_reasons: ["Clear audience"],
      brutal_advice: "Talk to a grocer.", differentiation_plan: [],
      weakest: { label: "Demand", test: "Talk to one grocer." },
    },
  } }));
  await page.route("**/api/break-runs", (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto("/break?utm_source=youtube&utm_campaign=first_customers");
  await page.getByRole("textbox", { name: "What are you building?" }).fill(idea);
  await page.getByRole("button", { name: "Run the test" }).click();
  await page.getByRole("link", { name: "Create a free account" }).click();
  await expect(page).toHaveURL(/\/auth\/login\?tab=signup$/);
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect.poll(() => events.map(({ step }) => step)).toEqual([
    "teardown_view", "teardown_preview_completed", "teardown_signup_click",
  ]);
  for (const event of events) {
    expect(event).toMatchObject({ source: "youtube", campaign: "first_customers", vid: events[0].vid });
    expect(event.vid).toBeTruthy();
    expect(JSON.stringify(event)).not.toContain(idea);
  }
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bm_teardown_draft") ?? "null")?.idea)).toBe(idea);
});
