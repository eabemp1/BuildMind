import { describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({ createHandler: vi.fn(() => async () => new Response(null, { status: 418 })) }));
vi.mock("@polar-sh/nextjs", () => ({ Webhooks: provider.createHandler }));

describe("Polar webhook production release hold", () => {
  it("fails closed without loading the legacy provider handler", async () => {
    const { POST } = await import("@/app/api/billing/polar/webhook/route");
    const request = new Request("https://buildmind.example/api/billing/polar/webhook", { method: "POST" });
    const response = await Reflect.apply(POST, undefined, [request]);
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(provider.createHandler).not.toHaveBeenCalled();
  });
});
