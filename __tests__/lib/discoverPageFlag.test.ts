import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";

const nf = vi.hoisted(() => vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }));
vi.mock("next/navigation", () => ({ notFound: nf }));
vi.mock("@/components/discover/DiscoverApp", () => ({ default: () => null }));

(globalThis as unknown as { React: typeof React }).React = React; // the page uses the automatic JSX runtime, vitest does not
import DiscoverPage from "@/app/discover/page";

afterEach(() => { delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; nf.mockClear(); });

describe("/discover flag", () => {
  it("is a 404 when the flag is unset or not exactly 1", () => {
    for (const v of [undefined, "0", "true", "", "yes", "on", " 1", "1 ", "01", "2"]) {
      if (v === undefined) delete process.env.NEXT_PUBLIC_DISCOVERY_ENABLED; else process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = v;
      expect(() => DiscoverPage()).toThrow("NEXT_NOT_FOUND");
    }
  });
  it("renders when the flag is 1", () => {
    process.env.NEXT_PUBLIC_DISCOVERY_ENABLED = "1";
    expect(() => DiscoverPage()).not.toThrow();
    expect(nf).not.toHaveBeenCalled();
  });
});
