import { describe, expect, it } from "vitest";
import { recordedActivity, recordedRevenue, verifiedMomoPayers, recordedQuality, countQuota } from "@/lib/ownerDashboardMetrics";
const now = Date.parse("2026-12-31T18:00:00Z");
describe("owner report integrity",()=>{
  it("never turns plan records into paid receipts, revenue or churn",()=>{
    expect(recordedRevenue([{user_id:"a",plan:"builder"},{user_id:"a",plan:"builder"},{user_id:"b",plan:"free"}])).toEqual({mrr:null,active_builders:1,new_this_month:null,churned_this_month:null,trend:[]});
  });
  it("keeps missing activity unknown and deduplicates recorded owners with a complete preceding week",()=>{
    expect(recordedActivity(null,new Set(["a"]),now)).toEqual([]);
    const series=recordedActivity([{user_id:"a",occurred_at:"2026-11-28T23:00:00Z"},{user_id:"a",occurred_at:"2026-12-31T00:00:00Z"},{user_id:"a",occurred_at:"2026-12-31T01:00:00Z"},{user_id:"foreign",occurred_at:"2026-12-31T00:00:00Z"}],new Set(["a"]),now);
    expect(series[0]).toMatchObject({date:"2026-12-02",dau:0,wau:1});
    expect(series.at(-1)).toMatchObject({dau:1,wau:1});
  });
  it("keeps unknown quality distinct from known zero and discards unclassified verdicts",()=>{
    expect(recordedQuality(null,now)).toMatchObject({available:false,overallPassRate:null});
    expect(recordedQuality([],now)).toMatchObject({available:true,total:0,overallPassRate:null});
    expect(recordedQuality([{created_at:"2026-12-31T00:00:00Z",verdict:"pass"},{created_at:"2026-12-31T00:00:00Z",verdict:"unknown"}],now)).toMatchObject({total:1,unknownVerdicts:1,overallPassRate:100,topRejectReasons:[]});
  });
  it("does not convert unreadable or malformed counters into observed zeros",()=>{
    expect(countQuota(null,new Set(["a"]))).toBeNull();
    expect(countQuota([{user_id:"a",feature:"general",count:-1}],new Set(["a"]))).toBeNull();
    expect(countQuota([{user_id:"a",feature:"general",count:2},{user_id:"a",feature:"core",count:3}],new Set(["a"]))?.get("a")).toBe(5);
  });
});

describe("verified MoMo payers only",()=>{
  const r=(n:number,user:string,patch:Record<string,unknown>={})=>({mode:"live",reference:`bm-momo-00000000-0000-4000-8000-${String(n).padStart(12,"0")}`,user_id:user,currency:"GHS",amount_minor:44500,paid_at:"2026-12-30T00:00:00Z",revoked_at:null,...patch});
  it("counts distinct eligible verified purchasers including renewals, not QA or reversals",()=>{
    expect(verifiedMomoPayers([r(1,"a"),r(2,"a"),r(3,"qa"),r(4,"b",{revoked_at:"2026-12-31T00:00:00Z"})],new Set(["a","b"]),now)).toBe(1);
    expect(verifiedMomoPayers([],new Set(["a"]),now)).toBe(0);
  });
  it("invalid or incomplete source is unknown, never plan-derived or test-paying",()=>{
    expect(verifiedMomoPayers(null,new Set(["a"]),now)).toBeNull();
    expect(verifiedMomoPayers([r(1,"a",{mode:"test"})],new Set(["a"]),now)).toBeNull();
    expect(verifiedMomoPayers([r(1,"a",{paid_at:"2026-12-27T23:59:00Z"})],new Set(["a"]),now)).toBeNull();
    expect(verifiedMomoPayers([r(1,"a"),r(1,"a")],new Set(["a"]),now)).toBeNull();
  });
});
