import { describe,it,expect } from "vitest";
import { evidenceMilestones } from "@/lib/evidenceMilestones";
import type { ExperimentEvent } from "@/lib/experiments";
const project="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const other="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const experiment="cccccccc-cccc-4ccc-accc-cccccccccccc";
const date="2026-12-02T10:00:00Z";
const now=Date.parse("2026-12-10T00:00:00Z");
const id=(n:number)=>`dddddddd-dddd-4ddd-addd-${String(n).padStart(12,"0")}`;
const record=(n:number,kind:ExperimentEvent["kind"], overrides:Partial<ExperimentEvent&{experiment_id:string}>={})=>({id:id(n),experiment_id:experiment,kind,who:"secret contact",detail:"secret note",created_at:date,corrects_id:null,synthetic:false,work_item_id:null,conversation_person_id:null,...overrides});
const exp=(overrides:Record<string,unknown>={})=>({id:experiment,project_id:project,status:"decided",decision:"stop",decision_note:"It did not work",updated_at:date,...overrides});
describe("meaningful evidence milestones",()=>{
 it("no inferred interview from draft, sent, booked, conversation",()=>{
   expect(evidenceMilestones(project,[exp()],[record(1,"prepared"),record(2,"sent"),record(3,"booked"),record(4,"conversation")],now)).toEqual({state:"available",interview:null,decision:{decision:"stop"}});
 });
 it("returns first currently effective recorded interview only, not private data",()=>{
   const result=evidenceMilestones(project,[exp()],[record(1,"interview_completed",{created_at:"2026-12-01T12:00:00Z"}),record(2,"interview_completed"),record(3,"interview_completed",{synthetic:true,created_at:"2026-11-01T00:00:00Z"})],now);
   expect(result).toEqual({state:"available",interview:{recordedAt:"2026-12-01T12:00:00.000Z"},decision:{decision:"stop"}});
   expect(JSON.stringify(result)).not.toContain("secret");
 });
 it("withdrawn or corrected interview doesn't survive",()=>{
   expect(evidenceMilestones(project,[exp()],[record(1,"interview_completed"),record(2,"retracted",{corrects_id:id(1)})],now)).toEqual({state:"available",interview:null,decision:null});
   expect(evidenceMilestones(project,[exp()],[record(1,"interview_completed"),record(2,"no_reply",{corrects_id:id(1)})],now)).toEqual({state:"available",interview:null,decision:{decision:"stop"}});
 });
 it("synthetic-only or prepared records cannot back decisions",()=>{
  for(const rows of [[record(1,"interview_completed",{synthetic:true})],[record(1,"prepared")],[record(1,"note")]]) expect(evidenceMilestones(project,[exp()],rows,now)).toEqual({state:"available",interview:null,decision:null});
 });
 it("decision needs explicit current status, meaningful rationale and result",()=>{
  for(const patch of [{status:"running"},{decision_note:"   "},{decision:"invented"}]) expect(evidenceMilestones(project,[exp(patch)],[record(1,"declined")],now)?.decision).toBeNull();
  expect(evidenceMilestones(project,[exp()],[record(1,"declined")],now)?.decision).toEqual({decision:"stop"});
 });
 it("unknown scope, duplicate, future, malformed or ambiguous correction fail closed",()=>{
  expect(evidenceMilestones(project,[exp({project_id:other})],[],now)).toBeNull();
  for(const rows of [[record(1,"interview_completed",{experiment_id:other})],[record(1,"interview_completed"),record(1,"interview_completed")],[record(1,"interview_completed",{created_at:"2027-01-01T00:00:00Z"})],[record(1,"interview_completed",{synthetic:undefined})],[record(1,"interview_completed",{corrects_id:id(2)})],[record(1,"interview_completed"),record(2,"no_reply",{corrects_id:id(1),synthetic:true})]]) expect(evidenceMilestones(project,[exp()],rows,now)).toBeNull();
 });
});
