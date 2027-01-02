import {describe,it,expect} from "vitest";
import {shownTodayInWindow,projectScopedReplay} from "@/lib/admin/todayQualityEvidence";
const now=Date.parse("2027-01-02T00:00:00Z"),since=Date.parse("2026-12-26T00:00:00Z");
const shown=(id:string,scope:Record<string,unknown>={})=>({
 id,user_id:"u1",project_id:"p1",session_id:"today_action:p1:"+id,created_at:"2026-12-28T00:00:00Z",recommendation_shown_at:"2026-12-29T00:00:00Z",action_shown:"Interview 5 active users about onboarding",outcome:"completed",...scope
});
const fact=(project_id:string|null,user_id="u1",created_at="2026-12-28T12:00:00Z")=>({project_id,user_id,created_at,what_happened:"I have no users yet, nobody has signed up"});
describe("recorded Today quality source",()=>{
 it("counts adopted founder-intelligence predictions at show time; excludes bare predictions, other sessions and future rows",()=>{
   const rows=shownTodayInWindow([
     shown("adopted",{created_at:"2026-12-20T00:00:00Z",prediction_source:"founder_intelligence"}),
     shown("legacy",{recommendation_shown_at:null}),
     shown("bare",{session_id:"founder_intelligence:template",prediction_source:"founder_intelligence"}),
     shown("completion",{session_id:"task_complete:1"}),shown("coach",{session_id:"ai_coach:1"}),
     shown("too-old",{recommendation_shown_at:"2026-12-25T23:59:59Z"}),
     shown("future",{recommendation_shown_at:"2027-01-03T00:00:00Z"})
   ],since,now);
   expect(rows.map(r=>r.id)).toEqual(["adopted","legacy"]);
   expect(rows[0]).toMatchObject({created_at:"2026-12-29T00:00:00.000Z",legacyTime:false});
   expect(rows[1].legacyTime).toBe(true);
 });
 it("rejects corrupt timestamp and duplicate source ID rather than asserting an empty count",()=>{
   expect(()=>shownTodayInWindow([shown("bad",{recommendation_shown_at:"invalid"})],since,now)).toThrow();
   expect(()=>shownTodayInWindow([shown("a"),shown("a")],since,now)).toThrow();
 });
});
describe("owner-project replay",()=>{
 it("does not borrow another project's or owner's correction or future facts",()=>{
   const acts=shownTodayInWindow([shown("a"),shown("b",{project_id:"p2",session_id:"today_action:p2:b"}),shown("c",{project_id:null})],since,now);
   const r=projectScopedReplay(acts,[fact("p2"),fact("p1","u2"),fact(null),fact("p1","u1","2026-12-30T00:00:00Z")],[]);
   expect(r).toMatchObject({total:2,flagged:1,flaggedPct:50,excludedUnscoped:1,flaggedButCompleted:1});
   expect(r.rows).toHaveLength(1);expect(r.rows[0]).not.toHaveProperty("who");expect(r.rows[0]).not.toHaveProperty("user_id");expect(JSON.stringify(r)).not.toContain("p2");
 });
 it("reports no eligible evidence as unknown, not 0% quality",()=>{
   const r=projectScopedReplay(shownTodayInWindow([shown("a",{project_id:null})],since,now),[],[]);
   expect(r).toMatchObject({total:0,flaggedPct:null,excludedUnscoped:1});
 });
 it("uses the real shown time rather than the candidate's creation time to evaluate earlier facts",()=>{
   const acts=shownTodayInWindow([shown("a",{created_at:"2026-12-26T00:00:00Z",prediction_source:"founder_intelligence"})],since,now);
   expect(projectScopedReplay(acts,[fact("p1")],[])).toMatchObject({total:1,flagged:1});
 });
});
