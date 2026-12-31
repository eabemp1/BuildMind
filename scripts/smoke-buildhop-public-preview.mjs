// Run against an actual production build with fixture settings, never live.
import assert from "node:assert/strict";
import { assertBuildHopPreview } from "./assert-buildhop-production-headers.mjs";
import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
const port = 3018;
const base = `http://127.0.0.1:${port}`;
const preview = "/launch/buildhop";
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
  // Only explicit no-access fixtures. Never inherit live provider credentials.
  env: {
    PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
    NODE_ENV: "production", NEXT_PUBLIC_APP_URL: base,
    NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-anon",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-no-access", GROQ_API_KEY: "fixture-no-access",
    CRON_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    BM_JOBS: "off", NEXT_TELEMETRY_DISABLED: "1",
  },
  stdio: "inherit",
});
const request = (path, options = {}) => fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(15000), ...options });
try {
  let ready = false;
  for (let n = 0; n < 60; n++) {
    try { const r = await request(preview); if (r.status === 200) { await r.text(); ready = true; break; } } catch {}
    assert.equal(child.exitCode, null, "local Next process died");
    await wait(500);
  }
  assert.equal(ready, true, "local preview did not start");
  await assertBuildHopPreview(base);

  if (process.env.BUILDHOP_BROWSER === "1") {
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const blocked = [];
      const frameOrigin = "https://buildmind-preview.invalid";
      let ctaDestination = "";
      await context.route("**/*", async route => {
        const u = new URL(route.request().url());
        if (u.origin === base) return route.continue();
        // Browser CSP is tested against an HTTPS fixture origin using the
        // exact bytes and response headers from the real local build. No
        // mixed-content / private-network policy exceptions are needed.
        if (u.origin === frameOrigin) {
          const response = await request(u.pathname + u.search);
          const headers = Object.fromEntries(response.headers);
          for (const key of ["connection", "transfer-encoding", "content-encoding", "content-length"]) delete headers[key];
          return route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
        }
        if (["https://buildhop.io", "https://not-buildhop.invalid"].includes(u.origin) && u.pathname === "/fixture") {
          return route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><html><head><link rel="icon" href="data:,"></head><body style="margin:0"><iframe title="Preview" src="${frameOrigin}${preview}" style="border:0;width:100%;height:850px"></iframe></body></html>` });
        }
        if (u.origin === "https://buildmind.live" && u.pathname === "/try") {
          ctaDestination = u.href;
          return route.fulfill({ status: 200, contentType: "text/html", body: '<html><title>Fixture CTA landing</title><link rel="icon" href="data:,"></html>' });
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
      await page.screenshot({ path: "buildhop-preview-embedded-360.png", fullPage: true });
      const link = page.frameLocator('iframe').getByRole("link", {name:"Try BuildMind free"});
      const popupPromise = context.waitForEvent("page");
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
