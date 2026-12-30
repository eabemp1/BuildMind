import {beforeEach,describe,expect,it,vi} from "vitest";
import {FakeDb} from "../helpers/fakeAdmin";
const f=vi.hoisted(()=>({enabled:true,scope:"live",db:null as unknown as FakeDb}));
vi.mock("@/lib/work/outcomeServer",()=>({
  workOutcomeTodayEnabledFor:()=>f.enabled,
  checkLiveWorkProject:async()=>({state:f.scope}),
  loadWorkOutcomePrompt:async()=>"",
}));
import {loadBookedExperimentForToday} from "@/lib/experimentsServer";
const P="aaaaaaaa-1111-4111-8111-111111111111",Q="bbbbbbbb-1111-4111-8111-111111111111";
const ts=()=>new Date(Date.now()-60000).toISOString();
beforeEach(()=>{
 f.enabled=true;f.scope="live";
 f.db=new FakeDb({customer_experiments:[{id:"exp",user_id:"owner",project_id:P,status:"running",updated_at:ts()}],
 experiment_events:[{id:"e1",experiment_id:"exp",user_id:"owner",who:"Private contact label",kind:"booked",detail:"Private evidence note",created_at:ts(),corrects_id:null,synthetic:false,work_item_id:null}]});
});
const countedDb=()=>({
  from(table:string){
    let selected=f.db.rows(table).slice(), limit=Infinity;
    const query:any={select:()=>query,eq:(k:string,v:unknown)=>{selected=selected.filter(r=>r[k]===v);return query;},
      in:(k:string,values:unknown[])=>{selected=selected.filter(r=>values.includes(r[k]));return query;},
      order:()=>query,limit:(n:number)=>{limit=n;return query;},
      then:(resolve:any)=>resolve(f.db.failTables.has(table)?{data:null,error:{message:"fixture unavailable"}}:
      {data:selected.slice(0,limit),count:selected.length,error:null})};
    return query;
  },
}) as any;
describe("booked experiment Today guidance",()=>{
 it("uses fixed scoped call preparation only, without customer details",async()=>{
  const s=await loadBookedExperimentForToday(countedDb(),"owner",P);
  expect(s).toContain("preparing three interview questions");expect(s).toContain("not a completed interview");
  expect(s).not.toContain("Private contact label");expect(s).not.toContain("Private evidence note");
 });
 it("defaults off and does not leak foreign or synthetic bookings",async()=>{
  f.enabled=false;expect(await loadBookedExperimentForToday(countedDb(),"owner",P)).toBe("");
  f.enabled=true;f.scope="inactive";expect(await loadBookedExperimentForToday(countedDb(),"owner",P)).toBe("");
  f.scope="live";expect(await loadBookedExperimentForToday(countedDb(),"owner",Q)).toBe("");
  expect(await loadBookedExperimentForToday(countedDb(),"foreign",P)).toBe("");
  f.db.rows("experiment_events")[0].synthetic=true;
  expect(await loadBookedExperimentForToday(countedDb(),"owner",P)).toBe("");
 });
 it("withholds incomplete results, old booking and already completed interview",async()=>{
  f.db.failTables.add("experiment_events");expect(await loadBookedExperimentForToday(countedDb(),"owner",P)).toBe("");
  f.db.failTables.clear();f.db.rows("experiment_events")[0].created_at=new Date(Date.now()-8*86400000).toISOString();
  expect(await loadBookedExperimentForToday(countedDb(),"owner",P)).toBe("");
  f.db.rows("experiment_events")[0].created_at=ts();
  f.db.rows("experiment_events").push({...f.db.rows("experiment_events")[0],id:"e2",kind:"interview_completed",created_at:new Date(Date.now()-1000).toISOString()});
  expect(await loadBookedExperimentForToday(countedDb(),"owner",P)).toBe("");
 });
});
