"use strict";
// Provider-free browser fixture. The mock HTTP endpoint commits in memory; never use credentials.
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { buildSync } = require("esbuild");
const { chromium } = require("@playwright/test");
const projectId = "22222222-2222-4222-8222-222222222222";
const workId = "33333333-3333-4333-8333-333333333333";
const active = "55555555-5555-4555-8555-555555555555";
const storageKey = `bm:work-result:v1:${projectId}:${workId}`;
const root = path.join(__dirname, "..");
const bundle = buildSync({
  bundle: true, write: false, platform: "browser", absWorkingDir: root,
  define: { "process.env.NODE_ENV": '"production"' },
  stdin: { loader: "tsx", resolveDir: root, contents: `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import EvidenceOutcomeForm from "./components/work/EvidenceOutcomeForm";
    createRoot(document.getElementById("main")!).render(<EvidenceOutcomeForm projectId=${JSON.stringify(projectId)} workId=${JSON.stringify(workId)} />);
  ` },
}).outputFiles[0].text;

async function main() {
  let stored = null, writes = 0;
  const reads = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/fixture.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); res.end(bundle); return; }
    if (url.pathname === "/api/work/outcome") {
      if (req.method === "GET") {
        assert.equal(url.searchParams.get("projectId"),projectId);
        assert.equal(url.searchParams.get("workId"),workId);
        const op = url.searchParams.get("operationId");
        reads.push(op);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true, projectId, workId, operationId: op, hasHistory: Boolean(stored),
          operationState: op ? op === stored?.operationId ? "active" : "missing" : "none",
          current: stored ? { id: active, kind: stored.kind } : null,
        }));
        return;
      }
      if (req.method === "POST") {
        let body = "";
        for await (const part of req) body += String(part);
        writes++;
        stored = JSON.parse(body);
        assert.equal(stored.projectId,projectId);
        assert.equal(stored.workId,workId);
        assert.equal(stored.confirmed,true);
        res.writeHead(201,{ "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, code:"recorded", workId, projectId, operationId: stored.operationId }));
        return;
      }
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
       <style>:root { color-scheme:dark; --bm-bg:#141421; --bm-text:#f4f5ff; --bm-text2:#d8d9e8; --bm-text3:#bac0d2; --bm-border2:#636778 } body { margin:16px; color:var(--bm-text); background:var(--bm-bg); font:16px system-ui }</style>
       <main id="main"></main><script src="/fixture.js"></script>`);
  });
  await new Promise((resolve,reject) => server.listen(0,"127.0.0.1",resolve).once("error",reject));
  let browser;
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    browser = await chromium.launch({
      headless: true, args:["--disable-gpu"],
      ...(process.env.QA_CHROME ? {executablePath:process.env.QA_CHROME} : {}),
    });
    const page = await browser.newPage({ viewport:{width:390,height:844}, colorScheme:"dark", isMobile:true, hasTouch:true });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin);
    const button = page.getByRole("button",{name:"Record what happened",exact:true});
    await button.click();
    await page.getByRole("combobox").selectOption("pilot_agreed");
    await page.getByRole("textbox").fill("Private Shop A");
    assert.equal(await page.getByRole("button",{name:"Save confirmed result",exact:true}).isEnabled(),false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true);
    await page.getByRole("checkbox").check();
    let upstream;
    await page.route(origin + "/api/work/outcome", async route => {
      assert.equal(route.request().method(),"POST");
      upstream = (await route.fetch({maxRetries:0,maxRedirects:0})).status();
      await route.abort("failed");
    }, { times:1 });
    await page.getByRole("button",{name:"Save confirmed result",exact:true}).click();
    await page.getByText("The result wasn’t confirmed. Check the saved receipt before trying again.",{exact:true}).waitFor();
    assert.equal(upstream,201);
    const op = await page.evaluate(key=>sessionStorage.getItem(key),storageKey);
    assert.equal(op,stored.operationId);
    assert.equal(op.includes("Private"),false);
    await page.reload();
    await button.click();
    await page.getByText("Saved result: They agreed to an unpaid pilot",{exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Save confirmed result",exact:true}).count(),0);
    assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),storageKey),null);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true);
    assert.deepEqual(reads,[null,op]);
    assert.equal(writes,1);
    console.log("Chromium 390px dark: one explicit save, upstream HTTP 201 lost, reload receipt GET recovered, no duplicate POST or horizontal overflow.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
