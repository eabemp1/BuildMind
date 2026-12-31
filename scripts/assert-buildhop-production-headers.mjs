import assert from "node:assert/strict";

// Shared by the actual compiled Next server and the low-resource portable
// container. Accept only the local fixture server URL supplied by CI.
export async function assertBuildHopPreview(base) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const preview = "/launch/buildhop";
  const request = (path, options = {}) => fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(30000), ...options });
  const deny = r => {
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    assert.ok(!r.headers.get("content-security-policy")?.includes("frame-ancestors https://buildhop.io"));
  };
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
  assert.equal(first.headers.get("referrer-policy"), "no-referrer");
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
  for (const path of ["/", "/try", "/auth/login", "/today", "/dashboard", "/settings/billing", "/api/billing/checkout", "/api/mcp", "/launch/buildhopx", "/launch/buildhop/private", "/LAUNCH/BUILDHOP", "/launch/BuildHop", "/launch/%62uildhop", "/launch/buildhop%2fprivate", "/launch/buildhop%2F", "/logo/icon-96.png"]) {
    const response = await request(path);
    deny(response);
    await response.text();
    console.log("protected", path, response.status);
  }
  for (const path of ["/try", "/auth/login", "/today", "/api/mcp"]) deny(await request(path, { method: "HEAD" }));
  const slash = await request(preview + "/");
  assert.ok([307,308].includes(slash.status));
  assert.ok(!slash.headers.get("content-security-policy")?.includes("frame-ancestors https://buildhop.io"));
  const duplicate = await request("/launch//buildhop");
  assert.ok([307,308].includes(duplicate.status));
  assert.ok(!duplicate.headers.get("content-security-policy")?.includes("frame-ancestors https://buildhop.io"));
  console.log("PASS: exact built response, credential-independent document, no mutation, neighbouring document denial");

}
