import { describe, it, expect } from "vitest";
import { contactFunnelReport, nextMove, tally, type ExperimentEvent, type EventKind } from "@/lib/experiments";
import { loopNext } from "@/lib/experimentLoop";
import { rollingPlan } from "@/lib/experimentPlan";

const now = Date.parse("2026-12-30T12:00:00Z");
const e = (id: string, who: string, kind: EventKind, minutes: number, extra: Partial<ExperimentEvent> = {}): ExperimentEvent =>
  ({ id, who, kind, detail: "", synthetic: false, corrects_id: null, work_item_id: null, created_at: new Date(now + minutes * 60000).toISOString(), ...extra });
const evidence = [
  ...["A","B","C","D","E"].map((who,i) => e("draft"+i, who, "prepared", -100+i)),
  e("send1","A","sent",-80), e("send2","B","sent",-79), e("reply1","A","replied",-70), e("book1","A","booked",-60),
];
describe("explicit founder-confirmed contact funnel", () => {
  it("5 distinct prepared contacts -> 2 sent -> 1 reply/booked -> 0 completed interviews / paid, while preserving latest state", () => {
    const report = contactFunnelReport(evidence,now)!;
    expect(report.allTime).toEqual({drafts:5,sent:2,replied:1,booked:1,interviewsCompleted:0,reportedPaid:0,reportedRefunded:0});
    expect(report.last7Days).toEqual(report.allTime);
    expect(tally(evidence)).toMatchObject({prepared:3,sent:1,booked:1,interviewCompleted:0});
    expect(report.pendingBooked).toBe(1);
    expect(nextMove(tally(evidence),report).headline).toMatch(/Prepare for the booked customer call/);
    expect(loopNext("validation",[],null,evidence,null,report).headline).toMatch(/Prepare for the booked customer call/);
    const exp = {id:"test", goal:"Learn why", hypothesis:"",audience:"",plan:"",status:"running" as const,decision:null,decision_note:"",created_at:evidence[0].created_at,updated_at:evidence[0].created_at,events:evidence,funnelReport:report};
    expect(rollingPlan(exp,now).milestones.find(m=>m.id==="talk3")?.done).toBe(false);
    expect(rollingPlan({...exp,events:[...evidence,e("r2","B","replied",-69),e("r3","C","replied",-68)]},now).milestones.find(m=>m.id==="talk3")?.done).toBe(false);
  });
  it("counts interview only after explicit completion and founder reported payments and refunds separately", () => {
    const rows=[...evidence,e("done","A","interview_completed",-50),e("pay","A","paid",-40),e("refund","A","refunded",-30)];
    expect(contactFunnelReport(rows,now)).toMatchObject({allTime:{interviewsCompleted:1,reportedPaid:1,reportedRefunded:1},pendingBooked:0});
    expect(tally(rows)).toMatchObject({paid:1,refunded:1});
  });
  it("dedupes normalized contact labels, never infers an earlier event, and ignores a separate test-run record", () => {
    const rows=[...evidence,e("duplicate"," a  ","sent",-77),e("one","X","booked",-66),e("two","Y","paid",-66,{synthetic:true})];
    expect(contactFunnelReport(rows,now)?.allTime).toMatchObject({drafts:5,sent:2,booked:2,reportedPaid:0});
  });
  it("retains audit history but removes a correction or withdrawal from effective counts", () => {
    const rows=[...evidence,e("correction","A","replied",-40,{corrects_id:"book1"})];
    expect(contactFunnelReport(rows,now)).toMatchObject({allTime:{booked:0,replied:1,sent:2},pendingBooked:0});
    expect(contactFunnelReport([...rows,e("withdraw","A","retracted",-30,{corrects_id:"correction"})],now)?.allTime.replied).toBe(1);
    expect(contactFunnelReport([...rows,e("withdrawSent","A","retracted",-30,{corrects_id:"send1"})],now)?.allTime.sent).toBe(1);
  });
  it("withholds incomplete or ambiguous lineage instead of fabricating zero", () => {
    for(const rows of [
      [...evidence,e("orphan","A","booked",-50,{corrects_id:"unknown"})],
      [...evidence,e("wrong","A","replied",-50,{corrects_id:"book1",synthetic:true})],
      [...evidence,e("cross","A","booked",-50,{corrects_id:"book1",work_item_id:"some-work"})],
      [...evidence,evidence[0]],
      [...evidence,e("a1","A","replied",-50,{corrects_id:"book1"}),e("a2","A","replied",-40,{corrects_id:"book1"})],
      [...evidence,e("future","A","booked",1)],
      [...evidence,e("unknownLink","A","booked",-18,{work_item_id:undefined})],
    ]) expect(contactFunnelReport(rows,now)).toBeNull();
  });
  it("stable tracker identity survives label edits, two bound contacts can share a label, and mixed identities are not guessed", () => {
    const a="aaaaaaaa-0000-4000-8000-000000000001",b="aaaaaaaa-0000-4000-8000-000000000002";
    const rows=[e("t1","A","prepared",-100,{conversation_person_id:a}),
      e("t2","Renamed A","prepared",-80,{conversation_person_id:a}),
      e("t3","Renamed A","prepared",-70,{conversation_person_id:b}),
      e("t4","Renamed A","sent",-50,{conversation_person_id:a})];
    expect(contactFunnelReport(rows,now)?.allTime).toMatchObject({drafts:2,sent:1});
    expect(contactFunnelReport([...rows,e("manual","Renamed A","sent",-30)],now)).toBeNull();
    expect(contactFunnelReport([...rows,e("wrong","Renamed A","replied",-20,{corrects_id:"t4",conversation_person_id:b})],now)).toBeNull();
  });
  it("bounded seven-day window and contradictory latest records do not prompt preparation", () => {
    expect(contactFunnelReport([e("old","A","booked",-8*24*60)],now)).toMatchObject({allTime:{booked:1},last7Days:{booked:0},pendingBooked:0});
    expect(contactFunnelReport([...evidence,e("decline","A","declined",-60)],now)?.pendingBooked).toBe(0);
  });
});
