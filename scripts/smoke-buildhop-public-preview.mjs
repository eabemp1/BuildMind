// Run against an actual production build with fixture settings, never live.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
const port = 3018;
const base = `http://127.0.0.1:${port}`;
const preview = "/launch/buildhop";
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
  env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-anon", NEXT_TELEMETRY_DISABLED: "1" },
  stdio: "inherit",
});
const request = (path, options = {}) => fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(15000), ...options });
const deny = r => {
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.ok(!r.headers.get("content-security-policy")?.includes("frame-ancestors https://buildhop.io"));
};
try {
  let ready = false;
  for (let n = 0; n < 60; n++) {
    try { const r = await request(preview); if (r.status === 200) { await r.text(); ready = true; break; } } catch {}
    assert.equal(child.exitCode, null, "local Next process died");
    await wait(500);
  }
  assert.equal(ready, true, "local preview did not start");
  const first = await request(preview);
  const html = await first.text();
  assert.equal(first.status, 200);
  assert.match(first.headers.get("content-type"), /^text\/html/);
  assert.equal(first.headers.get("x-frame-options"), null);
  const csp = first.headers.get("content-security-policy");
  assert.match(csp, /(?:^|; )frame-ancestors https:\/\/buildhop\.io(?:;|$)/);
  assert.equal(csp.split("frame-ancestors").length, 2);
  for (const d of ["default-src 'none'", "script-src 'none'", "connect-src 'none'", "form-action 'none'"]) assert.ok(csp.includes(d));
  assert.equal(first.headers.get("x-content-type-options"), "nosniff");
  assert.equal(first.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
  assert.equal(first.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.ok(!first.headers.has("set-cookie"));
  assert.ok(!html.match(/<(?:script|form|iframe|input|textarea|button)\b/i));
  const second = await request(preview + "?ref=fixture&qa=1", { headers: { cookie: "sb-fixture-auth-token=invalid; bm_onb=fixture", Authorization: "Bearer fixture-invalid" } });
  assert.equal(second.status, 200);
  assert.equal(await second.text(), html);
  assert.ok(!second.headers.has("set-cookie"));
  assert.equal(second.headers.get("content-security-policy"), csp);
  const head = await request(preview, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-security-policy"), csp);
  assert.equal(head.headers.get("x-frame-options"), null);
  const post = await request(preview, { method: "POST", body: "fixture" });
  assert.equal(post.status, 405);
  for (const path of ["/", "/try", "/auth/login", "/today", "/dashboard", "/settings/billing", "/api/billing/checkout", "/api/mcp", "/launch/buildhopx", "/launch/buildhop/private", "/LAUNCH/BUILDHOP", "/launch/buildhop%2fprivate", "/logo/icon-96.png"]) {
    const response = await request(path);
    deny(response);
    await response.text();
    console.log("protected", path, response.status);
  }
  const slash = await request(preview + "/");
  assert.ok([307,308].includes(slash.status));
  assert.ok(!slash.headers.get("content-security-policy")?.includes("frame-ancestors https://buildhop.io"));
  console.log("PASS: exact built response, credential-independent document, no mutation, neighbouring document denial");

  if (process.env.BUILDHOP_BROWSER === "1") {
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const blocked = [];
      let ctaDestination = "";
      await context.route("**/*", async route => {
        const u = new URL(route.request().url());
        if (u.origin === base) return route.continue();
        if (["https://buildhop.io", "https://not-buildhop.invalid"].includes(u.origin) && u.pathname === "/fixture") {
          return route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><html><body style="margin:0"><iframe title="Preview" src="${base}${preview}" style="border:0;width:100%;height:850px"></iframe></body></html>` });
        }
        if (u.origin === "https://buildmind.live" && u.pathname === "/try") {
          ctaDestination = u.href;
          return route.fulfill({ status: 200, contentType: "text/html", body: "<html><title>Fixture CTA landing</title></html>" });
        }
        blocked.push(u.origin + u.pathname);
        return route.abort();
      });
      const page = await context.newPage();
      for (const width of [1440, 360]) {
        await page.setViewportSize({width, height: 900});
        await page.goto(base + preview);
        await page.getByRole("heading", {name: "Make your next move count."}).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        assert.equal(await page.locator(".brand img").evaluate(el => el.complete && el.naturalWidth > 0), true);
        const cta = page.getByRole("link", {name: "Try BuildMind free"});
        assert.equal(await cta.getAttribute("target"), "_blank");
        assert.equal(await cta.getAttribute("rel"), "noopener noreferrer");
        await page.screenshot({ path: `buildhop-preview-${width}.png`, fullPage: true });
      }
      await page.goto("https://buildhop.io/fixture");
      await page.frameLocator('iframe').getByRole("heading", {name:"Make your next move count."}).waitFor({timeout:10000});
      const link = page.frameLocator('iframe').getByRole("link", {name:"Try BuildMind free"});
      const popupPromise = page.waitForEvent("popup");
      await link.click();
      const popup = await popupPromise;
      await popup.waitForLoadState();
      assert.equal(await popup.evaluate(() => window.opener === null), true);
      assert.equal(ctaDestination, "https://buildmind.live/try?utm_source=buildhop&utm_medium=directory&utm_campaign=buildhop_launch_20270101");
      await popup.close();
      await page.goto("https://not-buildhop.invalid/fixture");
      // Browser enforces ancestor policy: the unauthorized iframe cannot expose
      // even the public sample heading.
      await wait(750);
      assert.equal(await page.frameLocator('iframe').getByRole("heading", {name:"Make your next move count."}).count(), 0);
      assert.equal(blocked.length, 0, "unexpected external requests: " + blocked.join(", "));
      console.log("PASS: desktop/mobile layout, exact authorized frame, denied foreign frame, no-opener CTA; no provider requests were sent");
      await context.close();
    } finally { await browser.close(); }
  }
} finally {
  child.kill("SIGTERM");
}
