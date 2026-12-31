/**
 * __tests__/api/checkout.test.ts
 *
 * Tests for app/api/billing/checkout/route.ts
 *
 * Routing under test: Ghana (GH) pays in GHS through Paystack; everyone
 * else pays in USD through Polar. Auth, rate limit, FX and the founding
 * discount lookup are mocked so only the route's own logic is exercised.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockGetUser, mockCreatePolar, mockFounding } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockCreatePolar: vi.fn(),
  mockFounding: vi.fn(),
}));

vi.mock("../../lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mockGetUser } })),
}));

vi.mock("../../lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_founding_member: mockFounding() } }) }) }),
    }),
  }),
}));

vi.mock("../../lib/server/rateLimit", () => ({
  getClientIp: () => "1.2.3.4",
  rateLimitAsync: vi.fn(async () => ({ ok: true })),
}));

vi.mock("../../lib/fx", () => ({
  usdToPesewas: vi.fn(async (usd: number) => ({ pesewas: Math.round(usd * 1500), rateUsed: 15, source: "test" })),
}));

vi.mock("../../lib/billing/polar", () => ({
  createPolarCheckout: (...a: unknown[]) => mockCreatePolar(...a),
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) =>
      new Response(JSON.stringify(body), { ...init, headers: { "Content-Type": "application/json", ...init?.headers } }),
  },
}));

import { POST } from "../../app/api/billing/checkout/route";

const json = (res: Response) => res.json() as Promise<Record<string, any>>;
const USER = { id: "user-xyz", email: "founder@example.com" };

function req(country: string | null, body: object = { plan: "builder" }) {
  return new Request("https://example.com/api/billing/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(country ? { "x-vercel-ip-country": country } : {}) },
    body: JSON.stringify(body),
  });
}

function paystackOk() {
  return new Response(
    JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.com/abc" } }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

let fetchMock: ReturnType<typeof vi.fn>;

afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.stubEnv("PAYSTACK_PAYMENT_PAUSED", "false");
  vi.stubEnv("VERCEL_ENV","production");
  vi.stubEnv("POLAR_SERVER","production");
  vi.stubEnv("POLAR_LIVE_BILLING","1");
  process.env.PAYSTACK_SECRET_KEY = "sk_test_key";
  process.env.PAYSTACK_BUILDER_PLAN_CODE = "PLN_builder_monthly";
  mockGetUser.mockReset().mockResolvedValue({ data: { user: USER }, error: null });
  mockCreatePolar.mockReset().mockResolvedValue({ url: "https://polar.sh/checkout/xyz" });
  mockFounding.mockReset().mockReturnValue(false);
  fetchMock = vi.fn(async () => paystackOk());
  vi.stubGlobal("fetch", fetchMock);
});

describe("POST /api/billing/checkout", () => {
  it("returns 401 when not signed in", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await POST(req("GH"));
    expect(res.status).toBe(401);
  });

  it("keeps international checkout off until explicitly enabled, without touching Paystack", async () => {
    vi.stubEnv("POLAR_LIVE_BILLING","");
    expect((await POST(req("US"))).status).toBe(503);
    expect(mockCreatePolar).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await POST(req("GH"))).status).toBe(200);
  });

  it("keeps both providers held on Hostless even if the Polar flag is set", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("PAYSTACK_PAYMENT_PAUSED", "");
    const ghs = await POST(req("GH"));
    expect(ghs.status).toBe(503);
    expect((await json(ghs)).error).toMatch(/Paystack checkout is temporarily paused/);
    expect((await POST(req("US"))).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockCreatePolar).not.toHaveBeenCalled();
    expect(mockFounding).not.toHaveBeenCalled();
  });

  describe("production hold after aligning with the live release", () => {
    it.each(["US", "NG", null])("does not initialize a provider while held for country %s", async (country) => {
      vi.stubEnv("POLAR_LIVE_BILLING", "");
      const res = await POST(req(country));
      expect(res.status).toBe(503);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await json(res)).toEqual({ error: "International checkout is temporarily unavailable." });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCreatePolar).not.toHaveBeenCalled();
    });

    it("does not let a client override a non-Ghana server country during the hold", async () => {
      vi.stubEnv("POLAR_LIVE_BILLING", "");
      const res = await POST(req("US", { plan: "builder", country: "GH" }));
      expect(res.status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCreatePolar).not.toHaveBeenCalled();
    });
  });

  describe("Ghana (Paystack, GHS)", () => {
    it("returns the Paystack checkout url", async () => {
      const res = await POST(req("GH"));
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body.url).toBe("https://checkout.paystack.com/abc");
      expect(body.currency).toBe("GHS");
      expect(mockCreatePolar).not.toHaveBeenCalled();
    });

    it("sends user_id, plan and the plan code to Paystack", async () => {
      await POST(req("GH"));
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.paystack.co/transaction/initialize");
      const sent = JSON.parse(String(init.body));
      expect(sent.email).toBe(USER.email);
      expect(sent.currency).toBe("GHS");
      expect(sent.plan).toBe("PLN_builder_monthly");
      expect(sent.metadata.user_id).toBe(USER.id);
      expect(sent.metadata.plan).toBe("builder");
      expect(sent.metadata.founding_member).toBe(false);
    });

    it("points the callback at /upgrade", async () => {
      await POST(req("GH"));
      const sent = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
      expect(sent.callback_url).toMatch(/\/upgrade$/);
    });

    it("flags founding members and charges less", async () => {
      await POST(req("GH"));
      const regular = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body)).amount;
      fetchMock.mockClear();
      mockFounding.mockReturnValue(true);
      await POST(req("GH"));
      const sent = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
      expect(sent.metadata.founding_member).toBe(true);
      expect(sent.amount).toBeLessThan(regular);
    });

    it("falls back to builder for unknown plan strings", async () => {
      const res = await POST(req("GH", { plan: "enterprise-ultra" }));
      expect(res.status).toBe(200);
      const sent = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
      expect(sent.metadata.plan).toBe("builder");
    });

    it("returns 503 when PAYSTACK_SECRET_KEY is missing", async () => {
      delete process.env.PAYSTACK_SECRET_KEY;
      const res = await POST(req("GH"));
      expect(res.status).toBe(503);
    });

    it("returns 502 with Paystack's message when initialize fails", async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ status: false, message: "Card declined" }), { status: 400 }),
      );
      const res = await POST(req("GH"));
      expect(res.status).toBe(502);
      expect((await json(res)).error).toMatch(/Card declined/);
    });
  });

  describe("International (Polar, USD)", () => {
    it("routes non-Ghana traffic to Polar and never calls Paystack", async () => {
      const res = await POST(req("US"));
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body.url).toBe("https://polar.sh/checkout/xyz");
      expect(body.currency).toBe("USD");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCreatePolar).toHaveBeenCalledWith(expect.objectContaining({ userId: USER.id, email: USER.email, plan: "builder" }));
    });

    it("also uses Polar when the country is unknown", async () => {
      const res = await POST(req(null));
      expect(res.status).toBe(200);
      expect(mockCreatePolar).toHaveBeenCalled();
    });

    it("passes the founding flag to Polar", async () => {
      mockFounding.mockReturnValue(true);
      await POST(req("US"));
      expect(mockCreatePolar).toHaveBeenCalledWith(expect.objectContaining({ isFoundingMember: true }));
    });

    it("returns 502 when Polar fails", async () => {
      mockCreatePolar.mockRejectedValue(new Error("POLAR_ACCESS_TOKEN is not set"));
      const res = await POST(req("US"));
      expect(res.status).toBe(502);
      expect((await json(res)).error).toEqual("Could not create checkout session.");
    });
  });
});

describe("isolated hosted sandbox checkout", () => {
  function preview(userId = USER.id) {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_URL", "example.com");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://buildmind.live");
    vi.stubEnv("POLAR_SERVER", "sandbox");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://staging.example.invalid");
    vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN", "https://staging.example.invalid");
    vi.stubEnv("POLAR_SANDBOX_QA_USER_ID", userId);
  }

  it("routes only the fixture to Sandbox even from Ghana and returns only to this deployment", async () => {
    preview();
    vi.stubEnv("PAYSTACK_PAYMENT_PAUSED","true");
    try {
      expect((await POST(req("GH"))).status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCreatePolar).toHaveBeenCalledWith(expect.objectContaining({
        userId: USER.id,
        successUrl: "https://example.com/upgrade",
      }));
    } finally { vi.unstubAllEnvs(); }
  });

  it("does not call either provider for a different preview user", async () => {
    preview("different-fixture");
    try {
      expect((await POST(req("US"))).status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCreatePolar).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it("does not call a provider from an unexpected deployment origin", async () => {
    preview();
    vi.stubEnv("VERCEL_URL", "other.example.com");
    try {
      expect((await POST(req("US"))).status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCreatePolar).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it("does not call either provider for a mismatched preview database", async () => {
    preview();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://production.example.invalid");
    try {
      expect((await POST(req("GH"))).status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockCreatePolar).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });
});
