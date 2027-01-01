import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { THEME_BOOTSTRAP, DEFERRED_WEBFONT_BOOTSTRAP, readThemePreference } from "@/lib/ui/firstPaint";

describe("first-paint bootstraps", () => {
  it.each(["dark", "light", "garbage", null])("keeps the pre-paint and hydrated themes in agreement: %s", saved => {
    const classes = new Set(["light-mode"]);
    const storage = { getItem: () => saved };
    const document = { documentElement: { classList: {
      add: (value: string) => classes.add(value),
      remove: (value: string) => classes.delete(value),
    } } };
    new Function("localStorage", "document", THEME_BOOTSTRAP)(storage, document);
    expect(classes.has("light-mode")).toBe(readThemePreference(storage) === "light");
    expect(classes.has("bm-ready")).toBe(true);
  });

  it("retains a readable light palette when local storage throws", () => {
    const classes = new Set<string>();
    const storage = { getItem: () => { throw new Error("restricted"); } };
    const document = { documentElement: { classList: { add: (value: string) => classes.add(value) } } };
    new Function("localStorage", "document", THEME_BOOTSTRAP)(storage, document);
    expect(readThemePreference(storage)).toBe("light");
    expect(classes).toEqual(new Set(["light-mode", "bm-ready"]));
  });

  it("does not activate the pending font stylesheet until load", () => {
    const sheet = new EventTarget() as EventTarget & { media: string; sheet: unknown };
    sheet.media = "print";
    sheet.sheet = null;
    new Function("document", DEFERRED_WEBFONT_BOOTSTRAP)({getElementById: () => sheet});
    expect(sheet.media).toBe("print");
    sheet.dispatchEvent(new Event("load"));
    expect(sheet.media).toBe("all");
    sheet.media = "print";
    sheet.dispatchEvent(new Event("load"));
    expect(sheet.media).toBe("print"); // registered once
  });

  it("also activates a stylesheet that already loaded, and tolerates absence", () => {
    const sheet = { media: "print", sheet: {} };
    const run = new Function("document", DEFERRED_WEBFONT_BOOTSTRAP);
    run({getElementById: () => sheet});
    expect(sheet.media).toBe("all");
    expect(() => run({getElementById: () => null})).not.toThrow();
  });

  it("preserves a light no-script document, nonce-only bootstraps and a readable primary login form", () => {
    const root = readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8");
    const login = readFileSync(new URL("../../app/auth/login/page.tsx", import.meta.url), "utf8");
    expect(root).toContain('<html lang="en" className="light-mode" suppressHydrationWarning>');
    expect(root.indexOf("__html: THEME_BOOTSTRAP")).toBeLessThan(root.indexOf('id="bm-webfonts"'));
    expect(root).toMatch(/id="bm-webfonts"\s+rel="stylesheet"\s+media="print"/);
    for (const symbol of ["THEME_BOOTSTRAP", "DEFERRED_WEBFONT_BOOTSTRAP"]) {
      expect(root).toMatch(new RegExp('<script\\s+nonce=\\{nonce\\}\\s+dangerouslySetInnerHTML=\\{\\{\\s+__html: ' + symbol));
    }
    expect(login.match(/\{\/\* Auth card \*\/\}[\s\S]*?\{\/\* Mobile logo \*\/\}/)?.[0]).toContain("initial={false}");
    expect(login).not.toContain("<Suspense fallback={null}>");
  });
});
