// TEMPORARY QA BRANCH ONLY. Never merge this endpoint into the release branch.
import { timingSafeEqual } from "node:crypto";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { readPage } from "@/lib/pageReader";
import { runDiscovery } from "@/lib/radar/discoverRun";
import { extractDraft } from "@/lib/radar/extract";
import type { callModelJSON } from "@/lib/ai-providers";
import type { SearchResponse } from "@/lib/search";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const path = "/api/radar/preview-fixture";
const stage = "https://aivqbmgecuwrhwqstnbz.supabase.co";
const branch = "qa/radar-201-protected-preview";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const host = /^buildmind-[a-z0-9-]+-emmasgroupict-4076s-projects\.vercel\.app$/;
const headers = { "Cache-Control": "private, no-store", "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'" };
function getConfig(req: Request) {
  const deployed = process.env.VERCEL_URL ?? "";
  const owner = process.env.RADAR_QA_201_USER ?? "";
  const projectA = process.env.RADAR_QA_201_PROJECT_A ?? "";
  const projectB = process.env.RADAR_QA_201_PROJECT_B ?? "";
  const token = process.env.RADAR_QA_201_TOKEN ?? "";
  if (process.env.VERCEL_ENV !== "preview" || process.env.VERCEL_GIT_COMMIT_REF !== branch ||
      !host.test(deployed) || new URL(req.url).origin !== "https://" + deployed ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== stage ||
      !uuid.test(owner) || !uuid.test(projectA) || !uuid.test(projectB) || projectA === projectB ||
      !/^[a-f0-9]{48,}$/.test(token) || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return { owner, projectA, projectB, token };
}
function refused(status = 404) {
  return new Response("Unavailable", { status, headers });
}
export async function GET(req: Request) {
  const cfg = getConfig(req);
  if (!cfg) return refused();
  const user = await getRouteUser();
  if (!user || user.userId !== cfg.owner) return refused();
  return new Response('<!doctype html><title>Radar QA</title><h1>Radar staging verification</h1><form method="post" action="' + path + '"><label>Test token <input name="token" type="password" required autocomplete="off"></label> <button>Run synthetic fixture</button></form>', { headers });
}
const publisher = "https://organizer.example/solar";
const first = "https://first.example/solar";
const second = "https://second.example/solar";
const edition = publisher + "?cycle=2027";
const datedA = publisher + "/2026";
const datedB = publisher + "/2027";
export async function POST(req: Request) {
  const cfg = getConfig(req);
  if (!cfg || req.headers.get("origin") !== new URL(req.url).origin) return refused();
  const user = await getRouteUser();
  if (!user || user.userId !== cfg.owner) return refused();
  const token = (await req.formData().catch(() => null))?.get("token");
  if (typeof token !== "string" || token.length !== cfg.token.length ||
      !/^[a-f0-9]+$/.test(token) ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(cfg.token))) return refused();
  const admin = createAdminClient();
  const { data: projects, error } = await admin.from("projects").select("id,name").eq("user_id", cfg.owner).in("id", [cfg.projectA, cfg.projectB]);
  if (error || projects?.length !== 2 || !projects.every(p => String(p.name).startsWith("Radar 201 isolated QA "))) return refused();
  const { data: initial, error: readErr } = await admin.from("radar_items").select("project_id,url,title").eq("user_id", cfg.owner).in("project_id", [cfg.projectA, cfg.projectB]);
  // Retain the first successful fixture's records, but never add on top of unknown data.
  const initialKeys = new Set(initial?.map(row => row.project_id + ":" + row.url));
  const priorCompleted = initial?.length === 3 && initial.every(row => row.title === "Solar grant") &&
    [cfg.projectA + ":" + publisher, cfg.projectB + ":" + publisher, cfg.projectB + ":" + edition].every(key => initialKeys.has(key));
  if (readErr || !initial || (initial.length !== 0 && !priorCompleted)) return refused(409);
  const expectedAdded = priorCompleted ? 0 : 1;
  const date = new Date(Date.now() + 31 * 86_400_000);
  const displayed = date.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
  const deadline = "Deadline: " + displayed;
  const eligible = "Open to founders worldwide.";
  const output = { title: "Solar grant", deadline_at: date.toISOString(), eligibility: eligible, quotes: { deadline_at: deadline, eligibility: eligible } };
  // Only these synthetic requests are handled. This never delegates to fetch.
  const fetchPage: typeof fetch = async url => {
    if ([first, second, edition, datedA, datedB].includes(String(url))) return new Response(null, { status: 302, headers: { location: publisher + "?utm_source=fixture" } });
    if (String(url) === publisher + "?utm_source=fixture") return new Response("<title>Worldwide solar startup grant</title><h1>Worldwide solar startup grant</h1><p>" + deadline + "</p><p>" + eligible + "</p>", { headers: { "Content-Type": "text/html" } });
    throw new Error("Unexpected fixture URL");
  };
  const model: typeof callModelJSON = async <T>() => output as unknown as T;
  const run = (projectId: string, urls: string[]) => runDiscovery(admin, { userId: cfg.owner, projectId, mode: "auto" }, {
    search: async (query): Promise<SearchResponse> => ({ results: urls.map(url => ({ url, title: "Worldwide solar startup grant", snippet: "Grant for solar startup founders", source_type: "web" })), provider: "none", scraped: true, query }),
    extract: (input, now) => extractDraft(input, now, { model, read: url => readPage(url, fetchPage) }),
  });
  const a = await run(cfg.projectA, [first, second]);
  const duplicate = await run(cfg.projectA, [second]);
  const b = await run(cfg.projectB, [second]);
  const differentEdition = await run(cfg.projectB, [edition]);
  const dated = await run(cfg.projectA, [datedA, datedB]);
  const { data: rows, error: listErr } = await admin.from("radar_items").select("project_id,url").eq("user_id", cfg.owner).in("project_id", [cfg.projectA, cfg.projectB]);
  const aUrls = rows?.filter(row => row.project_id === cfg.projectA).map(row => row.url);
  const bUrls = rows?.filter(row => row.project_id === cfg.projectB).map(row => row.url);
  const checks = {
    first: a.ok && a.added.length === expectedAdded && aUrls?.filter(url => url === publisher).length === 1,
    duplicate: duplicate.ok && duplicate.added.length === 0,
    otherOwnedProject: b.ok && b.added.length === expectedAdded && bUrls?.length === 2 && bUrls.includes(publisher),
    preservedEdition: differentEdition.ok && differentEdition.added.length === expectedAdded && bUrls?.includes(edition),
    preservedDatedPaths: dated.ok && dated.added.length === 2 && aUrls?.length === 3 && aUrls.includes(datedA) && aUrls.includes(datedB),
  };
  const ok = !listErr && Object.values(checks).every(Boolean);
  return Response.json({ ok, checks }, { status: ok ? 200 : 422, headers: { "Cache-Control": "private, no-store" } });
}
