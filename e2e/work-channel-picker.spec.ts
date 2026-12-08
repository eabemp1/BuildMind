/**
 * e2e/work-channel-picker.spec.ts: Today -> Work -> choose channel -> copy -> reopen, in a real browser, with SYNTHETIC data.
 * Opt-in and local only (it refuses any host but localhost). The prep API is replaced in the browser by a small in-memory stand-in,
 * so no database, search or model is used; the rewrite route is refused and the test fails if the page calls it. Nothing is sent.
 *   DEV_AUTH_ENABLED=1 NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-not-a-key npm run dev -- -p 3006
 *   E2E_WORK_CHANNEL=1 npx playwright test e2e/work-channel-picker.spec.ts
 */
import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const base = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3006";
const host = (() => { try { return new URL(base).hostname; } catch { return ""; } })();
const ready = process.env.E2E_WORK_CHANNEL === "1" && (host === "localhost" || host === "127.0.0.1");

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const D1 = "99999999-0000-4000-8000-000000000001";
const D2 = "99999999-0000-4000-8000-000000000002";
const TASK = "Message three founders about how they pick what to drop";
const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

type Row = { id: string; project: string; text: string; finalText: string | null; channel?: string };
function server(context: BrowserContext, activeProject: () => string) {
  const rows: Record<string, Row> = {
    [D1]: { id: D1, project: P1, text: "Hi Sam, how do you pick what to drop when a week goes wrong?", finalText: null },
    [D2]: { id: D2, project: P2, text: "Hi Ama, what do you cut first when a week goes wrong?", finalText: null, channel: "email" },
  };
  const seen = { models: [] as string[], writes: [] as string[], external: new Set<string>(), workLinks: [] as string[] };
  const json = (route: import("@playwright/test").Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  const prepOf = (r: Row) => ({ id: r.id, matchesToday: true, day: day(), cached: true, kind: "outreach", chosenVariant: r.finalText ? "v1" : null, finalText: r.finalText, status: "prepared", outcome: null, corrections: 0, learned: [], performance: null,
    prepared: { kind: "outreach", title: "Outreach", summary: "", sections: [], facts: [], needs: [], learned: [], platform: "other", ...(r.channel ? { channel: r.channel } : {}), variants: [{ id: "v1", label: "Personal", text: r.text }] } });
  return context.route(/^https?:/, async (route) => {
    const req = route.request(); const u = new URL(req.url());
    if (u.hostname !== host) { seen.external.add(u.hostname); return route.abort(); }
    if (!u.pathname.startsWith("/api/")) return route.fallback();
    const p = u.pathname; const body = req.postData() ? JSON.parse(req.postData()!) : {};
    if (req.method() !== "GET") seen.writes.push(`${req.method()} ${p}`);
    if (p === "/api/user/behavior-state" && req.method() === "GET") return json(route, { ok: true, values: { active_project_id: activeProject(), today_action_cache: { date: day(), projectId: activeProject(), stage: "Idea", data: { action: TASK, message: "Hi", why: "Talk to people", time: "20 min", missionKind: "outreach" } } } });
    if (p === "/api/today/draft") { const proj = u.searchParams.get("project"); const r = Object.values(rows).find((x) => x.project === proj); return json(route, { ok: true, draft: r ? { id: r.id, instance: `inst-${r.id}`, variants: [1], sections: [] } : null }); }
    if (p === "/api/ai/prep") { const r = rows[body.prepId]; if (!r) return json(route, { ok: false, error: "nf" }, 404); if (body.expectProject && body.expectProject !== r.project) return json(route, { ok: false, error: "That draft belongs to a different project, so it was not opened here." }, 409); return json(route, { ok: true, prep: prepOf(r) }); }
    if (p === "/api/ai/prep/record") { const r = rows[body.id]; if (body.event === "channel") r.channel = body.channel; else if (typeof body.finalText === "string") r.finalText = body.finalText; return json(route, { ok: true }); }
    if (p === "/api/ai/usage-status") return json(route, { ok: true }); // a read-only counter, not a model call
    if (/\/api\/ai\//.test(p)) { seen.models.push(p); return json(route, { ok: false, error: "blocked by test" }, 403); }
    if (req.method() !== "GET") return json(route, { ok: true });
    return json(route, { ok: true, values: {} });
  }).then(() => ({ rows, seen }));
}
async function signedIn(page: Page, context: BrowserContext, project: string) {
  await context.addCookies([{ name: "bm_dev_auth", value: "1", url: base }, { name: "bm_dev_onboarded", value: "1", url: base }]);
  await page.addInitScript((id) => {
    localStorage.setItem("bm_dev_auth", "1");
    localStorage.setItem("bm_tour_v3", JSON.stringify({ status: "skipped", step: 0, at: "2026-12-01T00:00:00Z", v: 1 })); // no onboarding tour over the page
    localStorage.setItem("bm_dev_project", JSON.stringify({ id, name: "Synthetic", target_users: "founders", description: "Synthetic project for a browser test", stage: "idea" }));
    localStorage.setItem("buildmind_active_project_id", id);
  }, project);
}
const isNotFont = (h: string) => !/^fonts\.(googleapis|gstatic)\.com$/.test(h);

test.use({ video: { mode: "on", size: { width: 1000, height: 720 } }, viewport: { width: 1000, height: 720 } });

test.describe.configure({ timeout: 150_000 });

test.describe("work channel picker (synthetic, local)", () => {
  test.skip(!ready, "Set E2E_WORK_CHANNEL=1 and run against localhost.");

  test("Today -> Work -> choose channel -> copy -> reopen", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    const { rows, seen } = await server(context, () => P1);
    await signedIn(page, context, P1);
    await page.goto("/today");
    const cta = page.getByRole("button", { name: /BuildMind drafted|BuildMind can draft this for you/ }).first();
    await expect(cta).toBeVisible({ timeout: 45_000 });
    await cta.click();
    // The link carries the exact project and draft, and no channel (Today has none it can trust).
    await page.waitForURL(/\/work\?/);
    const u = new URL(page.url());
    expect(u.searchParams.get("project")).toBe(P1);
    expect(u.searchParams.get("prep")).toBe(D1);
    expect(u.searchParams.get("src")).toBe("today");
    expect(u.searchParams.get("inst")).toBe(`inst-${D1}`);
    expect(u.searchParams.get("ch")).toBeNull();
    const pill = page.locator(".bm-ch-pill");
    await expect(pill).toHaveText("Choose channel", { timeout: 20_000 });
    const editor = page.getByRole("textbox", { name: /draft/i }).first();
    await editor.fill("Hi Sam, what did you drop last time a week went wrong, and why?");
    await editor.blur();
    await pill.click();
    await page.getByRole("option", { name: /WhatsApp/ }).click();
    await expect(pill).toContainText("WhatsApp");
    await expect(page.getByRole("button", { name: "Copy WhatsApp draft" })).toBeVisible();
    await expect(editor).toHaveValue("Hi Sam, what did you drop last time a week went wrong, and why?");
    await page.getByRole("button", { name: "Copy WhatsApp draft" }).click();
    await expect(page.getByText(/Nothing was sent/)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Hi Sam, what did you drop last time a week went wrong, and why?");
    expect(rows[D1].channel).toBe("whatsapp");
    // Reopen: a full reload of the same Work link.
    await page.reload();
    await expect(page.locator(".bm-ch-pill")).toContainText("WhatsApp", { timeout: 20_000 });
    await expect(page.getByRole("textbox", { name: /draft/i }).first()).toHaveValue("Hi Sam, what did you drop last time a week went wrong, and why?");
    expect(seen.models).toEqual([]);
    expect([...seen.external].filter(isNotFont)).toEqual([]);
  });

  test("a second project with the same task wording keeps its own channel and text; a channel in the link is honoured only when the draft has none", async ({ page, context }) => {
    const { rows } = await server(context, () => P1);
    await signedIn(page, context, P1);
    const link = (project: string, prep: string, ch = "") => `/work?task=${encodeURIComponent(TASK)}&project=${project}&prep=${prep}&mk=outreach${ch ? `&ch=${ch}` : ""}`;
    await page.goto(link(P1, D1, "linkedin_dm"));
    await expect(page.locator(".bm-ch-pill")).toContainText("LinkedIn DM", { timeout: 30_000 });
    expect(rows[D1].channel).toBe("linkedin_dm");
    await page.goto(link(P2, D2, "linkedin_dm"));
    await expect(page.locator(".bm-ch-pill")).toContainText("Email", { timeout: 30_000 });
    await expect(page.getByLabel("Email subject")).toBeVisible();
    expect(rows[D2].channel).toBe("email");
    // A link that names project 2 but draft 1 is refused, not shown.
    await page.goto(link(P2, D1));
    await expect(page.getByText(/different project/)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".bm-ch-pill")).toHaveCount(0);
  });

  test("keyboard, small screen and reduced motion", async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { rows } = await server(context, () => P1);
    await signedIn(page, context, P1);
    await page.goto(`/work?task=${encodeURIComponent(TASK)}&project=${P1}&prep=${D1}&mk=outreach`);
    const pill = page.locator(".bm-ch-pill");
    await expect(pill).toHaveText("Choose channel", { timeout: 30_000 });
    await pill.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("listbox");
    await expect(menu).toBeVisible();
    // On a phone the menu is a sheet fixed to the bottom edge, with icons and text labels.
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeLessThanOrEqual(1); expect(box.width).toBeGreaterThanOrEqual(388);
    expect(box.y + box.height).toBeGreaterThanOrEqual(779);
    await expect(menu.locator("svg")).toHaveCount(3);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(pill).toBeFocused();
    expect(rows[D1].channel).toBeUndefined();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(pill).toContainText("Email");
    await expect(pill).toBeFocused();
    expect(rows[D1].channel).toBe("email");
    // Reduced motion: no animation on the changed draft area.
    expect(await page.locator("textarea").first().evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    // No horizontal scroll at phone width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: process.env.E2E_SHOT_DIR ? `${process.env.E2E_SHOT_DIR}/phone-email.png` : undefined });
  });
});
