import { readFileSync } from "node:fs";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";

describe("Reflection microphone policy", () => {
  it("allows the top-level Reflection document only, preserving camera and geolocation restrictions", async () => {
    // The last matching rule wins for a repeated header key in Next.js.
    // @ts-expect-error Next config is an untyped ECMAScript module.
    const { default: config } = await import("../../next.config.mjs");
    const headers: { source: string; headers: { key: string; value: string }[] }[] = await config.headers();
    const policy = (pathname: string) => headers
      .filter(rule => getPathMatch(rule.source)(pathname))
      .flatMap(rule => rule.headers)
      .filter(header => header.key.toLowerCase() === "permissions-policy")
      .at(-1)?.value;
    expect(policy("/reflect")).toBe("camera=(), microphone=(self), geolocation=()");
    for (const path of ["/", "/today", "/reflectish", "/api/reflections/voice"]) {
      expect(policy(path)).toBe("camera=(), microphone=(), geolocation=()");
    }
  });

  it("enters Reflection as a fresh document after each Today check-in path", () => {
    const source = readFileSync(new URL("../../app/today/page.tsx", import.meta.url), "utf8");
    const entries = source.split("\n").filter(line => /(?:router\.push|window\.location\.assign)\((?:"|`)\/reflect/.test(line));
    expect(entries).toHaveLength(3);
    for (const line of entries) expect(line).toContain("window.location.assign(");
    expect(entries[1]).toContain("outcome=completed");
    expect(entries[2]).toContain("outcome=${chip.id}");
  });
});
