import { describe,it,expect } from "vitest";
import { canonicalSurveyPayload,SurveySave } from "@/lib/work/surveyEvidence";
describe("survey artifact identity",()=>{
  it("canonicalizes JSONB key order but preserves exact draft content and question order",()=>{
    expect(canonicalSurveyPayload({a:"x",b:[1,2]})).toBe(canonicalSurveyPayload({b:[1,2],a:"x"}));
    expect(canonicalSurveyPayload({b:[1,2]})).not.toBe(canonicalSurveyPayload({b:[2,1]}));
    expect(canonicalSurveyPayload({title:"A",sections:[]})).not.toBe(canonicalSurveyPayload({title:"B",sections:[]}));
  });
  it("allows no free-text participant data or fabricated paid evidence",()=>{
    const id="aaaaaaaa-1111-4111-8111-111111111111";
    const v={projectId:id,workId:id,experimentId:id,operationId:id,correctsOperation:null,revision:"a".repeat(64),observation:"inconclusive",confirmed:true,permissionConfirmed:true};
    expect(SurveySave.safeParse(v).success).toBe(true);
    expect(SurveySave.safeParse({...v,observation:"paid"}).success).toBe(false);
    expect(SurveySave.safeParse({...v,observation:"withdrawn"}).success).toBe(false);
    expect(SurveySave.safeParse({...v,answers:["private"]}).success).toBe(false);
  });
});
