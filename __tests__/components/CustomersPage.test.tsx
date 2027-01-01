// @vitest-environment jsdom
import React, { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/lib/queries", () => ({ useProjectSummariesQuery: () => ({ data: [{ id: "pa", name: "Project A", target_users: "stallholders", description: "A" }, { id: "pb", name: "Project B", target_users: "", description: "B" }], isLoading: false }) }));
vi.mock("@/lib/api", () => ({ getActiveProjectId: () => "pa" }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/components/customers/DemandCheck", () => ({ DemandCheck: () => null }));
import CustomersPage from "@/app/(dashboard)/customers/page";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;

type Row = { id: string; lead_name: string; lead_kind: string; lead_url: string; status: string; channel: null; country: string; city: string; created_at: string; payload: Record<string, unknown> };
const row = (id: string, name: string, over: Record<string, unknown> = {}): Row => ({ id, lead_name: name, lead_kind: "business", lead_url: `https://${id}.example/`, status: "saved", channel: null, country: "Ghana", city: "Accra", created_at: "2026-12-05T10:00:00Z",
  payload: { tier: "ready", location: "confirmed", source: "page", why_fit: "Fits", first_message: `Hello ${name}, one question about your day.`, ...over } });

let host: HTMLDivElement; let root: Root;
let handlers: Array<(url: string, init?: { method?: string; body?: string }) => Promise<Response> | Response | undefined>;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = () => host.textContent ?? "";
const setVal = (el: HTMLInputElement | HTMLSelectElement, v: string) => { const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); };
const field = (label: RegExp) => Array.from(host.querySelectorAll("label")).find((l) => label.test(l.textContent ?? ""))!.querySelector("input,select,textarea") as HTMLInputElement & HTMLSelectElement;
const websiteDisclosure = () => host.querySelector<HTMLInputElement>("#customer-website")!.closest("details")!;
async function openWebsite() {
  const disclosure = websiteDisclosure();
  if (!disclosure.open) await act(async () => disclosure.querySelector("summary")!.click());
  expect(disclosure.open).toBe(true);
}


beforeEach(async () => {
  handlers = [];
  try { localStorage.clear(); } catch { /* ignore */ }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    for (const h of handlers) { const r = h(String(url), init); if (r) return r; }
    return json({ ok: true, leads: [], working: [], run: null, oneoffs: [] });
  }));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("Find customers page", () => {

  it("prioritizes the required audience/location and discovery action ahead of a collapsed optional website import", async () => {
    await act(async () => root.render(<CustomersPage />)); await flush();
    expect(field(/^Product/).getAttribute("aria-label")).toBe("Product");
    const audience = field(/^Who are your customers/), country = field(/^Country/), city = field(/^City or area/);
    const action = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.trim() === "Find my first customers")!;
    const disclosure = websiteDisclosure();
    expect(disclosure.open).toBe(false);
    expect(audience.compareDocumentPosition(country) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(country.compareDocumentPosition(city) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(city.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(action.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(audience.getAttribute("aria-required")).toBe("true");
    expect(country.getAttribute("aria-required")).toBe("true");
    expect(city.hasAttribute("aria-required")).toBe(false);
    expect(action.disabled).toBe(true);
    await act(async () => { setVal(audience, "stallholders"); setVal(country, "Ghana"); }); await flush();
    expect(action.disabled).toBe(false);
    await openWebsite();
    expect(disclosure.open).toBe(true);
    expect(action.disabled).toBe(false);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    await act(async () => disclosure.querySelector("summary")!.click());
    expect(disclosure.open).toBe(false);
    expect(field(/^Who are your customers/).value).toBe("stallholders");
    expect(field(/^Country/).value).toBe("Ghana");
    expect(action.disabled).toBe(false);
  });

  it("imports public site copy only when requested and does not start a search", async () => {
    handlers.push((u, init) => u === "/api/leads/website" && init?.method === "POST"
      ? json({ ok: true, name: "Article Globe", description: "A place-based journalism platform." }) : undefined);
    await act(async () => root.render(<CustomersPage />)); await flush();
    expect(host.querySelector("#customer-website")).not.toBeNull();
    expect(websiteDisclosure().open).toBe(false);
    await act(async () => setVal(field(/^Product/), "new")); await flush();
    await act(async () => setVal(field(/Product name/), "My chosen name"));
    await openWebsite();
    await act(async () => setVal(field(/Product website/), "article.example"));
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    const b = Array.from(host.querySelectorAll("button")).find((node) => node.textContent === "Read website")!;
    await act(async () => b.click()); await flush();
    expect(field(/Product name/).value).toBe("My chosen name");
    expect(field(/What it does/).value).toBe("A place-based journalism platform.");
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => url)).toEqual(["/api/leads/website"]);
  });

  it("opens an editable one-off brief only after a successful read from the project view", async () => {
    let resolveRead!: (r: Response) => void;
    handlers.push((u) => u === "/api/leads/website" ? new Promise<Response>((resolve) => { resolveRead = resolve; }) : undefined);
    await act(async () => root.render(<CustomersPage />)); await flush();
    await openWebsite();
    await act(async () => setVal(field(/Product website/), "article.example"));
    expect(field(/^Product/).value).toBe("p:pa");
    const b = Array.from(host.querySelectorAll("button")).find((node) => node.textContent === "Read website")!;
    await act(async () => b.click()); await flush();
    expect(field(/^Product/).value).toBe("p:pa");
    await act(async () => resolveRead(json({ ok: true, name: "Article Globe", description: "A place-based journalism platform." }))); await flush();
    expect(field(/^Product/).value).toBe("new");
    expect(field(/Product name/).value).toBe("Article Globe");
    expect(field(/What it does/).value).toBe("A place-based journalism platform.");
    expect(field(/^Who are your customers/).value).toBe("");
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => url)).toEqual(["/api/leads/website"]);
    await act(async () => setVal(field(/^Product/), "p:pa")); await flush();
    expect(field(/^Product/).value).toBe("p:pa");
    expect(text()).not.toContain("Article Globe");
  });

  it("ignores a late website response after switching products", async () => {
    let resolveRead!: (r: Response) => void;
    handlers.push((u) => u === "/api/leads/website" ? new Promise<Response>((resolve) => { resolveRead = resolve; }) : undefined);
    await act(async () => root.render(<CustomersPage />)); await flush();
    await openWebsite();
    await act(async () => setVal(field(/Product website/), "article.example"));
    const b = Array.from(host.querySelectorAll("button")).find((node) => node.textContent === "Read website")!;
    await act(async () => b.click()); await flush();
    await act(async () => setVal(field(/^Product/), "p:pb")); await flush();
    await act(async () => resolveRead(json({ ok: true, name: "Stale Article", description: "Stale copy." }))); await flush();
    expect(field(/^Product/).value).toBe("p:pb");
    expect(text()).not.toContain("Stale Article");
    expect(text()).not.toContain("Website read.");
  });

  it("shows completed results when the status read takes longer than a polling interval", async () => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      let posts = 0;
      const run = { id: "run-a", status: "running", lead_count: 0, reason: null, error: null };
      handlers.push((u, init) => {
        if (init?.method === "POST") posts++;
        if (!u.includes("projectId=pa")) return;
        reads++;
        if (reads === 1) return json({ ok: true, leads: [], run });
        return new Promise<Response>((resolve) => setTimeout(() => resolve(json({
          ok: true, leads: [row("delayed", "Completed Lead")], run: { ...run, status: "done", lead_count: 1 },
        })), 6000));
      });
      await act(async () => { root.render(<CustomersPage />); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(text()).toContain("Completed Lead");
      expect(posts).toBe(0);
      expect(reads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an older request for project A finishing late does not replace project B's results", async () => {
    let releaseA!: () => void;
    handlers.push((u) => (u.includes("projectId=pa") ? new Promise<Response>((res) => { releaseA = () => res(json({ ok: true, leads: [row("a1", "A Lead")], working: [], run: null, oneoffs: [] })); }) : undefined));
    handlers.push((u) => (u.includes("projectId=pb") ? json({ ok: true, leads: [row("b1", "B Lead")], working: [], run: null, oneoffs: [] }) : undefined));
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    await act(async () => { setVal(field(/^Product/), "p:pb"); }); await flush();
    expect(text()).toContain("B Lead");
    await act(async () => { releaseA(); }); await flush();
    expect(text()).toContain("B Lead");
    expect(text()).not.toContain("A Lead");
  });


  it("keeps saved results when checking status fails and retries with GET only", async () => {
    let posts = 0;
    let reads = 0;
    localStorage.setItem("bm_find_customers_pa", JSON.stringify({ country: "Ghana", city: "Accra", customer: "stallholders" }));
    handlers.push((u, init) => {
      if (u === "/api/leads/find" && init?.method === "POST") {
        posts++;
        return json({ ok: false, code: "search_status_unavailable" }, 503);
      }
      if (u.includes("/api/leads?") && u.includes("projectId=pa")) {
        reads++;
        return json({ ok: true, working: [], run: null, oneoffs: [], leads: [row("a1", "Saved Lead")] });
      }
    });
    const button = (label: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === label)!;
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    await act(async () => { button("Find my first customers").click(); }); await flush();
    expect(posts).toBe(1);
    expect(text()).toContain("Saved Lead");
    expect(button("Find my first customers").disabled).toBe(true);
    const readsBefore = reads;
    await act(async () => { button("Retry loading saved results").click(); }); await flush();
    expect(reads).toBe(readsBefore + 1);
    expect(posts).toBe(1);
    expect(button("Find my first customers").disabled).toBe(false);
  });

  it("does not show project A results or a false empty message when B cannot load", async () => {
    handlers.push((u) => u.includes("projectId=pa") ? json({ ok: true, working: [], run: null, leads: [row("a1", "A Lead")] })
      : u.includes("projectId=pb") ? json({ ok: false, code: "saved_results_unavailable" }, 503) : undefined);
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    expect(text()).toContain("A Lead");
    await act(async () => { setVal(field(/^Product/), "p:pb"); }); await flush();
    expect(text()).toContain("Retry loading saved results");
    expect(text()).not.toContain("A Lead");
    expect(text()).not.toContain("No local prospect to verify");
  });

  it("project B starts empty: A's place and audience are neither shown nor saved under B", async () => {
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    await act(async () => { setVal(field(/^Country/), "Ghana"); setVal(field(/^City or area/), "Accra"); setVal(field(/^Who are your customers/), "market stallholders"); }); await flush();
    expect(JSON.parse(localStorage.getItem("bm_find_customers_pa") ?? "{}").country).toBe("Ghana");
    await act(async () => { setVal(field(/^Product/), "p:pb"); }); await flush();
    expect(field(/^Country/).value).toBe("");
    expect(field(/^City or area/).value).toBe("");
    expect(field(/^Who are your customers/).value).toBe("");
    expect(localStorage.getItem("bm_find_customers_pb")).toBeNull();
  });

  it("a failed status save is put back and says so; a saved one stays", async () => {
    handlers.push((u) => (u.includes("/api/leads?") ? json({ ok: true, leads: [row("a1", "A Lead")], working: [], run: null, oneoffs: [] }) : undefined));
    handlers.push((u, init) => (u === "/api/leads" && init?.method === "POST" ? json({ ok: false, error: "Could not save." }, 500) : undefined));
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    const status = () => field(/^What happened/);
    expect(status().value).toBe("saved");
    await act(async () => { setVal(status(), "contacted"); }); await flush();
    expect(status().value).toBe("saved");
    expect(text()).toContain("We couldn't save the change for A Lead");
    handlers.unshift((u, init) => (u === "/api/leads" && init?.method === "POST" ? json({ ok: true }) : undefined));
    await act(async () => { setVal(status(), "contacted"); }); await flush();
    expect(status().value).toBe("contacted");
  });

  it("verified buyers, unverified ones and referral sources are shown apart; unverified get no draft and referrals get a neutral ask", async () => {
    handlers.push((u) => (u.includes("/api/leads?") ? json({ ok: true, working: [], run: null, oneoffs: [], leads: [
      row("d1", "Direct Co"),
      row("u1", "Unverified Co", { location: "unconfirmed" }),
      row("r1", "Referral Org", { tier: "referral", first_message: "Hi, want a pilot of our product?" }),
    ] }) : undefined));
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    expect(text()).toContain("1 local prospect to verify");
    expect(text()).not.toMatch(/verified buyer/i); // local is not the same as a buyer
    expect(text()).toContain("1 unverified");
    expect(text()).toContain("1 referral source");
    expect(text()).toContain("Possible prospects, place not confirmed (1)");
    expect(text()).toContain("Hello Direct Co, one question about your day.");
    expect(text()).not.toContain("Hello Unverified Co"); // no draft for a lead whose place is not confirmed
    expect(text()).toContain("No message drafted yet");
    expect(text()).toContain("Ask for an introduction");
    expect(text()).not.toContain("want a pilot"); // the model's pitch is not shown to a referral source
    expect(text()).toMatch(/point me to one member or organiser/);
  });

  it("shows no draft, and offers nothing to copy, for a snippet-only result or a business with no verified contact route", async () => {
    handlers.push((u) => (u.includes("/api/leads?") ? json({ ok: true, working: [], run: null, oneoffs: [], leads: [
      row("p1", "Page Co", { source: "page" }),
      row("s1", "Snippet Co", { source: "snippet" }),
      row("n1", "No Route Co", { tier: "no_contact", source: "page" }),
    ] }) : undefined));
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    expect(text()).toContain("Hello Page Co, one question about your day.");
    expect(text()).not.toContain("Hello Snippet Co");
    expect(text()).not.toContain("Hello No Route Co");
    expect(text()).toContain("Their page was not opened here");
    expect(text()).toContain("No contact route was verified on the pages checked");
    expect(Array.from(host.querySelectorAll("button")).filter((b) => /Copy message/.test(b.textContent ?? ""))).toHaveLength(1); // only Page Co can be copied
    expect(text()).toContain("3 local prospects to verify");
    expect(text()).toContain("1 ready to contact");
    expect(text()).not.toContain("3 not contacted yet");
  });

  it("distinguishes email proof from phone-only routes on saved cards", async () => {
    handlers.push((u) => u.includes("/api/leads?") ? json({ ok: true, working: [], run: null, leads: [
      row("editor", "Editorial Co", { contact: { kind: "email" }, contact_source_url: "https://editor.example/contact" }),
      row("phone", "Phone Co", { contact: { kind: "phone" } }),
      row("legacy", "Legacy Co", { contact: { kind: "email" }, contact_source_url: "javascript:void(0)" }),
    ] }) : undefined);
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    expect(text()).toContain("Email listed");
    expect(text()).toContain("Phone listed");
    const links = Array.from(host.querySelectorAll("a")).filter((a) => a.textContent?.includes("Open email source"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://editor.example/contact"]);
  });

  it("the empty state says no local prospect to verify, and a failed search is shown as a failure, not as zero matches", async () => {
    handlers.push((u) => (u.includes("/api/leads?") ? json({ ok: true, working: [], oneoffs: [], leads: [row("r1", "Referral Org", { tier: "referral" })],
      run: { id: "run1", status: "done", lead_count: 0, reason: "No local prospect to verify in Accra yet.", error: null } }) : undefined));
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    expect(text()).toContain("No local prospect to verify in");
    expect(text()).not.toMatch(/verified buyer/i);
    await act(async () => root.unmount());
    root = createRoot(host);
    handlers.length = 0;
    handlers.push((u) => (u.includes("/api/leads?") ? json({ ok: true, working: [], oneoffs: [], leads: [],
      run: { id: "run2", status: "failed", lead_count: 0, reason: null, error: "The search services did not answer (every search failed)." } }) : undefined));
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    expect(text()).toContain("every search failed");
    expect(text()).not.toContain("No local prospect to verify");
  });

  it("a rejected clipboard write shows selectable text instead of 'Copied'", async () => {
    handlers.push((u) => (u.includes("/api/leads?") ? json({ ok: true, leads: [row("d1", "Direct Co")], working: [], run: null, oneoffs: [] }) : undefined));
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    await act(async () => { root.render(<CustomersPage />); }); await flush();
    await act(async () => { (Array.from(host.querySelectorAll("button")).find((b) => /Copy message/.test(b.textContent ?? "")) as HTMLButtonElement).click(); }); await flush();
    expect(text()).toContain("Select the text above and copy it");
    expect(text()).not.toContain("Copied");
  });
});
