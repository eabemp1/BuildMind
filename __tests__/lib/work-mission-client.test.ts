import {describe,it,expect,vi} from "vitest";
import {buildAction,buildStart,decodeList,decodeMutation,readMissions,submitMission,type View} from "@/lib/work/missions/client";
const owner="aaaaaaaa-0000-4000-8000-000000000000",p="aaaaaaaa-1111-4111-8111-111111111111",q="bbbbbbbb-1111-4111-8111-111111111111",id="aaaaaaaa-2222-4222-8222-222222222222",op="aaaaaaaa-3333-4333-8333-333333333333";
const start=buildStart(p,op,"Independent shops","email")!;
if(start.action!=="start")throw Error("fixture");
const queued:View={id,project_id:p,state:"queued",revision:0,attempts:0,artifact:null,reason:null,request:start.request,created_at:"2027-01-01T00:00:00Z",updated_at:"2027-01-01T00:00:00Z",expires_at:"2027-01-02T00:00:00Z"};
const ready:View={...queued,state:"ready_for_review",revision:2,attempts:1,artifact:{state:"ready_for_review",goal:"first_customers",testOnly:true,maxSpendMicros:0,channel:"email",audience:"Independent shops",sourceState:"loaded",candidates:[{id,source:"tracker",name:"Sourced shop",sourceUrl:"https://example.invalid/shop",evidence:"Saved source",draft:"Ask about last time."}],steps:["Review"],questions:["What happened?"],note:"No contact."}};
describe("Mission UI DTO scope and intent",()=>{
 it("rejects malformed, foreign, duplicate, incoherent or excessive lists instead of empty success",()=>{
  expect(decodeList({ok:true,missions:[queued]},p)).toEqual([queued]);
  for(const invalid of [{ok:false,missions:[]},{ok:true,missions:[{...queued,project_id:q}]},{ok:true,missions:[queued,queued]},{ok:true,missions:[{...queued,state:"ready_for_review"}]},{ok:true,missions:Array(11).fill(queued)}])expect(decodeList(invalid,p)).toBeNull();
 });
 it("only builds strict zero-budget consented start and revision-guard cancel/review",()=>{
  expect(start).toMatchObject({action:"start",projectId:p,operationId:op,request:{testOnly:true,maxSpendMicros:0,consent:true}});
  expect(buildStart(p,op," ","email")).toBeNull();expect(buildAction(p,op,queued,"review")).toBeNull();
  expect(buildAction(q,op,ready,"cancel")).toBeNull();
  expect(buildAction(p,op,ready,"review")).toEqual({action:"review",projectId:p,operationId:op,missionId:id,revision:2});
 });
 it("requires same exact action, revision and owner-project response",()=>{
  expect(decodeMutation({ok:true,result:"created",mission:queued},start)).toEqual(queued);
  expect(decodeMutation({ok:true,result:"replayed",mission:ready},start)).toEqual(ready);
  expect(decodeMutation({ok:true,result:"created",mission:ready},start)).toBeNull();
  expect(decodeMutation({ok:true,result:"created",mission:{...queued,request:{...queued.request,channel:"x"}}},start)).toBeNull();
  const review=buildAction(p,op,ready,"review")!;
  expect(decodeMutation({ok:true,result:"saved",mission:{...ready,state:"reviewed",revision:3}},review)?.state).toBe("reviewed");
  expect(decodeMutation({ok:true,result:"saved",mission:{...ready,state:"reviewed",revision:2}},review)).toBeNull();
 });
 it("rejects an owner or project change before request and before decoding, no stale read",async()=>{
  const fetch=vi.fn(async()=>Response.json({ok:true,missions:[queued]})),verify=vi.fn().mockResolvedValue(false),active=vi.fn(()=>true);
  expect(await readMissions({fetch:fetch as typeof globalThis.fetch,verify,active},p,new AbortController().signal)).toEqual({ok:false,reason:"scope"});expect(fetch).not.toHaveBeenCalled();
  verify.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await readMissions({fetch:fetch as typeof globalThis.fetch,verify,active},p,new AbortController().signal)).toEqual({ok:false,reason:"scope"});expect(fetch).toHaveBeenCalledTimes(1);
 });
 it("ambiguous mutation never auto-retries, same approved immutable intent can be replayed",async()=>{
  const fetch=vi.fn().mockRejectedValueOnce(Error("network")).mockResolvedValueOnce(Response.json({ok:true,result:"replayed",mission:queued})),io={fetch:fetch as typeof globalThis.fetch,verify:async()=>true,active:()=>true};
  expect(await submitMission(io,start,new AbortController().signal)).toEqual({ok:false,reason:"unavailable"});expect(fetch).toHaveBeenCalledTimes(1);
  expect(await submitMission(io,start,new AbortController().signal)).toEqual({ok:true,value:queued});
  expect(fetch.mock.calls.map(x=>JSON.parse(x[1].body))).toEqual([start,start]);
 });
 it("conflict returns to authoritative read, never auto-submits a new command",async()=>{
  const fetch=vi.fn().mockResolvedValue(Response.json({ok:false},{status:409})),io={fetch:fetch as typeof globalThis.fetch,verify:async()=>true,active:()=>true};
  expect(await submitMission(io,start,new AbortController().signal)).toEqual({ok:false,reason:"conflict"});expect(fetch).toHaveBeenCalledTimes(1);
 });
});
