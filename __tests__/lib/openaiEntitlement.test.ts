import { beforeEach, describe, expect, it, vi } from "vitest";
import { canUsePaidOpenAI, hasCurrentPaidPeriod } from "@/lib/server/openaiEntitlement";
const fx = vi.hoisted(() => {
  const getUser = vi.fn(async (_token?: string): Promise<{data:{user:{id:string}|null};error:unknown}> => ({data:{user:{id:"paying-founder"}},error:null}));
  const maybeSingle = vi.fn(async (): Promise<{data:Record<string,unknown>|null;error:unknown}> => ({data:null,error:null}));
  const abortSignal = vi.fn((_s:AbortSignal)=>({maybeSingle}));
  const eq = vi.fn((_c:string,_v:string)=>({abortSignal}));
  const select = vi.fn((_s:string)=>({eq}));
  const from = vi.fn((_table:string)=>({select}));
  const headers = vi.fn(async()=>new Headers());
  return {getUser,maybeSingle,abortSignal,eq,select,from,headers};
});
vi.mock("next/headers",()=>({headers:fx.headers}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:fx.getUser}})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:fx.from})}));
const active = () => ({
  plan:"builder",status:"active",provider:"paystack",provider_reference:"verified-charge",
  current_period_start:new Date(Date.now()-1000).toISOString(),
  current_period_end:new Date(Date.now()+1000*60*60).toISOString(),
});
beforeEach(()=>{
  vi.clearAllMocks();
  fx.headers.mockReset().mockResolvedValue(new Headers());
  fx.getUser.mockReset().mockResolvedValue({data:{user:{id:"paying-founder"}},error:null});
  fx.maybeSingle.mockReset().mockResolvedValue({data:active(),error:null});
});
describe("paid OpenAI request eligibility",()=>{
  it("requires active, present, bounded paid period and provider reference",()=>{
    expect(hasCurrentPaidPeriod(active())).toBe(true);
    expect(hasCurrentPaidPeriod({...active(),provider:"polar"})).toBe(true);
    for(const patch of [
      {plan:"free"}, {status:"trialing"}, {status:"grace"}, {status:"canceled"},
      {status:"revoked"}, {provider:"manual"}, {provider_reference:" "},
      {provider_reference:null}, {current_period_start:null}, {current_period_end:null},
      {current_period_end:"invalid"}, {current_period_end:new Date(Date.now()-10).toISOString()},
      {current_period_start:new Date(Date.now()+1000).toISOString()},
    ]) expect(hasCurrentPaidPeriod({...active(),...patch})).toBe(false);
  });
  it("looks up the verified user's own subscription, not client metadata or body",async()=>{
    expect(await canUsePaidOpenAI()).toBe(true);
    expect(fx.from).toHaveBeenCalledWith("subscriptions");
    expect(fx.eq).toHaveBeenCalledWith("user_id","paying-founder");
    expect(fx.getUser).toHaveBeenCalledWith();
  });
  it("rejects missing auth, invalid auth, invalid bearer and lookup failures",async()=>{
    fx.getUser.mockResolvedValueOnce({data:{user:null},error:null});
    expect(await canUsePaidOpenAI()).toBe(false);
    expect(fx.from).not.toHaveBeenCalled();
    fx.getUser.mockResolvedValueOnce({data:{user:{id:"fake"}},error:new Error("invalid")});
    expect(await canUsePaidOpenAI()).toBe(false);
    fx.headers.mockResolvedValueOnce(new Headers({authorization:"invalid"}));
    expect(await canUsePaidOpenAI()).toBe(false);
    fx.maybeSingle.mockResolvedValueOnce({data:active(),error:new Error("failure")});
    expect(await canUsePaidOpenAI()).toBe(false);
    fx.headers.mockRejectedValueOnce(new Error("no request scope"));
    expect(await canUsePaidOpenAI()).toBe(false);
    fx.maybeSingle.mockResolvedValueOnce({data:null,error:null});
    expect(await canUsePaidOpenAI()).toBe(false);
  });
  it("verifies bearer through Supabase rather than trusting it as identity",async()=>{
    fx.headers.mockResolvedValue(new Headers({authorization:"Bearer fake-test-token"}));
    fx.getUser.mockResolvedValueOnce({data:{user:null},error:new Error("invalid")});
    expect(await canUsePaidOpenAI()).toBe(false);
    expect(fx.getUser).toHaveBeenCalledWith("fake-test-token");
    expect(fx.from).not.toHaveBeenCalled();
  });
});
