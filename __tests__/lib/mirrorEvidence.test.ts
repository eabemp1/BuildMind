import { describe, it, expect } from "vitest";
import { validateMirrorRows, compareMirrorEvidence } from "@/lib/mirrorEvidence";

const row=(id:string,owner="owner",project:string|null="project",note="real",action="Send a message")=>({id,user_id:owner,project_id:project,note,today_action:action});
describe("Mirror evidence scope",()=>{
  it("preserves exact matching rows and excludes tagged QA note or action",()=>{
    expect(validateMirrorRows([row("1"),row("2","owner","project","[test run] QA"),row("3","owner","project","real","[test run] example")],3,"owner","project",80)).toEqual([row("1")]);
  });
  it.each([row("2","peer"),row("2","owner","other"),row("2","owner",null)])("rejects scope drift: %j",bad=>{
    expect(()=>validateMirrorRows([row("1"),bad],2,"owner","project",80)).toThrow("invalid_mirror_scope");
  });
  it("permits legacy null only for account-wide samples",()=>expect(validateMirrorRows([row("1","owner",null)],1,"owner",null,80)).toHaveLength(1));
  it("distinguishes confirmed empty from truncation, missing count and failed data",()=>{
    expect(validateMirrorRows([],0,"owner","project",80)).toEqual([]);
    for(const [rows,count] of [[[],1], [[],null], [null,null], [[row("1"),row("1")],2]] as const) expect(()=>validateMirrorRows(rows,count,"owner","project",80)).toThrow();
    expect(()=>validateMirrorRows([row("1")],1,"owner","project",0)).toThrow();
  });
});
describe("structured founder-model comparison",()=>{
  const stat={label:"outreach",total:5,completed:1};
  it("reports actual matching counts on same evidence",()=>expect(compareMirrorEvidence([stat],[stat],5)).toEqual({status:"compared",compared:1,differences:[]}));
  it("shows denominators on disagreement, not trait claims",()=>{
    const result=compareMirrorEvidence([stat],[{...stat,completed:4}],5);
    expect(result.differences[0]).toContain("1 of 5");
    expect(result.differences[0]).toContain("4 of 5");
  });
  it("never converts missing or incomparable measures into agreement",()=>{
    expect(compareMirrorEvidence([stat],null,5).status).toBe("unavailable");
    expect(compareMirrorEvidence([stat],[{...stat,label:"technical"}],5).status).toBe("insufficient");
    expect(compareMirrorEvidence([stat],[{...stat,total:6}],5).status).toBe("unavailable");
  });
});

import { buildFounderIntelligenceState } from "@/lib/founderIntelligence";
import { loadBehavioralContext } from "@/lib/behavioralLayers";
import { vi } from "vitest";
it("both real execution pipelines derive the same structured counts using the identical snapshot",async()=>{
  const now=new Date("2027-01-01T16:00:00Z");
  const rows=Array.from({length:8},(_,i)=>({
    id:String(i),user_id:"owner",project_id:"project",today_action:i<4?"Send a customer email":"Fix the API bug",note:"Real founder report",outcome:i<4?"blocked":"completed",created_at:new Date(now.getTime()-i*86400000).toISOString()
  }));
  const state=buildFounderIntelligenceState({userId:"owner",projectId:"project",reflections:rows,now});
  const result={data:null,error:null};
  const query:any={then:(resolve:any)=>Promise.resolve(result).then(resolve)};
  for(const key of ["select","eq","gte","order","limit","maybeSingle"])query[key]=()=>query;
  const from=vi.fn(()=>query);
  const behavioral=await loadBehavioralContext({from} as any,"owner",50,null,null,{rows,now});
  expect(from).not.toHaveBeenCalledWith("reflections");
  const stats=[...behavioral.execution.strengths,...behavioral.execution.avoidanceZones].map(c=>({label:String(c.category),completed:Math.round(c.completionRate*c.totalTasks),total:c.totalTasks}));
  expect(compareMirrorEvidence(state.founder.pattern_stats??[],stats,rows.length)).toMatchObject({status:"compared",compared:2,differences:[]});
});
