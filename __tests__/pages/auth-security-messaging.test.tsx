import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/auth/login/page";

vi.stubGlobal("React", React);
afterAll(() => vi.unstubAllGlobals());

const navigation = vi.hoisted(() => ({ tab: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(navigation.tab ? { tab: navigation.tab } : {}),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/components/layout/theme-provider", () => ({ useTheme: () => ({ theme: "dark" }) }));

describe("signed-out authentication security wording", () => {
  it.each([
    ["signin", "Sign In"],
    ["signup", "Create Account"],
  ])("limits the security claim to HTTPS in the %s tab", (tab, action) => {
    navigation.tab = tab === "signin" ? "" : tab;
    const html = renderToStaticMarkup(<LoginPage />);
    expect(html).toContain(action);
    expect(html).toContain('href="/legal/privacy"');
    expect(html).toContain("Privacy Policy");
    expect(html).toContain("Connection encrypted in transit (HTTPS)");
    expect(html).toContain("flex flex-wrap items-center justify-center");
    expect(html).not.toMatch(/256-bit SSL|End-to-end encrypted/i);
  });
});
