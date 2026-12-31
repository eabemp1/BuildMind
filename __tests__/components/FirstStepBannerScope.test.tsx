// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
const ctl = vi.hoisted(() => ({ projectId: "A", getUser: vi.fn(), load: vi.fn(), clear: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/customers" }));
vi.mock("@/lib/queries", () => ({ useActiveProjectId: () => ctl.projectId }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getUser: ctl.getUser } }) }));
vi.mock("@/lib/onboarding/firstStepStore", () => ({ loadFirstStep: ctl.load, clearFirstStep: ctl.clear }));
import FirstStepBanner from "@/components/FirstStepBanner";
describe("first-step banner scope", () => {
  it("does not show an old project's result after switching on the same tool", async () => {
    vi.stubGlobal("React", React);vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let finish!: (v: unknown) => void;
    ctl.getUser.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue({ data: { user: { id:"owner" } } });
    ctl.load.mockImplementation((_owner?: string, id?: string) => ({ownerId:"owner", projectId:id??"A", kind:"customers", href:"/customers", task:id==="B"?"B task":"A task", why:"reason"}));
    const host=document.createElement("div"); document.body.append(host);const root=createRoot(host);
    try {
      await act(async()=>root.render(<FirstStepBanner />));
      ctl.projectId="B";
      await act(async()=>root.render(<FirstStepBanner />));
      expect(host.textContent).toContain("B task");
      await act(async()=>finish({data:{user:{id:"owner"}}}));
      expect(host.textContent).toContain("B task");
      expect(host.textContent).not.toContain("A task");
    } finally { await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals(); }
  });
});
