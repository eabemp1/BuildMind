// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { FunnelCard } from "@/app/admin/components/FunnelCard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

it("shows unavailable check-ins without hiding visitor, signup or return figures", async () => {
  const row = { source: "All sources", visitors: 3, signups: 2, firstAction: null, returnEligible: 2, returned: 1 };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    report: { total: row, bySource: [{ ...row, source: "linkedin" }], days: 30, excludedAccounts: 0, diagnosis: "Low sample.", enoughData: false },
    excludeListSet: true,
  }) }));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<FunnelCard />));
    const totalRow = [...host.querySelectorAll("tr")].find((el) => el.cells[0].textContent === "All sources");
    expect(totalRow?.cells[1].textContent).toMatch(/^3\b/);
    expect(totalRow?.cells[2].textContent).toMatch(/^2\b/);
    expect(totalRow?.cells[3].textContent).toBe("Unavailable");
    expect(totalRow?.cells[4].textContent).toMatch(/^1\/2\b/);
    expect(host.textContent).toContain("not an independent day-7 cohort measure");
  } finally {
    await act(async () => root.unmount());
  }
});
