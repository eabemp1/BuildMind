import {describe,it,expect} from "vitest";
import {latestEvidenceCue,quietAllowsCue,readCueState,visibleEvidenceCue,dismissedCueState,CUE_COOLDOWN_MS,validDay} from "@/lib/evidenceCue";
import type {ExperimentEvent} from "@/lib/experiments";
const project="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222",experiment="33333333-3333-4333-8333-333333333333";
const now=Date.parse("2026-12-31T12:00:00Z");
const id=(n:number)=>`aaaaaaaa-aaaa-4aaa-aaaa-${String(n).padStart(12,"0")}`;
const exp={id:experiment,project_id:project,status:"running",decision:null};
const event=(n:number,kind:ExperimentEvent["kind"]="interview_completed",overrides:Partial<ExperimentEvent&{experiment_id:string}>={})=>({id:id(n),experiment_id:experiment,kind,who:"private",detail:"private note",synthetic:false,corrects_id:null,work_item_id:null,conversation_person_id:null,created_at:new Date(now-(4-n)*3600000).toISOString(),...overrides});
describe("evidence follow-up policy",()=>{
 it("only newest explicit corrected interview with an open decision is eligible",()=>{
  expect(latestEvidenceCue(project,[exp],[event(1)],now)).toEqual({kind:"interview_completed",evidenceId:id(1),experimentId:experiment,recordedAt:event(1).created_at});
  for(const e of [{...exp,status:"decided",decision:"stop"},{...exp,decision:"continue"},{...exp,status:"archived"},{...exp,project_id:other}])expect(latestEvidenceCue(project,[e],[event(1)],now)).toBeNull();
  for(const kind of ["prepared","sent","conversation","paid","no_reply","declined"] as const)expect(latestEvidenceCue(project,[exp],[event(1,kind)],now)).toBeNull();
 });
 it("suppresses stale, future, synthetic, missing-scope, ambiguous and corrected history",()=>{
  for(const rows of [[event(1,"interview_completed",{synthetic:true})],[event(1,"interview_completed",{created_at:"2026-12-27T12:00:00Z"})],
    [event(1,"interview_completed",{created_at:"2027-01-01T12:00:00Z"})],[event(1,"interview_completed",{experiment_id:other})],
    [event(1),event(2,"retracted",{corrects_id:id(1)})],[event(1),event(2,"no_reply",{corrects_id:id(1)})],
    [event(1),event(2,"interview_completed",{created_at:event(1).created_at})],[event(1),event(2,"retracted",{corrects_id:id(9)})],[event(1),event(1)]])
    expect(latestEvidenceCue(project,[exp],rows,now)).toBeNull();
 });
 it("newer correction cannot resurrect an older interview; new genuine evidence can qualify",()=>{
  expect(latestEvidenceCue(project,[exp],[event(1),event(2),event(3,"retracted",{corrects_id:id(2)})],now)).toBeNull();
  expect(latestEvidenceCue(project,[exp],[event(1),event(2),event(3,"retracted",{corrects_id:id(2)}),event(4,"interview_completed",{who:"another contact"})],now)?.evidenceId).toBe(id(4));
 });
 it("prepares a newly booked contact without claiming an interview, schedule, or later withdrawn outcome",()=>{
  const booked=event(2,"booked");
  expect(latestEvidenceCue(project,[exp],[event(1,"replied"),booked],now)).toEqual({kind:"booked",evidenceId:id(2),experimentId:experiment,recordedAt:booked.created_at});
  for(const rows of [[event(1,"booked"),booked],[event(1,"booked"),event(2,"booked",{who:"  PRIVATE  "})],
   [event(1,"booked"),event(2,"booked",{corrects_id:id(1)})],[booked,event(3,"declined")],
   [booked,event(3,"retracted",{corrects_id:id(2)})],[event(1,"booked",{synthetic:true})],
   [booked,event(3,"booked",{created_at:booked.created_at,who:"different"})]])expect(latestEvidenceCue(project,[exp],rows,now)).toBeNull();
  expect(latestEvidenceCue(project,[exp],[event(1,"booked"),event(2,"booked",{who:"different"})],now)?.evidenceId).toBe(id(2));
 });
 it("same-contact transition from dismissed booking to a later genuine interview bypasses cooldown once, unrelated cues do not",()=>{
  const booked=event(1,"booked");
  const prep=latestEvidenceCue(project,[exp],[booked],now)!;
  const dismissedAt=Date.parse(booked.created_at)+1000;
  const state=dismissedCueState(null,prep,dismissedAt);
  expect(visibleEvidenceCue(prep,state,now)).toBeNull();
  const completed=event(2);
  const candidate=latestEvidenceCue(project,[exp],[booked,completed],now)!;
  expect(candidate.priorBookingId).toBe(id(1));
  expect(visibleEvidenceCue(candidate,state,now)).toEqual({kind:"interview_completed",evidenceId:id(2),experimentId:experiment,recordedAt:completed.created_at});
  expect(visibleEvidenceCue(candidate,dismissedCueState(state,candidate,now),now)).toBeNull();
  const unrelated=latestEvidenceCue(project,[exp],[booked,event(2,"interview_completed",{who:"different"})],now)!;
  expect(visibleEvidenceCue(unrelated,state,now)).toBeNull();
  expect(visibleEvidenceCue(candidate,{...state,lastDismissedAt:new Date(now).toISOString()},now)).toBeNull();
 });
 it("quiet-day and inactivity checks fail closed for malformed or missing values",()=>{
  expect(quietAllowsCue([],0,"2026-12-31","2026-12-31")).toBe(true);
  for(const [quiet,inactive,utc,local] of [[null,0,"2026-12-31","2026-12-31"],[["bad"],0,"2026-12-31","2026-12-31"],
   [["2026-12-31"],0,"2026-12-31","2027-01-01"],[["2027-01-01"],0,"2026-12-31","2027-01-01"],
   [[],undefined,"2026-12-31","2026-12-31"],[[],15,"2026-12-31","2026-12-31"],[[],5,"2026-12-31","2026-12-31"]])
   expect(quietAllowsCue(quiet,inactive,utc as string,local as string)).toBe(false);
  expect(validDay("2026-02-30")).toBe(false);
 });
 it("read-only refresh stays stable; dismissed exact evidence and newer cooldown are durable",()=>{
  const a=latestEvidenceCue(project,[exp],[event(1)],now)!;
  const b=latestEvidenceCue(project,[exp],[event(2,"interview_completed",{who:"different"})],now)!;
  expect(visibleEvidenceCue(a,null,now)).toEqual(a);expect(visibleEvidenceCue(a,null,now)).toEqual(a);
  const state=dismissedCueState(null,a,now);
  expect(readCueState(state,now)).toEqual(state);
  expect(visibleEvidenceCue(a,state,now+CUE_COOLDOWN_MS+1)).toBeNull();
  expect(visibleEvidenceCue(b,state,now+CUE_COOLDOWN_MS-1)).toBeNull();
  expect(visibleEvidenceCue(b,state,now+CUE_COOLDOWN_MS)).toEqual(b);
  expect(readCueState({...state,lastDismissedAt:"bad"},now)).toBeNull();
  expect(readCueState({...state,dismissed:[id(1),id(1)]},now)).toBeNull();
 });
});
