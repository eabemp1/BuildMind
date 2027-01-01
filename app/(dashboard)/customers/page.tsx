"use client";
import React from "react";

import { plainUrl } from "@/lib/leads/save";
import { referralAsk } from "@/lib/leads/referral";
import { canDraftOutreach, draftBlockedReason } from "@/lib/leads/rank";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useProjectSummariesQuery } from "@/lib/queries";
import { getActiveProjectId } from "@/lib/api";
import { resolveCustomerProject } from "@/lib/leads/customerProjectScope";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Loader2, Copy, Check, ExternalLink } from "lucide-react";
import { DemandCheck } from "@/components/customers/DemandCheck";

type Status = "saved" | "contacted" | "replied" | "converted" | "no_reply" | "not_a_fit";
type Channel = "whatsapp" | "facebook" | "phone" | "visit" | "email" | "other";
interface LeadRow {
  id: string | null; name: string; kind: string; where: string; url: string; location?: "confirmed" | "unconfirmed";
  why_fit: string; evidence: string; how_to_reach: string; first_message: string;
  tier?: "ready" | "no_contact" | "referral"; source?: "page" | "map" | "snippet"; fit_proof?: string; already_has?: string; distinct_reason?: string; score?: number;
  contact?: { kind: "email" | "phone" | "form" | "page_message" | "none" }; contact_source_url?: string;
  status: Status; channel: Channel | null;
  country?: string; city?: string; created_at?: string;
}

// Results from different searches stay under their own heading: when it ran, and where it looked.
const CONTACT_LABEL = { email: "Email listed", phone: "Phone listed", form: "Contact page listed", page_message: "Public message route", none: "Contact not verified" } as const;

const safeContactLink = (url?: string) => {
  try {
    const u = new URL(url ?? "");
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password ? u.href : undefined;
  } catch { return undefined; }
};

const searchKey = (l?: LeadRow) => (l ? `${(l.created_at ?? "").slice(0, 10)}|${l.country ?? ""}|${l.city ?? ""}` : "");
const searchLabel = (l: LeadRow) => {
  const when = l.created_at ? new Date(l.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";
  const where = [l.city, l.country].filter(Boolean).join(", ");
  return `Search${when ? ` on ${when}` : ""}${where ? ` · ${where}` : ""}`;
};

const KIND_LABEL: Record<string, string> = { business: "Business", public_community: "Public community", page: "Public page", association: "Association", event: "Event", listing: "Listing" };
const STATUS_LABEL: Record<Status, string> = { saved: "Not contacted", contacted: "Contacted", replied: "Replied", converted: "Became a customer", no_reply: "No reply", not_a_fit: "Not a fit" };
const CHANNELS: Array<[Channel, string]> = [["whatsapp", "WhatsApp"], ["facebook", "Facebook"], ["phone", "Phone"], ["visit", "In person"], ["email", "Email"], ["other", "Other"]];

const inputCls = "min-h-[44px] w-full rounded-lg border border-[var(--bm-border2)] bg-[var(--bm-bg2)] px-3 py-2 text-[14px] text-[var(--bm-text)] outline-none focus:border-[var(--bm-accent-bd)]";

export default function CustomersPage() {
  const { data: summaries = [], isLoading: summariesLoading } = useProjectSummariesQuery();
  const [projectId, setProjectId] = useState<string | null | undefined>();
  // A one-off product for this search only. Choosing it never changes the active project.
  const [oneoff, setOneoff] = useState<{ name: string; what: string } | null>(null);
  const [savedOneoffs, setSavedOneoffs] = useState<Array<{ name: string; what: string }>>([]);
  const [website, setWebsite] = useState("");
  const [websiteBusy, setWebsiteBusy] = useState(false);
  const [websiteNote, setWebsiteNote] = useState("");
  const websiteRequest = useRef<AbortController | null>(null);

  useEffect(() => () => {
    const request = websiteRequest.current;
    websiteRequest.current = null;
    request?.abort();
  }, []);

  async function readWebsite() {
    if (!website.trim() || websiteRequest.current) return;
    const request = new AbortController();
    websiteRequest.current = request;
    setWebsiteBusy(true);
    setWebsiteNote("");
    const timeout = setTimeout(() => request.abort(new Error("timeout")), 16_000);
    try {
      const response = await fetch("/api/leads/website", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ website: website.trim() }),
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (response.status === 400) { setWebsiteNote("Enter a public website, like yourapp.com."); return; }
      if (response.status === 429) { setWebsiteNote("Too many website reads. Try later or describe the product yourself."); return; }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (request.signal.aborted) return;
      if (!data?.ok || typeof data.name !== "string" || typeof data.description !== "string") throw new Error();
      if (!oneoff) {
        setLeads([]); setRun(null); setWorking([]); setSavedScope("");
        setReadState({ scope: "", status: "loading" }); setError(""); setCustomer("");
      }
      setOneoff((current) => ({
        name: current?.name.trim() ? current.name : data.name.slice(0, 80),
        what: current?.what.trim() ? current.what : data.description.slice(0, 400),
      }));
      setWebsiteNote("Website read. Only empty fields were filled. Review the brief before searching.");
    } catch {
      if (websiteRequest.current === request) setWebsiteNote("Could not read that public homepage. Try its exact address or describe the product yourself.");
    } finally {
      clearTimeout(timeout);
      if (websiteRequest.current === request) {
        websiteRequest.current = null;
        setWebsiteBusy(false);
      }
    }
  }

  const [country, setCountry] = useState("");
  const [city, setCity] = useState("");
  const [customer, setCustomer] = useState("");
  const [storedLeads, setLeads] = useState<LeadRow[]>([]);
  const [storedWorking, setWorking] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
    const [copied, setCopied] = useState<string | null>(null);
    const [copyFailed, setCopyFailed] = useState<string | null>(null);

  useEffect(() => {
    setProjectId(getActiveProjectId());
  }, []);

  const project = useMemo(() => resolveCustomerProject(summaries, projectId), [summaries, projectId]);
  const waitingForSelection = projectId === undefined;
  const missingSelectedProject = !!projectId && !project;
  useEffect(() => {
    if (project && !oneoff && !customer) setCustomer(project.target_users ?? "");
  }, [project]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadSeq = React.useRef(0);
  const pendingRead = React.useRef<{ scope: string; seq: number } | null>(null);
  const scopeNow = React.useRef("");
  // The product behind the search: the chosen project, or the one-off brief.
  const productName = oneoff ? oneoff.name.trim() : String(project?.name ?? project?.title ?? "");
  const productWhat = oneoff ? oneoff.what.trim() : String(project?.description ?? project?.problem ?? "");
  const hasProduct = oneoff ? oneoff.name.trim().length >= 2 : !!project;
  const scopeUrl = oneoff ? `scope=oneoff&brief=${encodeURIComponent(oneoff.name.trim())}` : project ? `projectId=${project.id}` : "";
  scopeNow.current = hasProduct ? scopeUrl : "";

  type RunInfo = { id: string; status: "running" | "done" | "failed"; lead_count: number; reason: string | null; error: string | null; retryable?: boolean; stats?: { searches?: number; resultsFound?: number; pagesRead?: number; places?: number; proposed?: number } };
  const [storedRun, setRun] = useState<RunInfo | null>(null);
  const [savedScope, setSavedScope] = useState("");
  const [readState, setReadState] = useState<{ scope: string; status: "loading" | "ready" | "failed" }>({ scope: "", status: "loading" });
  const status = readState.scope === scopeUrl ? readState.status : "loading";
  const leads = savedScope === scopeUrl ? storedLeads : [];
  const working = savedScope === scopeUrl ? storedWorking : [];
  const run = savedScope === scopeUrl ? storedRun : null;

  // Only the newest request for the screen's CURRENT scope may change the screen: an older request, or one started for another
  // project, finishes later and is ignored instead of overwriting what the founder is looking at.
  async function loadSaved(isPoll = false) {
    if (!scopeUrl || !hasProduct || scopeNow.current !== scopeUrl) return;
    if (isPoll && pendingRead.current?.scope === scopeUrl) return;
    const seq = ++loadSeq.current;
    const forScope = scopeUrl;
    pendingRead.current = { scope: forScope, seq };
    const r = await fetch(`/api/leads?${scopeUrl}&country=${encodeURIComponent(country)}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) })
      .then((x) => x.ok ? x.json() : null).catch(() => null);
    if (pendingRead.current?.seq === seq) pendingRead.current = null;
    if (seq !== loadSeq.current || forScope !== scopeNow.current) return;
    if (!r?.ok || !Array.isArray(r.leads)) {
      setReadState({ scope: forScope, status: "failed" });
      return;
    }
    setSavedScope(forScope);
    setReadState({ scope: forScope, status: "ready" });
    if (Array.isArray(r.oneoffs)) setSavedOneoffs(r.oneoffs);
    setWorking(r.working ?? []);
    setRun(r.run ?? null);
    setLeads((r.leads ?? []).map((l: { id: string; lead_name: string; lead_kind: string; lead_url: string; payload: Partial<LeadRow>; status: Status; channel: Channel | null; country?: string; city?: string; created_at?: string }) => ({
        id: l.id, country: l.country, city: l.city, created_at: l.created_at, name: l.lead_name, kind: l.lead_kind, url: plainUrl(l.lead_url), status: l.status, channel: l.channel,
        where: l.payload?.where ?? "", location: l.payload?.location, why_fit: l.payload?.why_fit ?? "", evidence: l.payload?.evidence ?? "",
        how_to_reach: l.payload?.how_to_reach ?? "", first_message: l.payload?.first_message ?? "",
        contact: l.payload?.contact, contact_source_url: safeContactLink(l.payload?.contact_source_url),
        tier: l.payload?.tier, source: l.payload?.source, fit_proof: l.payload?.fit_proof ?? "", already_has: l.payload?.already_has ?? "", distinct_reason: l.payload?.distinct_reason ?? "", score: l.payload?.score,
      })));
  }
  const formKey = oneoff ? (oneoff.name.trim() ? `oneoff_${oneoff.name.trim().toLowerCase()}` : "") : (project?.id ?? "");
  // Keep the form across navigation: restore what was typed for this product.
  // The form belongs to ONE product. Switching product starts from that product's own saved form (or empty), never the previous
  // product's place or audience, and nothing is written under the new key until its own form has been loaded.
  const [formOwner, setFormOwner] = useState("");
  useEffect(() => {
    if (!formKey) return;
    let saved: { country?: string; city?: string; customer?: string } | null = null;
    try { saved = JSON.parse(localStorage.getItem(`bm_find_customers_${formKey}`) ?? "null"); } catch { /* storage unavailable */ }
    setCountry((saved?.country ?? "").slice(0, 60)); setCity((saved?.city ?? "").slice(0, 60)); setCustomer((saved?.customer ?? "").slice(0, 160));
    setFormOwner(formKey);
  }, [formKey]);
  useEffect(() => {
    if (!formKey || formOwner !== formKey || (!country && !city && !customer)) return;
    try { localStorage.setItem(`bm_find_customers_${formKey}`, JSON.stringify({ country, city, customer })); } catch { /* ignore */ }
  }, [formKey, formOwner, country, city, customer]);
  useEffect(() => { if (formOwner === formKey) void loadSaved(); }, [formKey, formOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  // While a search runs in the background, check on it every few seconds. It keeps running if you leave this page.
  const running = run?.status === "running";
  useEffect(() => {
    if (!running) return;
    // Wait for each read to settle. A slow but successful response must not be overtaken by the next timer.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await loadSaved(true);
      if (!stopped) timer = setTimeout(poll, 4000);
    };
    timer = setTimeout(poll, 4000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [running, formKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function start(more = false) {
    if (!hasProduct || status !== "ready" || busy || running) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/leads/find", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(oneoff ? { brief: { name: oneoff.name.trim(), what: oneoff.what.trim() } } : { projectId: project!.id }), country: country.trim(), city: city.trim(), customer: customer.trim(), more }),
      });
      const json = await res.json().catch(() => null);
      if (scopeNow.current !== scopeUrl) return;
      if (json?.code === "search_status_unavailable" || !json) {
        setReadState({ scope: scopeUrl, status: "failed" });
        return;
      }
      if (!res.ok || !json.ok) { setError(json.error ?? "Something went wrong. Try again."); return; }
      await loadSaved();
    } catch {
      if (scopeNow.current === scopeUrl) setReadState({ scope: scopeUrl, status: "failed" });
    } finally {
      setBusy(false);
    }
  }

  // The search already read its pages; this only asks the AI to write the leads again.
  async function retryWriting() {
    if (!run?.id || status !== "ready" || busy) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/leads/retry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: run.id }) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) { setError(json?.error ?? "Could not retry. Try again."); return; }
      await loadSaved();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function mark(l: LeadRow, status: Status, channel?: Channel | null) {
    if (!l.id) return;
    const before = { status: l.status, channel: l.channel };
    setLeads((all) => all.map((x) => (x.id === l.id ? { ...x, status, channel: channel ?? x.channel } : x)));
    // Shown as changed only if the server says it saved: otherwise put it back and say so.
    const saved = await fetch("/api/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: l.id, status, channel: channel ?? l.channel }) })
      .then(async (r) => r.ok && ((await r.json().catch(() => null)) as { ok?: boolean } | null)?.ok === true).catch(() => false);
    if (!saved) {
      setLeads((all) => all.map((x) => (x.id === l.id ? { ...x, ...before } : x)));
      setError(`We couldn't save the change for ${l.name}. It is back to how it was. Try again.`);
    }
  }

  async function copy(l: LeadRow) {
    try { await navigator.clipboard.writeText(l.first_message); setCopyFailed(null); setCopied(l.url); setTimeout(() => setCopied(null), 1500); } catch { setCopyFailed(l.url); }
  }

  const ready = country.trim().length >= 2 && customer.trim().length >= 3 && !busy && !running && hasProduct && status === "ready";

  // Group by search (date + place), newest first. Inside a search, leads not yet contacted come first.
  const groups: Array<{ key: string; leads: LeadRow[]; readyToContact: number; referrals: LeadRow[]; unverified: LeadRow[] }> = [];
  for (const l of leads) {
    const key = searchKey(l);
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, leads: [], readyToContact: 0, referrals: [], unverified: [] }));
    // Directories and general groups are introductions, not leads: kept apart and out of the count.
    if (l.tier === "referral") { g.referrals.push(l); continue; }
    // Plausible but unverified: nothing on its own page ties it to the place searched. Shown apart, never counted as a local prospect.
    // Results saved before this check carry no place verdict and are treated the same way.
    if (l.location !== "confirmed") { g.unverified.push(l); continue; }
    g.leads.push(l);
    if (l.status === "saved" && canDraftOutreach(l)) g.readyToContact++;
  }
  groups.sort((x, y) => y.key.localeCompare(x.key));
  for (const g of groups) g.leads.sort((x, y) => Number(y.status === "saved") - Number(x.status === "saved") || (y.score ?? 0) - (x.score ?? 0));

  const placeLabel = [city.trim(), country.trim()].filter(Boolean).join(", ");
  const renderLead = (l: LeadRow) => (
          <li key={l.id ?? l.url}>
            <Card className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="break-words text-[16px] font-semibold text-[var(--bm-text)]">{l.name}</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--bm-text3)]">
                    <span className="rounded-full bg-[var(--bm-bg3)] px-2 py-0.5">{KIND_LABEL[l.kind] ?? l.kind}</span>
                    {l.where && <span>{l.where}</span>}
                    {l.contact?.kind && CONTACT_LABEL[l.contact.kind] && <span>{CONTACT_LABEL[l.contact.kind]}</span>}
                  </div>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${l.status === "saved" ? "bg-[var(--bm-accent-dim)] text-[var(--bm-accent)]" : "bg-[var(--bm-bg3)] text-[var(--bm-text3)]"}`}>{STATUS_LABEL[l.status]}</span>
              </div>
              {l.location === "unconfirmed" && <p className="mt-2 rounded-[8px] px-2.5 py-1.5 text-[12px] text-[var(--bm-text2)]" style={{ background: "var(--bm-bg3)" }}>Location not confirmed on the page. Check it is in your area before you reach out.</p>}
              {l.why_fit && <p className="mt-3 text-[14px] font-medium leading-relaxed text-[var(--bm-text)]">{l.why_fit}</p>}
              {(l.fit_proof || l.already_has || l.distinct_reason || l.how_to_reach) && (
                <dl className="mt-3 grid gap-x-4 gap-y-2.5 border-t border-[var(--bm-border)] pt-3 text-[13px] leading-relaxed sm:grid-cols-[120px_1fr]">
                  {([["On their page", l.fit_proof], ["Already offers", l.already_has], ["Why reach out", l.distinct_reason], ["How to reach", l.how_to_reach]] as const).filter(([, v]) => v).map(([k, v]) => (
                    <React.Fragment key={k}>
                      <dt className="font-semibold text-[var(--bm-text3)]">{k}</dt>
                      <dd className="m-0 break-words text-[var(--bm-text2)]">{v}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
              {l.evidence && l.evidence !== l.fit_proof && <p className="mt-3 break-words border-l-2 border-[var(--bm-border2)] pl-3 text-[12.5px] leading-relaxed text-[var(--bm-text3)]">{l.evidence}</p>}
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-[13px] text-[var(--bm-accent)] underline">
                {l.tier === "referral" ? "Open the page" : "Open the source that backs this up"} <ExternalLink size={13} />
              </a>

              {l.contact_source_url && l.contact_source_url.replace(/\/$/, "") !== l.url.replace(/\/$/, "") && (
                <a href={l.contact_source_url} target="_blank" rel="noopener noreferrer" className="ml-3 inline-flex min-h-[44px] items-center gap-1.5 text-[13px] text-[var(--bm-accent)] underline">
                  Open email source <ExternalLink size={13} />
                </a>
              )}

              {(() => {
                // A directory or association is asked for an introduction, never pitched. A lead whose place is unconfirmed gets no
                // draft until the founder has checked it is in their area.
                const isReferral = l.tier === "referral";
                const blocked = isReferral ? null : draftBlockedReason(l);
                if (blocked) return <p className="mt-2 text-[13px] leading-relaxed text-[var(--bm-text2)]">{blocked === "place"
                  ? `No message drafted yet. Check on their page that they work in ${placeLabel || "your area"}, then run the search again with a local town to confirm it.`
                  : blocked === "snippet"
                    ? "No message drafted. Their page was not opened here (only a search snippet, or an unknown source). Open the page and check how to reach them first."
                    : "No message drafted. No contact route was verified on the pages checked. Find a verified way to reach them first."}</p>;
                const text = isReferral ? referralAsk({ sourceName: l.name, customers: customer, place: placeLabel }) : l.first_message;
                if (!text) return null;
                return (
                  <div className="mt-2 rounded-[10px] p-3.5" style={{ background: "var(--bm-bg3)" }}>
                    <p className="text-[12px] font-medium text-[var(--bm-text3)]">{isReferral ? "Ask for an introduction" : "First message"}</p>
                    <p className="mt-1 select-text whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[var(--bm-text)]">{text}</p>
                    <Button variant="secondary" size="sm" className="mt-3 min-h-[44px] w-full sm:w-auto" onClick={() => void copy({ ...l, first_message: text })}>
                      {copied === l.url ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy message</>}
                    </Button>
                    {copyFailed === l.url && <p role="status" className="mt-2 text-[12px] text-[var(--bm-text2)]">Your browser blocked copying. Select the text above and copy it.</p>}
                  </div>
                );
              })()}

              <div className="mt-4 grid gap-2 border-t border-[var(--bm-border)] pt-3 sm:grid-cols-2">
                <label className="text-[12px] text-[var(--bm-text3)]">What happened?
                  <select className={`${inputCls} mt-1`} value={l.status} onChange={(e) => void mark(l, e.target.value as Status)}>
                    {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                  </select>
                </label>
                <label className="text-[12px] text-[var(--bm-text3)]">How did you reach them?
                  <select className={`${inputCls} mt-1`} value={l.channel ?? ""} onChange={(e) => void mark(l, l.status, (e.target.value || null) as Channel | null)}>
                    <option value="">Not set</option>
                    {CHANNELS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                  </select>
                </label>
              </div>
            </Card>
          </li>
  );

  return (
    <div className="mx-auto max-w-[760px] px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader title="Find customers" subtitle="Choose who to reach and where. Review public prospects and their contact evidence." />

      {(waitingForSelection || (summariesLoading && summaries.length === 0)) ? (
        <p role="status" className="mt-6 text-[14px] text-[var(--bm-text3)]">Loading your projects…</p>
      ) : summaries.length === 0 ? (
        <p className="mt-6 text-[14px] text-[var(--bm-text3)]">Create a project first, then come back. <Link href="/projects/new" className="underline">New project</Link></p>
      ) : (
        <Card className="mt-4 p-4 sm:p-5">
          <div className="mb-4">
            <label htmlFor="customer-product" className="block text-[13px] text-[var(--bm-text3)]">Product
              <select id="customer-product" aria-label="Product"
                className={`${inputCls} mt-1`}
                value={oneoff ? (savedOneoffs.some((o) => o.name.toLowerCase() === oneoff.name.trim().toLowerCase()) ? `o:${oneoff.name.trim().toLowerCase()}` : "new") : project ? `p:${project.id}` : ""}
                onChange={(e) => {
                  const v = e.target.value;
                  websiteRequest.current?.abort();
                  websiteRequest.current = null;
                  setWebsite(""); setWebsiteBusy(false); setWebsiteNote("");
                  setLeads([]); setRun(null); setWorking([]); setSavedScope(""); setReadState({ scope: "", status: "loading" }); setError("");
                  if (v === "new") { setOneoff({ name: "", what: "" }); setCustomer(""); return; }
                  if (v.startsWith("o:")) { const o = savedOneoffs.find((x) => x.name.toLowerCase() === v.slice(2)); if (o) { setOneoff({ name: o.name, what: o.what }); setCustomer(""); } return; }
                  setOneoff(null); setProjectId(v.slice(2)); setCustomer("");
                }}
              >
                {!project && <option value="" disabled>Choose a project</option>}
                {summaries.map((s2) => <option key={s2.id} value={`p:${s2.id}`}>{s2.name ?? s2.title}</option>)}
                {savedOneoffs.map((o) => <option key={o.name} value={`o:${o.name.toLowerCase()}`}>{o.name} (one-off)</option>)}
                <option value="new">A different product (one-off)…</option>
              </select>
            </label>
            {!oneoff && missingSelectedProject && (
              <p role="status" className="mt-2 text-[12px] text-[var(--bm-text3)]">Your selected project isn’t available in this list yet. Wait for it or choose a different product.</p>
            )}
            {oneoff && (
              <div className="mt-3 grid gap-3">
                <label className="text-[12px] text-[var(--bm-text3)]">Product name (required for a one-off)
                  <input className={`${inputCls} mt-1`} value={oneoff.name} onChange={(e) => setOneoff({ ...oneoff, name: e.target.value })} aria-required="true" placeholder="Product name" maxLength={80} />
                </label>
                <label className="text-[12px] text-[var(--bm-text3)]">What it does, in one or two sentences (optional)
                  <textarea className={`${inputCls} mt-1 min-h-[72px]`} value={oneoff.what} onChange={(e) => setOneoff({ ...oneoff, what: e.target.value })} maxLength={400} placeholder="What it is and what problem it solves for your customers" />
                </label>
                <p className="text-[12px] text-[var(--bm-text3)]">This brief is used for this search only{project ? `. Your active project, ${String(project.name ?? project.title)}, is not changed` : ""}. It is saved with the results, so Find more keeps using it.</p>
              </div>
            )}
          </div>
          <div role="group" aria-label="Target audience and location" className="grid gap-3">
            <label className="block text-[13px] text-[var(--bm-text3)]">Who are your customers? (required)
              <input className={`${inputCls} mt-1`} value={customer} onChange={(e) => setCustomer(e.target.value)} aria-required="true" placeholder="e.g. café owners who manage bookings manually" maxLength={160} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[13px] text-[var(--bm-text3)]">Country (required)
                <input className={`${inputCls} mt-1`} value={country} onChange={(e) => setCountry(e.target.value)} aria-required="true" placeholder="Ghana" maxLength={60} />
              </label>
              <label className="text-[13px] text-[var(--bm-text3)]">City or area (optional)
                <input className={`${inputCls} mt-1`} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Accra" maxLength={60} />
              </label>
            </div>
          </div>
          <Button className="mt-4 w-full sm:w-auto" disabled={!ready} aria-describedby="customer-search-help" onClick={() => void start()}>
            {busy || running ? <><Loader2 size={14} className="animate-spin" /> Searching…</> : "Find my first customers"}
          </Button>
          <p id="customer-search-help" className="mt-2 text-[12px] leading-relaxed text-[var(--bm-text3)]">Search public sources for potential prospects. Review their evidence before contacting anyone; BuildMind does not send outreach.</p>
          {hasProduct && status === "loading" && !busy && !running && <p role="status" className="mt-2 text-[13px] text-[var(--bm-text3)]">Checking saved results before starting a new search…</p>}
          {running && <p className="mt-2 text-[13px] leading-relaxed text-[var(--bm-text2)]">Searching and reading real pages. This takes a few minutes. You can use other pages and come back; the results will be here.</p>}
          {hasProduct && status === "failed" && (
            <div className="mt-3" role="alert">
              <p className="text-[13px] leading-relaxed text-[var(--bm-text2)]">Could not check saved results or search status. Retry loading before starting another search.</p>
              <Button variant="secondary" className="mt-2 min-h-[44px]" onClick={() => void loadSaved()}>Retry loading saved results</Button>
            </div>
          )}
          {error && <p role="alert" className="mt-3 text-[13px] text-[var(--bm-red)]">{error}</p>}
          <details className="mt-4 rounded-[10px] border border-[var(--bm-border)] px-3 py-1">
            <summary className="min-h-[44px] cursor-pointer py-2 text-[13px] font-semibold leading-relaxed text-[var(--bm-text2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--bm-accent-bd)]">
              {websiteBusy ? "Optional details · reading website…" : "Optional product details & website"}
            </summary>
            {!oneoff && productName && <p className="text-[12px] text-[var(--bm-text3)]">Product context: <strong className="font-semibold text-[var(--bm-text)]">{productName}</strong></p>}
            {!oneoff && productWhat && <p className="mt-1 break-words text-[13px] leading-relaxed text-[var(--bm-text2)]">{productWhat.length > 160 ? `${productWhat.slice(0, 157)}...` : productWhat}</p>}
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--bm-text3)]">
              {!oneoff ? "Use the public homepage to start a one-off brief. Your project stays unchanged." : "Use the public homepage to fill only empty fields in this one-off brief."} The website is only read when you choose Read website.
            </p>
            <div className="mt-2 grid gap-2 pb-2">
              <label htmlFor="customer-website" className="text-[12px] text-[var(--bm-text3)]">Product website (optional)
                <input id="customer-website" className={`${inputCls} mt-1`} value={website} onChange={(e) => { setWebsite(e.target.value); setWebsiteNote(""); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void readWebsite(); } }}
                  disabled={websiteBusy} placeholder="yourapp.com" inputMode="url" autoCapitalize="none" autoCorrect="off" maxLength={240} />
              </label>
              <Button type="button" variant="secondary" size="sm" className="min-h-[44px] justify-self-start" onClick={() => void readWebsite()} disabled={websiteBusy || !website.trim()}>
                {websiteBusy ? "Reading…" : "Read website"}
              </Button>
            </div>
          </details>
          {websiteNote && <p role="status" className="mt-2 text-[12px] text-[var(--bm-text3)]">{websiteNote}</p>}
        </Card>
      )}

      {project && !oneoff && (
        <div className="mt-5">
          <DemandCheck projectId={project.id} country={country} city={city} customer={customer} defaultProblem={String(project.problem ?? project.description ?? "").slice(0, 200)} />
        </div>
      )}

      {working.length > 0 && (
        <div className="mt-5 rounded-[12px] p-4" style={{ background: "var(--bm-accent-dim)", border: "1px solid var(--bm-accent-bd)" }}>
          <p className="text-[13px] font-semibold text-[var(--bm-text)]">What is working in {country || "your country"}</p>
          <ul className="mt-2 list-disc pl-5 text-[13px] leading-relaxed text-[var(--bm-text2)]">{working.map((w) => <li key={w}>{w}</li>)}</ul>
          <p className="mt-2 text-[12px] text-[var(--bm-text3)]">From founders on BuildMind. No names or links are shared.</p>
        </div>
      )}

      {status === "ready" && run?.status === "failed" && run.retryable && (
        <div role="alert" className="mt-5 rounded-[12px] border border-[var(--bm-red)] p-4">
          <p className="text-[14px] font-semibold text-[var(--bm-text)]">Writing the leads failed</p>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--bm-text2)]">{run.error}</p>
          {run.stats && <p className="mt-1 text-[12px] text-[var(--bm-text3)]">The search itself worked: {run.stats.searches ?? 0} searches, {run.stats.pagesRead ?? 0} pages read, {run.stats.places ?? 0} map listings.</p>}
          <Button className="mt-3" disabled={busy} onClick={() => void retryWriting()} style={{ minHeight: 44 }}>{busy ? "Retrying…" : "Retry writing the leads"}</Button>
        </div>
      )}
      {status === "ready" && run?.status === "failed" && !run.retryable && <p role="alert" className="mt-5 text-[13px] text-[var(--bm-red)]">{run.error ?? "The search failed."} Try again.</p>}
      {status === "ready" && run?.status === "done" && run.reason && (
        <div className="mt-5">
          <p className="text-[13px] leading-relaxed text-[var(--bm-text2)]">{run.reason}</p>
          {run.stats && <p className="mt-1 text-[12px] text-[var(--bm-text3)]">Searches {run.stats.searches ?? 0}, results {run.stats.resultsFound ?? 0}, pages read {run.stats.pagesRead ?? 0}, map listings {run.stats.places ?? 0}, leads suggested {run.stats.proposed ?? 0}.</p>}
        </div>
      )}

      {hasProduct && groups.length > 0 && !running && (
        <div className="mt-5">
          <Button variant="secondary" disabled={busy || !ready} onClick={() => void start(true)} style={{ minHeight: 44 }}>{busy ? "Searching…" : run?.reason?.includes("ran out of time") ? "Continue the search that stopped early" : "Find more, skipping pages I already have"}</Button>
          <p className="mt-1 text-[12px] text-[var(--bm-text3)]">Uses the same product, place and customer. It skips the pages you already have and the searches already tried.</p>
        </div>
      )}

      {/* One section per search. The newest is open; older ones fold away so a long history stays short. */}
      <div className="mt-5 flex flex-col gap-4">
        {groups.map((g, gi) => (
          <details key={g.key} open={gi === 0} className="rounded-[12px] border border-[var(--bm-border)] p-3 sm:p-4">
            <summary className="flex min-h-[44px] cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-semibold text-[var(--bm-text)]">
              <span>{searchLabel(g.leads[0] ?? g.unverified[0] ?? g.referrals[0])}</span>
              <span className="text-[12px] font-normal text-[var(--bm-text3)]">{g.leads.length} local {g.leads.length === 1 ? "prospect" : "prospects"} to verify{g.leads.length === 0 ? "" : ` · ${g.readyToContact} ready to contact`}{g.unverified.length > 0 ? ` · ${g.unverified.length} unverified` : ""}{g.referrals.length > 0 ? ` · ${g.referrals.length} referral ${g.referrals.length === 1 ? "source" : "sources"}` : ""}</span>
            </summary>
            <ul className="mt-3 flex flex-col gap-3">
        {g.leads.map(renderLead)}
            </ul>
            {g.unverified.length > 0 && (
              <details className="mt-4">
                <summary className="min-h-[44px] cursor-pointer text-[13px] font-semibold text-[var(--bm-text)]">Possible prospects, place not confirmed ({g.unverified.length})</summary>
                <p className="mt-1 text-[12px] text-[var(--bm-text3)]">They fit what you described, but nothing on their own page says they work in {placeLabel || "your area"}. They are not counted as local prospects. Check before you reach out.</p>
                <ul className="mt-3 flex flex-col gap-3">{g.unverified.map(renderLead)}</ul>
              </details>
            )}
            {g.referrals.length > 0 && (
              <details className="mt-4">
                <summary className="min-h-[44px] cursor-pointer text-[13px] font-semibold text-[var(--bm-text)]">Referral sources ({g.referrals.length})</summary>
                <p className="mt-1 text-[12px] text-[var(--bm-text3)]">Directories, lists and general groups. They are not leads. Ask them to introduce you to the right organiser.</p>
                <ul className="mt-3 flex flex-col gap-3">{g.referrals.map(renderLead)}</ul>
              </details>
            )}
            {g.leads.length === 0 && (g.referrals.length > 0 || g.unverified.length > 0) && <p className="mt-3 text-[13px] text-[var(--bm-text2)]">No local prospect to verify in {placeLabel || "this place"} was found in this search. The groups below are what it did find.</p>}
            <p className="mt-3 text-[11.5px] text-[var(--bm-text3)]">Searches run on the same day for the same place are shown together.</p>
          </details>
        ))}
      </div>

      {leads.length > 0 && (
        <p className="mt-6 text-[12px] leading-relaxed text-[var(--bm-text3)]">
          Each place above came from a real page or map listing that was read during the search. Check it yourself before you contact anyone. Your results, without names or links, help other founders in your country once at least three founders have shared.
        </p>
      )}
    </div>
  );
}
