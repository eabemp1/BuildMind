import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/launch/buildhop/route";
import { BUILDHOP_CSP, BUILDHOP_PATH } from "@/lib/preview/buildhopPolicy";

describe("BuildHop inert public preview", () => {
  it("is exactly one static, account-free HTML document with no active controls", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toBe(BUILDHOP_CSP);
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors https://buildhop.io");
    expect(response.headers.get("content-security-policy")).toContain("script-src 'none'");
    expect(response.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect(response.headers.get("content-security-policy")).toContain("form-action 'none'");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.has("set-cookie")).toBe(false);
    const body = await response.text();
    expect(body).toContain("Fixed example, not your live workspace");
    expect(body).toContain("Today's sample action");
    expect(body).toContain('href="https://buildmind.live/try?utm_source=buildhop&amp;utm_medium=directory&amp;utm_campaign=buildhop_launch_20270101" target="_blank" rel="noopener noreferrer"');
    expect(body).not.toMatch(/<(?:script|iframe|form|input|textarea|button)\b/i);
  });
  it("retains all global security headers and excludes XFO only for the dedicated document", async () => {
    // @ts-expect-error Next config is an untyped ECMAScript module.
    const { default: config } = await import("../../next.config.mjs");
    const rules: { source: string; headers: { key: string; value: string }[] }[] = await config.headers();
    const headers = (path: string) => Object.fromEntries(rules.filter(rule => getPathMatch(rule.source)(path))
      .flatMap(rule => rule.headers).map(header => [header.key.toLowerCase(), header.value]));
    expect(headers(BUILDHOP_PATH)["x-frame-options"]).toBeUndefined();
    expect(headers(BUILDHOP_PATH)["x-content-type-options"]).toBe("nosniff");
    expect(headers(BUILDHOP_PATH)["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
    for (const path of ["/", "/try", "/auth/login", "/today", "/dashboard", "/settings/billing", "/api/billing/checkout", "/api/mcp", "/launch/buildhopx", "/launch/buildhop/private", "/launch/buildhop%2fprivate", "/launch/buildhop/"]) {
      expect(headers(path)["x-frame-options"], path).toBe("DENY");
    }
  });
});
