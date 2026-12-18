// Temporary verification overlay. Do not merge or deploy to production.
import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { readPage } from "@/lib/pageReader";
import { extractDraft } from "@/lib/radar/extract";
import { runDiscovery } from "@/lib/radar/discoverRun";
import type { callModelJSON } from "@/lib/ai-providers";
import type { SearchResponse } from "@/lib/search";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const backend="https://aivqbmgecuwrhwqstnbz.supabase.co";
const publicKey="sb_publishable_NR4WOv39fTCYeeeuBxl1Cg_3ivOU-_h";
const exactOwner="695ee9b9-6b08-4988-8040-12cb67db0f8e";
const exactProject="60214261-9628-4fd6-93fd-ba01f79ffc12";
const fixtureEmail="radar-203-6fab1dce1abc4e52063b1e3a@example.com";
const tokenHash=Buffer.from("491251a82b5fa3a2c31b5c4a31714970d770a6f0a00fca8f01d029063251e1e3","hex");
const ends=Date.parse("2026-12-18T12:35:00Z");
const noCache={"Cache-Control":"private,no-store", "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'", "Referrer-Policy":"same-origin"};
const path="/api/radar/qa-intake-203";
function enabled(req:Request) {
 const host=process.env.VERCEL_URL??"";
 return process.env.VERCEL_ENV==="preview" && process.env.VERCEL_GIT_COMMIT_REF==="qa/radar-203-isolated-preview" &&
 /^buildmind-[a-z0-9-]+-emmasgroupict-4076s-projects\.vercel\.app$/.test(host) &&
 new URL(req.url).origin==="https://"+host && Date.now()<ends;
}
function refused() { return new Response("Unavailable",{status:404,headers:noCache}); }
function output(checks:Record<string,boolean>) {
 const ok=Object.values(checks).every(Boolean);
 return Response.json({ok,checks},{status:ok?200:422,headers:noCache});
}
export async function GET(req:Request) {
 if (!enabled(req)) return refused();
 return new Response('<!doctype html><title>Radar QA 203</title><h1>Radar protected staging verification</h1><form method="post" action="'+path+'"><label>Staging fixture password <input name="password" type="password" required autocomplete="off"></label><label>One-use test proof <input name="proof" type="password" required autocomplete="off"></label><button>Sign in and verify</button></form>',{headers:{...noCache,"Content-Type":"text/html; charset=utf-8"}});
}
export async function POST(req:Request) {
 if(!enabled(req) || req.headers.get("origin")!==new URL(req.url).origin) return refused();
 const form=await req.formData().catch(()=>null);
 const password=form?.get("password"), proof=form?.get("proof");
 if(typeof proof!=="string" || !/^[a-f0-9]{64}$/.test(proof) || !timingSafeEqual(createHash("sha256").update(proof).digest(),tokenHash) ||
   typeof password!=="string" || !/^[a-f0-9]{64}$/.test(password)) return refused();
 // Hard-coded staging origin; use only the isolated owner's authenticated RLS, never a service role.
 // Radar tables intentionally have no authenticated role; only the fixture's
 // owned reads and one fixed insert go to the separately scoped staging bridge.
 const fixtureFetch:typeof fetch=async (input,init)=>{
   const destination=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
   if (destination.origin!==backend) throw new Error("Non-staging traffic is disabled");
   if (destination.pathname!=="/rest/v1/radar_items") return fetch(input,init);
   const method=(init?.method??"GET").toUpperCase();
   const requestHeaders=new Headers(init?.headers);
   const authorization=requestHeaders.get("authorization")??"";
   if(!authorization.startsWith("Bearer ")) throw new Error("No staging authentication");
   if(method==="GET" && (destination.searchParams.get("user_id")!=="eq."+exactOwner || destination.searchParams.get("project_id")!=="eq."+exactProject)) throw new Error("Radar fixture scope mismatch");
   if(method!=="GET" && method!=="POST") throw new Error("Radar fixture method mismatch");
   return fetch(backend+"/functions/v1/"+"radar-203-fixture-6fab1dce-db",{method:"POST", headers:{authorization,apikey:publicKey,"x-fixture-proof":proof,"Content-Type":"application/json"},body:JSON.stringify(method==="GET"?{op:"read"}:{op:"insert",row:JSON.parse(String(init?.body))})});
 };
 const db=createClient(backend,publicKey,{global:{fetch:fixtureFetch},auth:{persistSession:false,autoRefreshToken:false}});
 const logged=await db.auth.signInWithPassword({email:fixtureEmail,password});
 if(logged.error || logged.data.user?.id!==exactOwner) return refused();
 try {
  const {data:identity,error:identityErr}=await db.auth.getUser();
  if(identityErr || identity.user?.id!==exactOwner) return refused();
  const {data:project,error:projectErr}=await db.from("projects").select("id,name").eq("id",exactProject).eq("user_id",exactOwner).maybeSingle();
  if(projectErr || project?.name!=="Radar 203 isolated QA solar") return refused();
  const scoped=()=>db.from("radar_items").select("id,title,url").eq("project_id",exactProject).eq("user_id",exactOwner);
  const initial=await scoped();
  if(initial.error || initial.data?.length!==0) return output({cleanFixture:false});
  const base=Date.now(), day=86_400_000;
  const date=(ms:number)=>new Date(ms).toLocaleDateString("en-US",{timeZone:"UTC",month:"long",day:"numeric",year:"numeric"});
  const opened=base+4*day, deadline=base+18*day;
  const applicationDeadline="Deadline: "+date(deadline);
  const eligibility="Open to founders worldwide.";
  const url="https://radar-203.example/solar-grant", title="Solar startup grant";
  const html="<title>"+title+"</title><h1>"+title+"</h1><p>Applications open on "+date(opened)+".</p><p>"+applicationDeadline+".</p><p>"+eligibility+"</p>";
  const fetchPage:typeof fetch=async input=> {
   if(String(input)!==url) throw new Error("Only the synthetic publisher is allowed");
   return new Response(html,{headers:{"Content-Type":"text/html"}});
  };
  const mock={title,deadline_at:new Date(deadline).toISOString(),eligibility,quotes:{deadline_at:applicationDeadline,eligibility}};
  const model:typeof callModelJSON=async <T>()=>mock as unknown as T;
  const search=async(query:string):Promise<SearchResponse>=>({ results: query.includes("grant") ? [{url,title,snippet:"Grant for solar startups",source_type:"web"}] : [],provider:"none",scraped:true,query });
  const run=(clock:number)=>runDiscovery(db,{userId:exactOwner,projectId:exactProject,mode:"manual"},{search,extract:input=>extractDraft(input,clock,{read:url=>readPage(url,fetchPage),model})});
  const before=await run(base);
  const noRows=await scoped();
  const held=before.ok && before.added.length===0 && before.stats.undated===1 && !noRows.error && noRows.data?.length===0;
  if(!held) return output({signedIn:true,cleanFixture:true,heldBeforeOpening:false});
  const after=await run(opened+2*day);
  const afterRows=await scoped();
  const dedup=await run(opened+2*day);
  const finalRows=await scoped();
  return output({signedIn:true,cleanFixture:true,heldBeforeOpening:held,addedAfterOpening:after.ok && after.added.length===1 &&
     !afterRows.error && afterRows.data?.length===1 && afterRows.data[0].url===url && afterRows.data[0].title===title,
     repeatedAfterOpeningIsNotDuplicate:dedup.ok && dedup.added.length===0 && !finalRows.error && finalRows.data?.length===1});
 } finally { await db.auth.signOut({scope:"local"}); }
}