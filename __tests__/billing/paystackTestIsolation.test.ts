import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {providerConfig} from "@/lib/billing/paystackReceipts";
const STAGE="https://aaaaaaaaaaaaaaaaaaaa.supabase.co", PROD="https://bbbbbbbbbbbbbbbbbbbb.supabase.co", OTHER="https://cccccccccccccccccccc.supabase.co";
const QA="00000000-0000-4000-8000-000000000001";
const stageEnv=()=> {
  vi.stubEnv("PAYSTACK_PROVIDER_MODE","test");
  vi.stubEnv("PAYSTACK_SECRET_KEY","sk_test_synthetic_fixture");
  vi.stubEnv("PAYSTACK_TEST_QA_USER_ID",QA);
  vi.stubEnv("APP_URL","https://private-staging.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",STAGE);
  vi.stubEnv("PAYSTACK_TEST_SUPABASE_ORIGIN",STAGE);
  vi.stubEnv("PAYSTACK_PRODUCTION_SUPABASE_ORIGIN",PROD);
};
beforeEach(stageEnv);
afterEach(()=>vi.unstubAllEnvs());
describe("Paystack Test Mode requires exact isolated managed database",()=>{
  it("admits only the same pinned distinct staging project",()=>{
    expect(providerConfig()).toEqual({mode:"test",key:"sk_test_synthetic_fixture",qaUserId:QA});
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",STAGE+"/");
    expect(providerConfig()?.mode).toBe("test");
  });
  it.each([
    ["NEXT_PUBLIC_SUPABASE_URL",OTHER],
    ["PAYSTACK_TEST_SUPABASE_ORIGIN",OTHER],
    ["NEXT_PUBLIC_SUPABASE_URL",""],
    ["PAYSTACK_TEST_SUPABASE_ORIGIN",""],
    ["PAYSTACK_PRODUCTION_SUPABASE_ORIGIN",""],
    ["PAYSTACK_TEST_QA_USER_ID","invalid"],
    ["PAYSTACK_SECRET_KEY","sk_live_synthetic_fixture"],
    ["NEXT_PUBLIC_SUPABASE_URL","http://aaaaaaaaaaaaaaaaaaaa.supabase.co"],
    ["NEXT_PUBLIC_SUPABASE_URL",STAGE+"/rest/v1"],
    ["NEXT_PUBLIC_SUPABASE_URL",STAGE+"?redirect=x"],
    ["NEXT_PUBLIC_SUPABASE_URL",STAGE+"#fragment"],
    ["NEXT_PUBLIC_SUPABASE_URL","https://user:pass@aaaaaaaaaaaaaaaaaaaa.supabase.co"],
    ["PAYSTACK_TEST_SUPABASE_ORIGIN","https://aaaaaaaaaaaaaaaaaaaa.supabase.co.evil.invalid"],
    ["PAYSTACK_PRODUCTION_SUPABASE_ORIGIN","https://wrong.invalid"],
    ["APP_URL","http://private-staging.invalid"],
    ["APP_URL","https://buildmind.live"],
    ["APP_URL","https://www.buildmind.live"],
    ["APP_URL","https://private-staging.invalid/path"],
    ["APP_URL","https://user:pass@private-staging.invalid"],
  ])("rejects missing, mismatched or unsafe %s %s before any provider action",(key,value)=>{
    vi.stubEnv(key,value);expect(providerConfig()).toBeNull();
  });
  it("blocks mutually matching stage and declared current production",()=>{
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",PROD);
    vi.stubEnv("PAYSTACK_TEST_SUPABASE_ORIGIN",PROD);
    expect(providerConfig()).toBeNull();
  });
  it("independently blocks known BuildMind production even if separately declared prod differs",()=>{
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://dkzucweuzvutxmilpxbd.supabase.co");
    vi.stubEnv("PAYSTACK_TEST_SUPABASE_ORIGIN","https://dkzucweuzvutxmilpxbd.supabase.co");
    expect(providerConfig()).toBeNull();
    vi.stubEnv("PAYSTACK_PRODUCTION_SUPABASE_ORIGIN","https://dkzucweuzvutxmilpxbd.supabase.co");
    expect(providerConfig()).toBeNull();
  });
  it("does not change explicit live mode or emergency cancellation admission",()=>{
    vi.stubEnv("PAYSTACK_SECRET_KEY","sk_live_synthetic_fixture");
    vi.stubEnv("PAYSTACK_PROVIDER_MODE","live");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","");
    vi.stubEnv("PAYSTACK_TEST_SUPABASE_ORIGIN","");
    vi.stubEnv("PAYSTACK_PRODUCTION_SUPABASE_ORIGIN","");
    expect(providerConfig()).toEqual({mode:"live",key:"sk_live_synthetic_fixture"});
    // Node environment absence is represented by deleting the key; some Vitest
    // versions stringify an undefined stub as the literal "undefined".
    delete process.env.PAYSTACK_PROVIDER_MODE;
    expect(process.env.PAYSTACK_PROVIDER_MODE).toBeUndefined();
    expect(providerConfig()).toBeNull();
    expect(providerConfig({cancelOnly:true})).toEqual({mode:"live",key:"sk_live_synthetic_fixture"});
  });
  it.each([["POLAR_SERVER","sandbox"],["POLAR_SERVER","typo"],["POLAR_SANDBOX_APP_ORIGIN","https://isolated.invalid"],["POLAR_SANDBOX_ACCESS_TOKEN","fixture"],["POLAR_SANDBOX_ENABLED","1"],["POLAR_SANDBOX_ENABLED","typo"],["VERCEL_ENV","preview"]])("attempted Polar Sandbox %s denies both Paystack modes including cancel", (name,value)=>{
    vi.stubEnv(name,value);expect(providerConfig()).toBeNull();
    vi.stubEnv("PAYSTACK_SECRET_KEY","sk_live_synthetic_fixture");vi.stubEnv("PAYSTACK_PROVIDER_MODE","live");
    expect(providerConfig()).toBeNull();expect(providerConfig({cancelOnly:true})).toBeNull();
  });
});
