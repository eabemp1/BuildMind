
import { test } from "vitest";
import assert from 'node:assert/strict';
import { buildFirstAction, pickFirstActionConcern, readFirstAction } from "@/lib/onboarding/firstAction";
const action=(worries: string[], opts: Partial<Parameters<typeof buildFirstAction>[0]> = {})=>buildFirstAction({ownerId:"owner-a",projectId:"project-a",worries,...opts});
const input=["Avoiding talking to customers"];
const destinations=[
 ["Avoiding talking to customers","customers","/customers"],
 ["Don't know if people want this","experiment","/experiments"],
 ["A competitor is ahead of me","competition","/break"],
 ["Running out of money","resources","/work"],
 ["Production costs are too high","resources","/work"],
 ["Not finishing things fast enough","resources","/work"],
 ["I don't have the tools or help I need","resources","/work"],
];
for(const [w, expected, route] of destinations) test(w,()=>{
 const x=action([w]); assert.ok(x); assert.equal(x?.kind,expected);assert.equal(x?.href,route);assert.equal(x.projectId,"project-a");
 assert.ok(x.task.length>15 && x.why.length>15);
});
test('known concern with optional notes remains usable; multiple different paths do not guess',()=>{
 assert.equal(pickFirstActionConcern([input[0],"Feeling exhausted"])?.kind,"customers");
 assert.equal(action([input[0],"A competitor is ahead of me"]),null);
 assert.equal(action(["unknown","   "]),null);
});
test('redundant clicks and same-destination concerns select the first explicit concern',()=>{
 const x=action(["Production costs are too high","Running out of money","Production costs are too high"]);
 assert.match(x?.task??"",/costs/);
});
test('tool destination is not minted before proven owner and project',()=>{
 assert.equal(action(input,{projectId:" "}),null);
 assert.equal(action(input,{ownerId:""}),null);
});
test('audience and other limits tune draft without leaking user content in route',()=>{
 const x=action(input,{audience:"shop owners",worries:[...input,"No budget for this","Too little time"]});
 assert.equal(x?.href,"/customers");assert.ok(x);assert.match(x.task,/shop owners/);assert.match(x.why,/without spending/);
});
test('free, time-available hint takes no paid part; invalid numbers are ignored',()=>{
 const x=action(["Don't know if people want this"],{timeMinutes:5,worries:["Don't know if people want this","No budget for this"]});
 assert.ok(x);assert.match(x.why,/5 minutes/);assert.match(x.why,/without spending/);
 const y=action(["Don't know if people want this"],{timeMinutes:-1});assert.ok(y);assert.doesNotMatch(y.why,/-1 minutes/);
});
test('Today reads only exact owner/project and known fixed context',()=>{
 const x=action(input);
 assert.deepEqual(readFirstAction(x,"owner-a","project-a"),x);
 assert.equal(readFirstAction(x,"owner-a","project-b"),null);
 assert.equal(readFirstAction(x,"owner-b","project-a"),null);
 assert.equal(readFirstAction({...x,href:"//untrusted.example"},"owner-a","project-a"),null);
 assert.equal(readFirstAction({...x,kind:"constructor"},"owner-a","project-a"),null);
});

for(const [focus,expected] of [["I need customers","/customers"],["Don't know if people want this","/experiments"],["A competitor is ahead of me","/break"]]) {
 for(const constraint of ["No budget for this","Too little time","I don't have the tools or help I need"]) test(focus+" with "+constraint,()=>{
  for(const worries of [[focus,constraint],[constraint,focus]]) {
   const x=action(worries);
   assert.ok(x); assert.equal(x.href,expected);
   assert.match(x.why,constraint==="No budget for this"?/without spending/:constraint==="Too little time"?/one small step/:/tools and help you already have/);
   assert.equal(new URL(x.href,"https://example.invalid").search,"");
  }
 });
}
test("combined constraints never change the clear primary tool",()=>{
 const x=action(["I don't have the tools or help I need","No budget for this","I need customers","Too little time"]);
 assert.ok(x);assert.equal(x.href,"/customers");
 assert.match(x.why,/without spending/);assert.match(x.why,/one small step/);assert.match(x.why,/tools and help you already have/);
});
test("standalone lack of tools routes to Work and plans no purchase",()=>{
 const x=action(["I don't have the tools or help I need"]);
 assert.ok(x);assert.equal(x.href,"/work");assert.match(x.task,/already available/);assert.match(x.why,/tools and help you already have/);
});
test("explicit competing goals still abstain even with constraints",()=>{
 assert.equal(action(["No budget for this","I need customers","A competitor is ahead of me"]),null);
 assert.equal(action(["Production costs are too high","Don't know if people want this"]),null);
});
test("production costs alone still lead to concrete Work",()=>{
 const x=action(["Production costs are too high","No budget for this","I don't have the tools or help I need"]);
 assert.ok(x);assert.equal(x.href,"/work");assert.match(x.task,/costs for one unit/);
});
