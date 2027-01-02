import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { monthlyBudgetCents, reservationMicros, reserveOpenAIChat, reserveOpenAIVoice, VOICE_RESERVATION_MICRO_USD } from "@/lib/server/openaiBudget";

const mock = vi.hoisted(() => {
  const result = vi.fn(async (_signal: AbortSignal) => ({data:true,error:null}));
  const rpc = vi.fn((_name:string,_args:Record<string,number>)=>({abortSignal:result}));
  return {rpc,result};
});
vi.mock("@/lib/supabase/admin", () => ({createAdminClient: () => ({rpc:mock.rpc})}));

beforeEach(()=>{vi.stubEnv("OPENAI_MONTHLY_BUDGET_CENTS","500");mock.rpc.mockClear();mock.result.mockReset().mockResolvedValue({data:true,error:null});});
afterEach(()=>vi.unstubAllEnvs());

describe("OpenAI budget admission",()=>{
  it("requires a bounded integer amount in cents",()=>{
    for(const bad of ["","0","-1","1.5","1e3","Infinity","20001","1000001","  "])
      expect(monthlyBudgetCents({OPENAI_MONTHLY_BUDGET_CENTS:bad})).toBe(0);
    expect(monthlyBudgetCents({OPENAI_MONTHLY_BUDGET_CENTS:"15000"})).toBe(15000);
    expect(monthlyBudgetCents({OPENAI_MONTHLY_BUDGET_CENTS:"20000"})).toBe(20000);
  });
  it("prices only allowlisted models and bounds payloads and output",()=>{
    expect(reservationMicros("never-priced","{}",100)).toBeNull();
    expect(reservationMicros("__proto__","{}",100)).toBeNull();
    expect(reservationMicros("gpt-6-luna","a".repeat(196001),10)).toBeNull();
    expect(reservationMicros("gpt-6-luna","{}",0)).toBeNull();
    expect(reservationMicros("gpt-6-luna","{}",128001)).toBeNull();
    expect(reservationMicros("gpt-6-luna","é",100)).toBeGreaterThan(reservationMicros("gpt-6-luna","a",100)!);
    expect(reservationMicros("gpt-6.2-sol","{}",100)).toBeGreaterThan(reservationMicros("gpt-6-luna","{}",100)!);
  });
  it("submits a conservative atomic reservation before paid transport",async()=>{
    expect(await reserveOpenAIChat("gpt-6-luna","{}",100)).toBe(true);
    expect(mock.rpc).toHaveBeenCalledWith("reserve_openai_monthly_budget",{
      p_limit_micro_usd:5_000_000,p_amount_micro_usd:reservationMicros("gpt-6-luna","{}",100),
    });
  });
  it("missing budget or unpriced call never contacts the database",async()=>{
    vi.stubEnv("OPENAI_MONTHLY_BUDGET_CENTS","");
    expect(await reserveOpenAIChat("gpt-6-luna","{}",100)).toBe(false);
    vi.stubEnv("OPENAI_MONTHLY_BUDGET_CENTS","500");
    expect(await reserveOpenAIChat("unpriced","{}",100)).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("denials, DB outages and cancellation fail closed",async()=>{
    mock.result.mockResolvedValueOnce({data:false,error:null});
    expect(await reserveOpenAIChat("gpt-6-luna","{}",100)).toBe(false);
    mock.result.mockRejectedValueOnce(new Error("DB unavailable"));
    expect(await reserveOpenAIChat("gpt-6-luna","{}",100)).toBe(false);
    const controller = new AbortController(); controller.abort(); mock.rpc.mockClear();
    expect(await reserveOpenAIChat("gpt-6-luna","{}",100,controller.signal)).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("reserves one conservative bounded voice clip on the same atomic ledger",async()=>{
    expect(await reserveOpenAIVoice(30000)).toBe(true);
    expect(mock.rpc).toHaveBeenCalledWith("reserve_openai_monthly_budget",{p_limit_micro_usd:5_000_000,p_amount_micro_usd:VOICE_RESERVATION_MICRO_USD});
    mock.rpc.mockClear();
    for(const duration of [0,-1,30001,NaN,Infinity,1.5]) expect(await reserveOpenAIVoice(duration)).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
    vi.stubEnv("OPENAI_MONTHLY_BUDGET_CENTS","0");
    expect(await reserveOpenAIVoice(1)).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
