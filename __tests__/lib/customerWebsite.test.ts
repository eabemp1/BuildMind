import { describe, expect, it, vi } from "vitest";
import { importCustomerWebsite, normalizeCustomerWebsite } from "@/lib/leads/website";

describe("public website import", () => {
  it("normalizes the public homepage without carrying over paths or query data", () => {
    expect(normalizeCustomerWebsite(" https://www.product.example/launch?ref=ignored ")?.href).toBe("https://www.product.example/");
    expect(normalizeCustomerWebsite("product.example")?.href).toBe("https://product.example/");
    expect(normalizeCustomerWebsite("https://user:password@product.example")).toBeNull();
    expect(normalizeCustomerWebsite("https://product.example:8443")).toBeNull();
    expect(normalizeCustomerWebsite("http://127.0.0.1")).toBeNull();
  });
  it("uses literal page text and omits inferred audience", async () => {
    const read = async () => "<title>Article Globe</title><meta name=\"description\" content=\"A place-based journalism platform.\">";
    expect(await importCustomerWebsite("product.example", read)).toEqual({ name: "Article Globe", description: "A place-based journalism platform." });
    expect(await importCustomerWebsite("product.example", async () => "")).toBeNull();
  });
});

const mocked = vi.hoisted(() => ({ resolve4: vi.fn(), get: vi.fn() }));
vi.mock("node:dns/promises", () => ({ Resolver: class { resolve4 = mocked.resolve4; } }));
vi.mock("node:https", () => ({ get: mocked.get }));

it("stops before HTTPS if any DNS address is not public", async () => {
  mocked.resolve4.mockResolvedValueOnce(["8.8.8.8", "10.0.0.1"]);
  expect(await importCustomerWebsite("product.example")).toBeNull();
  expect(mocked.get).not.toHaveBeenCalled();
});

it("pins the checked IPv4 address and does not follow the homepage redirect", async () => {
  mocked.resolve4.mockResolvedValueOnce(["8.8.4.4"]);
  const destroy = vi.fn();
  mocked.get.mockImplementationOnce((url, opts, receive) => {
    expect(url.href).toBe("https://product.example/");
    const lookup = vi.fn();
    opts.lookup(url.hostname, {}, lookup);
    expect(lookup).toHaveBeenCalledWith(null, "8.8.4.4", 4);
    receive({ statusCode: 302, headers: { location: "https://elsewhere.example" }, destroy });
    return { on: vi.fn() };
  });
  expect(await importCustomerWebsite("product.example")).toBeNull();
  expect(mocked.get).toHaveBeenCalledTimes(1);
  expect(destroy).toHaveBeenCalledTimes(1);
});
