import {describe,it,expect} from "vitest";
import {InterviewBrief,InterviewSave,interviewStarterPayload,interviewStarterIdentity,interviewStarterHref} from "@/lib/work/interviewStarter";
import {surveyGuide} from "@/lib/work/surveyWorkspace";
const P="aaaaaaaa-1111-4111-8111-111111111111";
describe("trusted deterministic interview starter",()=>{
 it("normalizes reviewed brief; no raw response field or unbounded input",()=>{
  expect(InterviewBrief.parse({audience:"  Solo   founders ",learn:"Last  workflow"})).toEqual({audience:"Solo founders",learn:"Last workflow"});
  expect(InterviewSave.safeParse({projectId:P,audience:"Founders",learn:"Workflow",answers:["private"]}).success).toBe(false);
  expect(InterviewBrief.safeParse({audience:"",learn:"Workflow"}).success).toBe(false);
 });
 it("renders six past-behaviour prompts, instructions and honest stop signals; no fabricated results",()=>{
  const brief={audience:"Founders",learn:"Workflow delays"};const data=interviewStarterPayload(brief);
  expect(data).toEqual(interviewStarterPayload(brief));expect(surveyGuide(data.sections)?.prompts).toHaveLength(6);
  expect(data.variants).toEqual([]);expect(data.sections.find(x=>x.heading==="What the answers mean")?.bullets?.join(" ")).toContain("not proof of demand");
  expect(surveyGuide(data.sections)?.prompts[0].text).toContain("last time");
 });
 it("canonical identity separates owner, project and actual brief; Today route carries only selected project",()=>{
  const b={audience:"Founders",learn:"Workflow"};expect(interviewStarterIdentity("u",P,b)).not.toBe(interviewStarterIdentity("v",P,b));
  expect(interviewStarterIdentity("u",P,b)).not.toBe(interviewStarterIdentity("u","other",b));
  expect(interviewStarterIdentity("u",P,b)).not.toBe(interviewStarterIdentity("u",P,{...b,learn:"Other"}));
  expect(interviewStarterHref(P)).toBe("/work?start=interview&project="+P);
 });
});
