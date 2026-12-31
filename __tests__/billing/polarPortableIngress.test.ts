import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { polarSandboxRequested,polarSandboxConfig,polarLiveConfig,matchesPolarIngress } from "@/lib/billing/polarPreview";
import { LIVE_ORIGIN,STAGE_ORIGIN,LIVE_DB,STAGE_DB,QA_USER,STAGE_PRODUCT,LIVE_TOKEN,LIVE_SIGNING,LIVE_PRODUCT,sandboxIngress,liveIngress } from "./polarIngressFixture";
const PATH="/api/billing/checkout";
function req(url=STAGE_ORIGIN+PATH,headers:Record<string,string>={host:new URL(STAGE_ORIGIN).host,origin:STAGE_ORIGIN}) {return new Request(url,{method:"POST",headers});}
beforeEach(()=>sandboxIngress());afterEach(()=>vi.unstubAllEnvs());
describe("portable Polar ingress uses independent deployment pins, not hosting markers",()=>{
  it("admits only exact Sandbox config independent of Vercel and live gate",()=>{
    expect(polarSandboxConfig()).toEqual({appOrigin:STAGE_ORIGIN,qaUserId:QA_USER,productId:STAGE_PRODUCT});
    expect(polarLiveConfig()).toBeNull();
    vi.stubEnv("VERCEL_ENV","preview");
    expect(polarSandboxConfig()?.qaUserId).toBe(QA_USER);
  });
  it.each([
    ["POLAR_SANDBOX_ENABLED",""],["POLAR_SANDBOX_ENABLED","yes"],["POLAR_SERVER","production"],
    ["POLAR_SANDBOX_APP_ORIGIN",""],["POLAR_PRODUCTION_APP_ORIGIN",""],["APP_URL","https://wrong.invalid"],
    ["NEXT_PUBLIC_APP_URL","https://wrong.invalid"],["NEXT_PUBLIC_SUPABASE_URL",""],["POLAR_SANDBOX_SUPABASE_ORIGIN",""],
    ["POLAR_PRODUCTION_SUPABASE_ORIGIN",""],["NEXT_PUBLIC_SUPABASE_URL",LIVE_DB],
    ["NEXT_PUBLIC_SUPABASE_URL","https://bbbbbbbbbbbbbbbbbbbb.supabase.co"],["NEXT_PUBLIC_SUPABASE_URL",STAGE_DB+"/rest/v1"],["NEXT_PUBLIC_SUPABASE_URL",STAGE_DB+"?key=x"],
    ["NEXT_PUBLIC_SUPABASE_URL","http://aaaaaaaaaaaaaaaaaaaa.supabase.co"],["NEXT_PUBLIC_SUPABASE_URL","https://user:pass@aaaaaaaaaaaaaaaaaaaa.supabase.co"],
    ["POLAR_SANDBOX_QA_USER_ID","invalid"],["POLAR_SANDBOX_BUILDER_PRODUCT_ID","invalid"],["POLAR_BUILDER_PRODUCT_ID",LIVE_PRODUCT],
    ["POLAR_SANDBOX_ACCESS_TOKEN",""],["POLAR_ACCESS_TOKEN",LIVE_TOKEN],["POLAR_SANDBOX_WEBHOOK_SECRET",""],["POLAR_WEBHOOK_SECRET",LIVE_SIGNING],
    ["POLAR_LIVE_BILLING","1"],["POLAR_LIVE_INGRESS_ENABLED","1"],["POLAR_LIVE_INGRESS_ENABLED","typo"],
    ["PAYSTACK_SECRET_KEY","sk_live_fictitious"],["PAYSTACK_WEBHOOK_SECRET","fictitious"],["PAYSTACK_WEBHOOK_SIGNING_SECRET","fictitious"],
    ["POLAR_AFRICA_PRODUCT_ID",LIVE_PRODUCT],["BUILDMIND_POLAR_SANDBOX_MODE","0"],["BUILDMIND_POLAR_SANDBOX_ORIGIN","https://foreign.invalid"],["BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN","https://foreign.invalid"],
  ])("rejects misconfigured stage %s %s",(key,value)=>{vi.stubEnv(key,value);expect(polarSandboxConfig()).toBeNull();expect(polarSandboxRequested()).toBe(true);});
  it("supports the other source configuration vocabulary with the same strict pins",()=>{
    vi.stubEnv("POLAR_SANDBOX_ENABLED","");vi.stubEnv("POLAR_SANDBOX_APP_ORIGIN","");vi.stubEnv("POLAR_PRODUCTION_APP_ORIGIN","");
    vi.stubEnv("BUILDMIND_POLAR_SANDBOX_MODE","1");vi.stubEnv("BUILDMIND_POLAR_SANDBOX_ORIGIN",STAGE_ORIGIN);vi.stubEnv("BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN",LIVE_ORIGIN);
    expect(polarSandboxConfig()).toEqual({appOrigin:STAGE_ORIGIN,qaUserId:QA_USER,productId:STAGE_PRODUCT});
    vi.stubEnv("POLAR_SANDBOX_ENABLED","1");vi.stubEnv("POLAR_SANDBOX_APP_ORIGIN",STAGE_ORIGIN);vi.stubEnv("POLAR_PRODUCTION_APP_ORIGIN",LIVE_ORIGIN);
    expect(polarSandboxConfig()).not.toBeNull();
  });
  it("rejects matching stage pins pointed to known production DB even when declared production differs",()=>{
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",LIVE_DB);vi.stubEnv("POLAR_SANDBOX_SUPABASE_ORIGIN",LIVE_DB);
    vi.stubEnv("POLAR_PRODUCTION_SUPABASE_ORIGIN","https://bbbbbbbbbbbbbbbbbbbb.supabase.co");
    expect(polarSandboxConfig()).toBeNull();
  });
  it.each([LIVE_ORIGIN,"https://buildmind-preview.hostless.app","https://www.buildmind.live","https://app.buildmind.live","http://protected-stage.invalid","https://user:pass@protected-stage.invalid","https://protected-stage.invalid/path","https://protected-stage.invalid?query=x","https://protected-stage.invalid:444"])("rejects matching stage app pins at unsafe/production origin %s",origin=>{
    vi.stubEnv("POLAR_SANDBOX_APP_ORIGIN",origin);vi.stubEnv("APP_URL",origin);vi.stubEnv("NEXT_PUBLIC_APP_URL",origin);
    expect(polarSandboxConfig()).toBeNull();
  });
  it("legacy production billing flag alone never opens new ingress on any platform",()=>{
    liveIngress();vi.stubEnv("POLAR_LIVE_INGRESS_ENABLED","0");vi.stubEnv("VERCEL_ENV","production");
    expect(polarLiveConfig()).toBeNull();
    vi.stubEnv("VERCEL_ENV","");expect(polarLiveConfig()).toBeNull();
  });
  it("future explicitly pinned live config has a separate activation gate (fixture only)",()=>{
    liveIngress();expect(polarLiveConfig()).toMatchObject({appOrigin:LIVE_ORIGIN,productId:LIVE_PRODUCT});
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",STAGE_DB);expect(polarLiveConfig()).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",LIVE_DB);vi.stubEnv("APP_URL",STAGE_ORIGIN);expect(polarLiveConfig()).toBeNull();
  });
  it("requires direct HTTPS URL, exact Host and same-origin browser; proxy fields only reject",()=>{
    expect(matchesPolarIngress(req(),STAGE_ORIGIN,PATH,"browser")).toBe(true);
    const headers={host:new URL(STAGE_ORIGIN).host,origin:STAGE_ORIGIN};
    const cases=[
      req(STAGE_ORIGIN+PATH,{origin:STAGE_ORIGIN}),
      req(STAGE_ORIGIN+PATH,{...headers,host:"evil.invalid","x-forwarded-host":new URL(STAGE_ORIGIN).host}),
      req("http://protected-stage.invalid"+PATH,{...headers,"x-forwarded-proto":"https"}),
      req("https://evil.invalid"+PATH,{...headers,"x-forwarded-host":new URL(STAGE_ORIGIN).host}),
      req(STAGE_ORIGIN+PATH,{host:new URL(STAGE_ORIGIN).host}),
      req(STAGE_ORIGIN+PATH,{...headers,origin:"https://evil.invalid"}),
      req(STAGE_ORIGIN+PATH+"?fake=1",headers),
      req(STAGE_ORIGIN+"/wrong",headers),
      req(STAGE_ORIGIN+PATH,{...headers,"x-forwarded-host":"evil.invalid"}),
      req(STAGE_ORIGIN+PATH,{...headers,"x-forwarded-proto":"http"}),
      req(STAGE_ORIGIN+PATH,{...headers,"x-forwarded-port":"80"}),
      req(STAGE_ORIGIN+PATH,{...headers,forwarded:"for=127.0.0.1;proto=http;host=protected-stage.invalid"}),
      req(STAGE_ORIGIN+PATH,{...headers,forwarded:"for=127.0.0.1;host=evil.invalid;proto=https"}),
    ];
    for(const r of cases) expect(matchesPolarIngress(r,STAGE_ORIGIN,PATH,"browser")).toBe(false);
    expect(matchesPolarIngress(req(STAGE_ORIGIN+PATH,{...headers,"x-forwarded-host":new URL(STAGE_ORIGIN).host,"x-forwarded-proto":"https","x-forwarded-port":"443",forwarded:'for=127.0.0.1;proto=https;host="protected-stage.invalid"'}),STAGE_ORIGIN,PATH,"browser")).toBe(true);
  });
});
