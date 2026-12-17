// @vitest-environment jsdom
// Exercise the real Settings card, route and PostHog response parser together.
// Only session lookup, database persistence/limits, and the outbound transport are fixtures.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import PostHogSnapshotCard from "@/components/integrations/PostHogSnapshotCard";
import { GET, POST, DELETE } from "@/app/api/integrations/posthog/snapshot/route";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const OWNER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OWNER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY = "phx_TEST_ONLY_NOT_A_PROVIDER_CREDENTIAL";
const HOST = "https://preview.example";
const ENDPOINT = "/api/integrations/posthog/snapshot";
const h = vi.hoisted(() => ({
  user: null as string | null,
  projects: [] as Array<Record<string, unknown>>,
  saved: [] as Array<Record<string, unknown>>,
  requests: [] as string[],
  callsToPostHogFixture: 0,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user ? { id: h.user } : null }, error: null }) },
  }),
}));
vi.mock("@/lib/server/rateLimit", () => ({ rateLimitAsync: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (table: string) => {
    const filters = new Map<string, unknown>();
    const matches = (r: Record<string, unknown>) => [...filters].every(([key, val]) => key === "project.user_id"
      ? h.projects.some(p => p.id === r.project_id && p.user_id === val)
      : r[key] === val);
    const rows = () => table === "projects" ? h.projects : h.saved;
    let select = "";
    let removing = false;
    const chain = {
      select: (cols: string) => { select = cols; return chain; },
      eq: (key: string, val: unknown) => { filters.set(key, val); return chain; },
      order: () => chain,
      limit: async () => ({ data: rows().filter(matches).map(r => select.startsWith("project:")
        ? { project: h.projects.find(p => p.id === r.project_id) } : r), error: null }),
      maybeSingle: async () => ({ data: rows().find(matches) ?? null, error: null }),
      upsert: async (r: Record<string, unknown>) => {
        h.saved = [...h.saved.filter(p => p.user_id !== r.user_id || p.project_id !== r.project_id), structuredClone(r)];
        return { error: null };
      },
      delete: () => { removing = true; return chain; },
      then: (resolve: (result: { error: null }) => unknown) => {
        if (removing) h.saved = h.saved.filter(r => !matches(r));
        return Promise.resolve({ error: null }).then(resolve);
      },
    };
    return chain;
  } }),
}));

let root: Root | null = null;
let host: HTMLDivElement;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
const click = async (label: string) => {
  const target = button(label);
  expect(target, label).toBeDefined();
  await act(async () => target?.click());
};
async function fill(label: string, value: string) {
  const el = [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith(label))
    ?.querySelector("select, input") as HTMLInputElement | HTMLSelectElement | null;
  expect(el).toBeTruthy();
  if (!el) return;
  await act(async () => {
    const select = el instanceof HTMLSelectElement;
    Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")?.set?.call(el, value);
    el.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
  });
}
async function mount() {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root?.render(<PostHogSnapshotCard />));
}
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  host?.remove();
  vi.unstubAllEnvs(); vi.unstubAllGlobals();
});
function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.method === "POST" || init.method === "DELETE") headers.set("origin", HOST);
  // JSDOM AbortSignal cannot be passed to Node's Request; the UI still owns its signal.
  return new Request(new URL(path, HOST).href, { method: init.method, body: init.body, headers });
}

it("proves isolated signed-in settings and route persistence, owner scoping and flag-off removal without real provider calls", async () => {
  h.user = OWNER_A; h.saved = []; h.requests = []; h.callsToPostHogFixture = 0;
  h.projects = [
    { id: A, name: "Calico Books", user_id: OWNER_A },
    { id: B, name: "Dune Toys", user_id: OWNER_A },
    { id: C, name: "Fern Repair", user_id: OWNER_B },
  ];
  vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED", "1");
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const raw = input instanceof Request ? input.url : String(input);
    const url = new URL(raw, HOST);
    if (url.origin === "https://eu.posthog.com") {
      expect(url.pathname).toBe("/api/projects/47/query/");
      expect(h.callsToPostHogFixture).toBe(0);
      h.callsToPostHogFixture++;
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + KEY);
      return Response.json({ results: [[24, 11]], raw: "must not persist" });
    }
    expect(url.origin).toBe(HOST); expect(url.pathname).toBe(ENDPOINT);
    const r = request(raw, init);
    h.requests.push(r.method);
    if (r.method === "POST") return POST(r);
    if (r.method === "DELETE") return DELETE(r);
    return GET(r);
  });
  await mount();
  await click("Set up PostHog snapshot");
  expect(host.textContent).not.toContain("Fern Repair");
  await fill("BuildMind project", A);
  await fill("PostHog Cloud region", "eu");
  await fill("PostHog project ID", "47");
  await fill("PostHog read key", KEY);
  expect(h.callsToPostHogFixture).toBe(0);
  await click("Import PostHog snapshot");
  expect(host.textContent).toContain("24 tracked pageviews · 11 distinct tracking IDs");
  expect(h.saved).toHaveLength(1);
  expect(h.saved[0]).toMatchObject({ user_id: OWNER_A, project_id: A, snapshot: { pageviews: 24, distinctPageviewIds: 11 } });
  expect(JSON.stringify(h.saved)).not.toContain(KEY);
  expect(JSON.stringify(h.saved)).not.toContain("must not persist");

  await fill("BuildMind project", B);
  expect(host.textContent).not.toContain("24 tracked pageviews");
  await fill("BuildMind project", A);
  expect(host.textContent).toContain("24 tracked pageviews");

  h.user = OWNER_B;
  const other = ENDPOINT + "?projectId=" + A;
  expect((await GET(request(other))).status).toBe(404);
  expect((await DELETE(request(other, { method: "DELETE" }))).status).toBe(404);
  expect((await POST(request(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ buildmindProjectId: A, region: "eu", project: "47", token: KEY }) }))).status).toBe(404);
  expect(h.saved).toHaveLength(1);
  await mount();
  await click("Set up PostHog snapshot");
  await fill("BuildMind project", C);
  expect(host.textContent).not.toContain("24 tracked pageviews");
  expect(host.textContent).not.toContain("Calico Books");

  h.user = OWNER_A;
  vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED", "0");
  expect((await POST(request(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ buildmindProjectId: A, region: "eu", project: "47", token: KEY }) }))).status).toBe(404);
  await mount();
  await click("Manage saved PostHog snapshot");
  await fill("BuildMind project", A);
  expect(host.textContent).toContain("24 tracked pageviews");
  expect(host.querySelector("form")).toBeNull();
  await click("Remove saved snapshot");
  expect(h.saved).toHaveLength(0);
  await mount();
  expect(host.textContent).toBe("");
  expect(h.requests.filter(method => method === "POST")).toHaveLength(1);
  expect(h.callsToPostHogFixture).toBe(1);
});
