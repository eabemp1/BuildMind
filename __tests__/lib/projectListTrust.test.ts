import {describe,it,expect} from "vitest";
import {deriveProjectHealth,projectListTrust} from "@/lib/projects/listTrust";
import {buildPortfolioVisual} from "@/lib/visuals/portfolioVisual";
const base={hasData:true,isLoading:false,isFetching:false,isError:false,projectCount:0,planVerified:true,maxProjects:1};
describe("Projects truthful list and quota",()=>{
 it("only verified empty admits first-project action",()=>{
  expect(projectListTrust(base)).toMatchObject({status:"ready",confirmedEmpty:true,canCreate:true});
  for(const patch of [{hasData:false},{isLoading:true},{isError:true},{isFetching:true},{planVerified:false}]){
   expect(projectListTrust({...base,...patch}).canCreate).toBe(false);
  }
 });
 it("confirms empty independently from unknown plan, never calls unknown an exceedance",()=>{
   expect(projectListTrust({...base,planVerified:false})).toMatchObject({confirmedEmpty:true,limitKnown:false,atLimit:false,canCreate:false});
   expect(projectListTrust({...base,projectCount:2,planVerified:false})).toMatchObject({status:"ready",limitKnown:false,atLimit:false});
 });
 it("normal known quotas including existing over-limit and unlimited plans",()=>{
  expect(projectListTrust({...base,projectCount:2})).toMatchObject({atLimit:true,canCreate:false});
  expect(projectListTrust({...base,projectCount:2,maxProjects:-1})).toMatchObject({atLimit:false,canCreate:true});
 });
 it("distinguishes failed initial load and stale last verified list",()=>{
  expect(projectListTrust({...base,hasData:false,isError:true})).toMatchObject({status:"unavailable",confirmedEmpty:false,canCreate:false});
  expect(projectListTrust({...base,projectCount:2,isError:true})).toMatchObject({status:"stale",fresh:false,canCreate:false});
  expect(projectListTrust({...base,projectCount:2,isFetching:true})).toMatchObject({status:"stale",canCreate:false});
 });
});
describe("missing standing cannot be healthy",()=>{
 it("does not infer health from zero tasks or unknown standing",()=>{
   expect(deriveProjectHealth({tasksTotal:0,tasksCompleted:0},undefined)).toBe("unknown");
   expect(deriveProjectHealth({tasksTotal:10,tasksCompleted:2},undefined)).toBe("unknown");
   expect(deriveProjectHealth({tasksTotal:1,tasksCompleted:1},undefined)).toBe("completed");
 });
 it("preserves real standing and uses neutral portfolio not a healthy verdict",()=>{
   for(const v of ["healthy","at-risk","stalled"] as const)expect(deriveProjectHealth({tasksTotal:2,tasksCompleted:0},v)).toBe(v);
   const chart=buildPortfolioVisual([{name:"New project",stage:"Idea",tasksTotal:0,tasksCompleted:0,health:"unknown"}]);
   expect(JSON.stringify(chart)).toContain("1 not assessed");
 });
});
