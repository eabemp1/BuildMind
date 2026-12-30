import { z } from "zod";
export const OBSERVATIONS = ["problem_observed", "workaround_observed", "problem_not_reported", "inconclusive"] as const;
export type SurveyObservation = typeof OBSERVATIONS[number];
export const OBSERVATION_LABEL: Record<SurveyObservation,string> = {
  problem_observed: "Participant described experiencing the problem",
  workaround_observed: "Participant described an existing workaround",
  problem_not_reported: "Participant did not describe experiencing the problem",
  inconclusive: "Conversation was inconclusive",
};
const id=z.string().uuid();
export const SurveyScope=z.object({projectId:id,workId:id}).strict();
export const SurveySave=SurveyScope.extend({
  experimentId:id, revision:z.string().regex(/^[a-f0-9]{64}$/), operationId:id, correctsOperation:id.nullable(),
  observation:z.enum([...OBSERVATIONS,"withdrawn"]), confirmed:z.literal(true), permissionConfirmed:z.literal(true),
}).strict().refine(v=>v.observation!=="withdrawn" || v.correctsOperation!==null);
export type SurveySave=z.infer<typeof SurveySave>;
export const SurveyReceipt=z.object({
  operationId:id, experimentId:id, observation:z.enum([...OBSERVATIONS,"withdrawn"]),
  active:z.boolean(), revision:z.string().regex(/^[a-f0-9]{64}$/),
});
export type SurveyReceipt=z.infer<typeof SurveyReceipt>;
/** Stable full draft identity across JSONB key ordering and browser JSON. */
export function canonicalSurveyPayload(value:unknown):string {
  return JSON.stringify(value,(_key,v)=>v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
}
