import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
const m=vi.hoisted(()=>({sub:vi.fn(),ctx:vi.fn(),claim:vi.fn(),update:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:"fixture",email:"fixture@example.invalid",user_metadata:{plan:"builder",billing_status:"active"}}},error:null})}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({
  from:(table:string)=>{const q={select:()=>q,eq:()=>q,update:m.update,mabyeSingle:()=>{}};
    return {...q,select:()=>({...q,eq:()=>({...q,maybeSingle:()=>table==="subscriptions"?m.sub():m.ctx()})})};
  },
})}));
vi.mock("@/lib/server/trialGuard",()=>({claimTrial:m.claim,spentTrialRow:vi.fn()}));
import { GET } from "@/app/api/billing/status/route";
beforeEach(()=>{
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://example.invalid");vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","fixture");
  vi.clearAllMocks();m.ctx.mockResolvedValue({data:{trial_started_at:"2026-01-01T00:00:00Z",trial_ends_at:"2026-01-10T00:00:00Z",trial_expired:true},error:null});
});
afterEach(()=>vi.unstubAllEnvs());
describe("billing status agrees with protected feature access",()=>{
  it.each(["","invalid"])("malformed active paid date %j is Free, not a legacy null",async(current_period_end)=>{
    m.sub.mockResolvedValue({data:{plan:"builder",status:"active",provider:"paystack",current_period_end},error:null});
    const r=await GET();expect(await r.json()).toMatchObject({ok:true,plan:"free",basePlan:"free",trial:{active:false}});
  });
  it("legacy active null retains feature access (not receipt proof)",async()=>{
    m.sub.mockResolvedValue({data:{plan:"builder",status:"active",provider:"paystack",current_period_end:null},error:null});
    expect(await (await GET()).json()).toMatchObject({plan:"builder",basePlan:"builder"});
  });
  it("trialing without valid founder trial remains Free",async()=>{
    m.sub.mockResolvedValue({data:{plan:"builder",status:"trialing",provider:"paystack",current_period_end:"2099-01-01T00:00:00Z"},error:null});
    expect(await (await GET()).json()).toMatchObject({plan:"free",basePlan:"free",trial:{active:false}});
  });
  it("valid founder trial retains trial access, not paid subscription or cancel-at-paid-end",async()=>{
    m.ctx.mockResolvedValue({data:{trial_started_at:"2026-12-29T00:00:00Z",trial_ends_at:"2099-01-01T00:00:00Z",trial_expired:false},error:null});
    m.sub.mockResolvedValue({data:{plan:"free",status:"canceled",provider:"paystack",current_period_end:"2099-01-01T00:00:00Z",canceled_at:"2026-12-30T00:00:00Z"},error:null});
    expect(await (await GET()).json()).toMatchObject({plan:"builder",basePlan:"free",trial:{active:true},cancelAtPeriodEnd:false});
  });
});
