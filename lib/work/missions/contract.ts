import { z } from "zod";

export const MISSION_CAPABILITIES = {
 first_customers:{group:"reach",implemented:true,toolIds:["existing:prospects","existing:outreach","existing:validation_kit"],prerequisite:"Owned test project; approved audience and source",action:"prepare_only",output:"review_packet",evidence:"Saved project-owned source, not verified contact or traction",cost:"zero",approval:"explicit_test_scope"},
 validate_problem:{group:"validate",implemented:false,toolIds:["survey","existing:validation_kit","existing:pricing_test"],prerequisite:"Reviewed hypothesis",action:"prepare_only",output:"experiment_draft",evidence:"Founder-recorded responses only",cost:"unconfigured",approval:"not_implemented"},
 prepare_launch:{group:"publish",implemented:false,toolIds:["one_pager","announcement","existing:launch_plan"],prerequisite:"Reviewed offer",action:"prepare_only",output:"launch_draft",evidence:"Verified product facts",cost:"unconfigured",approval:"not_implemented"},
 prepare_raise:{group:"raise",implemented:false,toolIds:["pitch_outline","investor_intro","application"],prerequisite:"Verified eligibility and traction",action:"prepare_only",output:"pitch_draft",evidence:"Explicit founder evidence",cost:"unconfigured",approval:"not_implemented"},
 plan_build:{group:"build",implemented:false,toolIds:["prd","existing:build_plan","existing:action_plan"],prerequisite:"Reviewed project objective",action:"prepare_only",output:"plan_draft",evidence:"Explicit constraints and feedback",cost:"unconfigured",approval:"not_implemented"}
} as const;
export type MissionCapabilityId=keyof typeof MISSION_CAPABILITIES;
export const UUID=z.string().uuid();
export const MissionRequest=z.object({
 goal:z.literal("first_customers"),channel:z.enum(["email","linkedin","whatsapp","x"]),
 audience:z.string().trim().max(160).optional(),testOnly:z.literal(true),maxSpendMicros:z.literal(0),consent:z.literal(true)
}).strict();
export type MissionRequest=z.infer<typeof MissionRequest>;
const revision=z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const MissionAction=z.discriminatedUnion("action",[
 z.object({action:z.literal("start"),projectId:UUID,operationId:UUID,request:MissionRequest}).strict(),
 z.object({action:z.literal("cancel"),projectId:UUID,missionId:UUID,operationId:UUID,revision}).strict(),
 z.object({action:z.literal("review"),projectId:UUID,missionId:UUID,operationId:UUID,revision}).strict()
]);
export const MissionState=z.enum(["queued","running","needs_input","ready_for_review","canceled","reviewed","expired"]);
export const Snapshot=z.object({name:z.string().nullable(),description:z.string().nullable(),problem:z.string().nullable(),targetUsers:z.string().nullable(),stage:z.string().nullable()}).strict();
export type Snapshot=z.infer<typeof Snapshot>;
export const Claim=z.object({id:UUID,user_id:UUID,project_id:UUID,revision,attempts:z.number().int().min(1).max(3),
 lease_token:UUID,lease_until:z.string().datetime({offset:true}),expires_at:z.string().datetime({offset:true}),
 test_only:z.literal(true),max_spend_micros:z.literal(0),state:z.literal("running"),request:MissionRequest,project_snapshot:Snapshot});
export type Claim=z.infer<typeof Claim>;
const candidate=z.object({id:UUID,source:z.enum(["tracker","saved_lead"]),name:z.string().min(1).max(120),
 sourceUrl:z.string().max(500),evidence:z.string().max(400),draft:z.string().min(1).max(600)});
export const Packet=z.object({
 state:z.enum(["needs_input","ready_for_review"]),goal:z.literal("first_customers"),testOnly:z.literal(true),
 maxSpendMicros:z.literal(0),channel:MissionRequest.shape.channel,audience:z.string().max(160),
 sourceState:z.enum(["loaded","bounded_sample","missing_context"]),candidates:z.array(candidate).max(5),
 steps:z.array(z.string().max(300)).max(6),questions:z.array(z.string().max(300)).max(4),
 note:z.string().max(500)
}).strict();
export type Packet=z.infer<typeof Packet>;
export const MissionView=z.object({id:UUID,project_id:UUID,state:MissionState,revision,request:MissionRequest,
 attempts:z.number().int().min(0).max(3),artifact:Packet.nullable(),reason:z.enum(["scope_changed","interrupted","expired"]).nullable(),
 created_at:z.string(),updated_at:z.string(),expires_at:z.string()});
export function missionView(row:unknown){const p=MissionView.safeParse(row);return p.success?p.data:null;}
export const VIEW_COLUMNS="id,project_id,state,revision,request,attempts,artifact,reason,created_at,updated_at,expires_at";
