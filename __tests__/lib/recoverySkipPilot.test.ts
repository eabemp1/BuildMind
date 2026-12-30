import {describe,it,expect} from "vitest";
import {measurePilotEvidence,summarizePilot,PILOT_WINDOW_MS} from "@/lib/recoverySkipPilot";
import type {ExperimentEvent,EventKind} from "@/lib/experiments";
const start=Date.parse("2026-12-01T00:00:00Z"),now=start+PILOT_WINDOW_MS+1000;
const base={assignedAt:new Date(start).toISOString(),withdrawnAt:null,now};
const event=(id:string,kind:EventKind,at:number,extra:Partial<ExperimentEvent>={}):ExperimentEvent=>({id,who:"Fixture",kind,detail:"",created_at:new Date(at).toISOString(),synthetic:false,corrects_id:null,work_item_id:null,...extra});
describe("symmetric seven-day explicit evidence window",()=>{
 it("both arms use only the same explicit event source and exact bounded window",()=>{
   expect(measurePilotEvidence({...base,events:[[event("draft","prepared",start+1000),event("prior","sent",start-1000),event("late","sent",start+PILOT_WINDOW_MS)]]})).toBe("no_evidence");
   expect(measurePilotEvidence({...base,events:[[event("reply","replied",start+1000)]]})).toBe("evidence");
   expect(measurePilotEvidence({...base,events:[[event("send","sent",start)]]})).toBe("evidence");
 });
 it("unknown, pending and withdrawal never become a zero",()=>{
   expect(measurePilotEvidence({...base,events:null})).toBe("unknown");
   expect(measurePilotEvidence({...base,events:[],now:start+1000})).toBe("pending");
   expect(measurePilotEvidence({...base,events:[],withdrawnAt:new Date(start+1000).toISOString()})).toBe("withdrawn");
   expect(measurePilotEvidence({...base,events:[]})).toBe("no_evidence");
 });
 it("synthetic or explicitly withdrawn evidence does not count; broken lineage unknown",()=>{
   const root=event("send","sent",start+1000);
   expect(measurePilotEvidence({...base,events:[[root,event("withdraw","retracted",start+2000,{corrects_id:"send"})]]})).toBe("no_evidence");
   expect(measurePilotEvidence({...base,events:[[event("test","replied",start+1000,{synthetic:true})]]})).toBe("no_evidence");
   expect(measurePilotEvidence({...base,events:[[event("orphan","replied",start+1000,{corrects_id:"missing"})]]})).toBe("unknown");
 });
 it("reports per-arm denominators and never divides by an unknown",()=>{
   expect(summarizePilot([{arm:"offer",window:"evidence",dismissed:false},{arm:"offer",window:"unknown",dismissed:true},{arm:"holdout",window:"withdrawn",dismissed:false}])).toEqual([
    {arm:"offer",assigned:2,maturedKnown:1,maturedUnknown:1,evidence:1,withdrawn:0,pending:0,dismissed:1,knownEvidenceRate:1},
    {arm:"holdout",assigned:1,maturedKnown:0,maturedUnknown:0,evidence:0,withdrawn:1,pending:0,dismissed:0,knownEvidenceRate:null},
   ]);
 });
});
