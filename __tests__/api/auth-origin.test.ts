import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authPublicOrigin, safeAuthNextPath } from "@/lib/auth/redirect";

const F=vi.hoisted(()=>({claims:vi.fn(),getUser:vi.fn(),exchange:vi.fn(),oauth:vi.fn(),cookieSet:vi.fn(),create:vi.fn(),flush:vi.fn(),write:vi.fn(),from:vi.fn()}));
vi.mock("@supabase/ssr",()=>({createServerClient:F.create}));
vi.mock("next/headers",()=>({cookies:async()=>({getAll:()=>[],set:F.cookieSet})}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{exchangeCodeForSession:F.exchange,getUser:F.getUser}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:F.from})}));
vi.mock("@/lib/server/adminAuth",()=>({isAdminUser:async()=>false}));
vi.mock("@/lib/server/trialGuard",()=>({claimTrial:F.write,spentTrialRow:F.write}));
vi.mock("@/lib/server/builderAudience",()=>({hasCanonicalBillingHistory:async()=>true}));
vi.mock("@/lib/billing/server",()=>({markFoundingEligible:F.write}));
vi.mock("@/lib/ownerNotify",()=>({flushOwnerEvents:F.flush}));
vi.mock("@/lib/server/logger",()=>({logError:vi.fn()}));

import { GET as callback } from "@/app/auth/callback/route";
import { GET as google } from "@/app/api/auth/google/route";
import { middleware } from "@/middleware";

const internal="http://0.0.0.0:8000", publicOrigin="https://buildmind.live", userId="fixture-user";
const publicProxy={host:"buildmind.live","x-forwarded-host":"buildmind.live","x-forwarded-proto":"https"};
const forgedProxy={host:"evil.invalid","x-forwarded-host":"evil.invalid","x-forwarded-proto":"https",forwarded:"host=evil.invalid;proto=https"};
const req=(path:string,headers:Record<string,string>=publicProxy)=>new NextRequest(internal+path,{headers});
function location(r:Response){return r.headers.get("location")??"";}
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV","production");
  vi.stubEnv("APP_URL",publicOrigin);
  vi.stubEnv("NEXT_PUBLIC_APP_URL",publicOrigin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://auth-fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY","fixture-public");
  F.claims.mockResolvedValue({data:null,error:null});
  F.getUser.mockResolvedValue({data:{user:{id:userId,email:"fixture@example.invalid"}},error:null});
  F.exchange.mockResolvedValue({data:{session:{access_token:"synthetic"}},error:null});
  const chain = {select:()=>chain,eq:()=>chain,is:()=>chain,maybeSingle:async()=>({data:null,error:null}),then:(resolve:(r:{count:number})=>unknown)=>Promise.resolve(resolve({count:1}))};
  F.from.mockReturnValue(chain);
  F.create.mockImplementation((_url,_key,opts)=>({
    auth:{
      getClaims:F.claims,getUser:F.getUser,
      signInWithOAuth:async(arg:unknown)=>{
        await opts.cookies.setAll([{name:"sb-fixture-auth-token-code-verifier",value:"synthetic",options:{}}]);
        return F.oauth(arg);
      }
    },from:F.from,
  }));
  F.oauth.mockResolvedValue({data:{url:"https://auth-fixture.invalid/authorize"},error:null});
});
afterEach(()=>vi.unstubAllEnvs());

describe("auth redirect authority and return paths",()=>{
 it("never emits the internal listener, even under forged proxy headers",async()=>{
   for(const headers of [publicProxy,forgedProxy]){
     const anonymous=await middleware(req("/today",headers));
     expect(anonymous.status).toBe(307);expect(location(anonymous)).toBe(publicOrigin+"/auth/login");
     const error=await callback(req("/auth/callback?error=fixture",headers));
     expect(new URL(location(error)).origin).toBe(publicOrigin);
     expect(new URL(location(error)).pathname).toBe("/auth/login");
   }
   expect(F.exchange).not.toHaveBeenCalled();
 });
 it.each(["//evil.invalid","/\\evil.invalid","/%2f%2fevil.invalid","/%5cevil.invalid","/%252fevil.invalid","/bad%0Aheader","https://evil.invalid","/foo/..//evil.invalid","/api/auth/google","/auth/callback","/auth/login"])("rejects unsafe next %s",next=>{
   expect(safeAuthNextPath(next)).toBe("/today");
 });
 it("retains path, query and hash as components, not a percent-encoded pathname",async()=>{
   const target="/projects/fixture?tab=tasks&search=a%20b#first";
   expect(safeAuthNextPath(target)).toBe(target);
   const r=await callback(req("/auth/callback?code=fixture-code&next="+encodeURIComponent(target),forgedProxy));
   expect(F.exchange).toHaveBeenCalledOnce();expect(F.exchange).toHaveBeenCalledWith("fixture-code");
   expect(location(r)).toBe(publicOrigin+target);
   expect(F.write).not.toHaveBeenCalled();
 });
 it("keeps known current app origin for staging/localhost, never trusts a proxy header",()=>{
   const stage="https://fixture-supabase:38445";
   expect(authPublicOrigin(internal,{appUrl:stage,nodeEnv:"production"})).toBe(stage);
   expect(authPublicOrigin(internal,{appUrl:"https://www.buildmind.live",nodeEnv:"production"})).toBe(publicOrigin);
   expect(authPublicOrigin(internal,{appUrl:"http://0.0.0.0:8000",nodeEnv:"production"})).toBe(publicOrigin);
   expect(authPublicOrigin("https://evil.invalid/auth/callback",{nodeEnv:"production"})).toBe(publicOrigin);
   expect(authPublicOrigin("http://localhost:3000/auth/callback",{nodeEnv:"development"})).toBe("http://localhost:3000");
   expect(authPublicOrigin("http://127.0.0.1:3000/today",{appUrl:"http://127.0.0.1:3000",nodeEnv:"production"})).toBe("http://127.0.0.1:3000");
 });
 it("retains safe next from an anonymous private request and then first authenticated login redirect",async()=>{
   const first=await middleware(req("/settings?section=profile",publicProxy));
   expect(new URL(location(first)).searchParams.get("next")).toBe("/settings?section=profile");
   F.claims.mockResolvedValue({data:{claims:{sub:userId}},error:null});
   const signed=await middleware(req("/auth/login?next="+encodeURIComponent("/settings?section=profile"),forgedProxy));
   expect(location(signed)).toBe(publicOrigin+"/settings?section=profile");
   expect(signed.cookies.get("bm_onb")?.value).toBe(userId);
 });
 it("root OAuth code forwarding and authenticated sign-in entry avoid internal origin",async()=>{
   const routed=await middleware(req("/?code=fixture-code&next=%2Ftoday",publicProxy));
   expect(location(routed)).toBe(publicOrigin+"/auth/callback?code=fixture-code&next=%2Ftoday");
   F.claims.mockResolvedValue({data:{claims:{sub:userId}},error:null});
   const signed=await middleware(req("/auth/login",publicProxy));
   expect(location(signed)).toBe(publicOrigin+"/today");
 });
 it("failed code exchange redirects safely, and existing session recovery still succeeds",async()=>{
   F.exchange.mockResolvedValue({data:null,error:{message:"Synthetic exchange failure"}});
   F.getUser.mockResolvedValue({data:{user:null},error:null});
   const failed=await callback(req("/auth/callback?code=bad",forgedProxy));
   const target=new URL(location(failed));expect(target.origin).toBe(publicOrigin);expect(target.pathname).toBe("/auth/login");expect(target.searchParams.get("error")).toBe("auth_callback_failed");
   F.getUser.mockResolvedValue({data:{user:{id:userId,email:"fixture@example.invalid"}},error:null});
   const recovered=await callback(req("/auth/callback?code=already-used&next=/today",forgedProxy));
   expect(location(recovered)).toBe(publicOrigin+"/today");
 });
 it("keeps previously configured Google callback and secure PKCE verifier; errors return to apex",async()=>{
   const r=await google(req("/api/auth/google?next="+encodeURIComponent("/work?tab=drafts"),forgedProxy));
   expect(location(r)).toBe("https://auth-fixture.invalid/authorize");
   const arg=F.oauth.mock.calls[0][0];
   const cb=new URL(arg.options.redirectTo);
   expect(cb.origin).toBe("https://www.buildmind.live");expect(cb.pathname).toBe("/auth/callback");expect(cb.searchParams.get("next")).toBe("/work?tab=drafts");
   expect(F.cookieSet).toHaveBeenCalledWith("sb-fixture-auth-token-code-verifier","synthetic",expect.objectContaining({domain:".buildmind.live",secure:true,httpOnly:true,sameSite:"lax"}));
   F.oauth.mockResolvedValue({data:{url:null},error:{message:"Fixture failure"}});
   const failed=await google(req("/api/auth/google?next=//evil.invalid",forgedProxy));
   expect(new URL(location(failed)).origin).toBe(publicOrigin);
   expect(new URL(F.oauth.mock.calls[1][0].options.redirectTo).searchParams.get("next")).toBe("/today");
 });
 it("isolated Google fixture uses its own callback and host-only cookie (no production domain)",async()=>{
   const stage="https://fixture-supabase:38445";
   vi.stubEnv("APP_URL",stage);vi.stubEnv("NEXT_PUBLIC_APP_URL",stage);
   await google(req("/api/auth/google",forgedProxy));
   expect(new URL(F.oauth.mock.calls[0][0].options.redirectTo).origin).toBe(stage);
   expect(F.cookieSet.mock.calls[0][2]).not.toHaveProperty("domain");
 });
});
