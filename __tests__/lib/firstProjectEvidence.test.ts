import {describe,it,expect} from "vitest";
import {firstProjectEvidence} from "@/lib/admin/firstProjectEvidence";
import {founderStatus} from "@/lib/admin/founderStatus";

const now = Date.parse("2027-01-02T00:00:00Z");
const project = {id:"p1",userId:"u1",createdAt:"2026-12-29T00:00:00Z"};
const log = (id:string, title:string, outcome:string|null, at:string, other:Record<string,unknown>={})=>({
  id,user_id:"u1",project_id:"p1",session_id:`today_action:p1:${id}`,action_shown:title,outcome,created_at:at,...other
});
const event=(project_id:string,user_id:string,created_at:string)=>({project_id,user_id,created_at,rules:["first_run_curated"]});
describe("first project evidence",()=>{
  it("keeps owner AND project, honors shown time, excludes unshown, scopes curation",()=>{
    const time="2026-12-30T00:00:00Z";
    const r=firstProjectEvidence(project,[
      log("x","Other project","completed",time,{project_id:"p2"}),
      log("y","Other user","completed",time,{user_id:"u2"}),
      log("z","Projectless","completed",time,{project_id:null}),
      log("w","Unshown","completed",time,{session_id:"prediction:123"}),
      log("v","Future","completed",time,{recommendation_shown_at:"2027-01-03T00:00:00Z"}),
      log("u","Pre-project","completed","2026-12-28T00:00:00Z"),
      log("a","Real","pending",time,{recommendation_shown_at:"2026-12-31T00:00:00Z"}),
      log("b","Legacy","completed",time),
    ],[event("p2","u1",time),event("p1","u2",time),event("p1","u1","2026-12-31T00:01:00Z")],now);
    expect(r.tasks).toEqual([{task:"Legacy",outcome:"completed",curated:false},{task:"Real",outcome:"pending",curated:true}]);
    expect(r).toMatchObject({activeDays:2,lastSeenDays:2,recordedCompleted:1,finished:1});
  });
  it("does not falsely flag founders whose fourth task or repeated title later completed",()=>{
    const r=firstProjectEvidence(project,[
      log("1","A","pending","2026-12-29T01:00:00Z"),
      log("2","B","blocked","2026-12-29T02:00:00Z"),
      log("3","C","skipped","2026-12-30T00:00:00Z"),
      log("4","D","completed","2027-01-01T00:00:00Z"),
      log("5","A","completed","2027-01-01T00:01:00Z"),
      log("6","D","completed","2027-01-01T00:02:00Z"),
    ],[],now);
    expect(r.tasks.map(t=>t.task)).toEqual(["A","B","C"]);
    expect(r.finished).toBe(0);
    expect(r.recordedCompleted).toBe(2);
    expect(founderStatus({...r,finished:r.recordedCompleted}).level).toBe("ok");
  });
  it("does not disguise corrupt scoped timestamps as a valid empty report",()=>{
    expect(()=>firstProjectEvidence(project,[log("a","Task",null,"bad")],[],now)).toThrow("Invalid evidence");
  });
});
