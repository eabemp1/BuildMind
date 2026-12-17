// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/auth/login/page";
import ResetPasswordPage from "@/app/auth/reset-password/page";

const fixture = vi.hoisted(() => ({
  requestReset: vi.fn(),
  getSession: vi.fn(),
  router: { replace: vi.fn(), push: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => fixture.router,
  useSearchParams: () => fixture.params,
}));
vi.mock("@/lib/supabase/client", () => {
  const client = { auth: { resetPasswordForEmail: fixture.requestReset, getSession: fixture.getSession }};
  return { createClient: () => client };
});
vi.mock("@/components/layout/theme-provider", () => ({ useTheme: () => ({ theme: "dark" }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
function setValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
function clickButton(label: RegExp) {
  const button = [...host.querySelectorAll("button")].find(e => label.test(e.textContent ?? ""));
  expect(button, String(label)).toBeDefined();
  button!.click();
}

describe("password reset request entry points", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    fixture.requestReset.mockResolvedValue({ error: null });
    fixture.getSession.mockResolvedValue({ data: { session: null } });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("sends Forgot password from sign-in to the real recovery form", async () => {
    await act(async () => { root.render(<LoginPage />); });
    await act(async () => { setValue(host.querySelector('input[type="email"]')!, "fixture@example.invalid"); });
    await act(async () => { clickButton(/Forgot password/); });
    expect(fixture.requestReset).toHaveBeenCalledWith("fixture@example.invalid", {
      redirectTo: new URL("/auth/reset-password", window.location.origin).href,
    });
  });

  it("uses that same redirect from the standalone reset form", async () => {
    await act(async () => { root.render(<ResetPasswordPage />); });
    await act(async () => { setValue(host.querySelector('input[type="email"]')!, "fixture@example.invalid"); });
    await act(async () => { clickButton(/Send reset link/); });
    expect(fixture.requestReset).toHaveBeenCalledWith("fixture@example.invalid", {
      redirectTo: new URL("/auth/reset-password", window.location.origin).href,
    });
  });
});
