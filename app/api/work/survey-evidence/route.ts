import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkLiveWorkProject } from "@/lib/work/outcomeServer";
import { workOutcomePilotEnabledFor } from "@/lib/work/outcomePilot";
import { SurveyScope, SurveySave, SurveyReceipt, canonicalSurveyPayload } from "@/lib/work/surveyEvidence";
import { surveyGuide } from "@/lib/work/surveyWorkspace";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const fail=(status:number,code:string)=>NextResponse.json({ok:false,code},{status,headers});
type DB=ReturnType<typeof createAdminClient>;
type Scope={workId:string;projectId:string};
async function authorize(scope:Scope, run:(user:string,db:DB,snapshot:[string|null,string|null,string|null],payload:unknown,revision:string,guide:NonNullable<ReturnType<typeof surveyGuide>>)=>Promise<NextResponse>) {
  try {
    if(process.env.WORK_SURVEY_EVIDENCE!=="1") return fail(404,"disabled");
    const user=await getRouteUser();
    if(!user) return fail(401,"sign_in");
    if(!workOutcomePilotEnabledFor(user.userId)) return fail(404,"disabled");
    if(!hasAdminEnv()) return fail(503,"unavailable");
    const db=createAdminClient();
    const project=await checkLiveWorkProject(db,user.userId,scope.projectId);
    if(project.state!=="live") return fail(project.state==="not_found"?404:project.state==="inactive"?403:503,project.state);
    const r=await db.from("work_items").select("payload").eq("id",scope.workId).eq("user_id",user.userId).eq("kind","survey").eq("project_id",scope.projectId).maybeSingle();
    if(r.error) return fail(503,"unavailable");
    if(!r.data || !Array.isArray(r.data.payload?.sections) || typeof r.data.payload.title!=="string") return fail(404,"not_found");
    const guide=surveyGuide(r.data.payload.sections);
    if(!guide) return fail(404,"not_found");
    const revision=createHash("sha256").update(canonicalSurveyPayload(r.data.payload)).digest("hex");
    return await run(user.userId,db,project.snapshot,r.data.payload,revision,guide);
  } catch {return fail(503,"unavailable");}
}
async function readReceipt(db:DB,user:string,scope:Scope){
  const r=await db.from("survey_observation_receipts").select("operation_id,experiment_id,revision,observation,evidence_id")
    .eq("user_id",user).eq("project_id",scope.projectId).eq("work_id",scope.workId).order("sequence",{ascending:false}).limit(1);
  if(r.error || !Array.isArray(r.data)) throw Error("receipt unavailable");
  const row=r.data[0];
  if(!row) return null;
  const parsed=SurveyReceipt.safeParse({operationId:row.operation_id,experimentId:row.experiment_id,
    revision:row.revision,observation:row.observation,active:typeof row.evidence_id==="string" && row.observation!=="withdrawn"});
  if(!parsed.success) throw Error("receipt invalid");
  return parsed.data;
}
export async function GET(request:Request){
  const query=new URL(request.url).searchParams;
  if(new Set(query.keys()).size!==Array.from(query.keys()).length) return fail(400,"invalid");
  const input=SurveyScope.safeParse(Object.fromEntries(query));
  if(!input.success) return fail(400,"invalid");
  return authorize(input.data,async(user,db,_snap,_payload,revision,guide)=>{
    const [exp,receipt]=await Promise.all([
      db.from("customer_experiments").select("id,goal,project_id",{count:"exact"}).eq("user_id",user).eq("project_id",input.data.projectId).eq("status","running").order("updated_at",{ascending:false}).limit(20),
      readReceipt(db,user,input.data),
    ]);
    if(exp.error || !Array.isArray(exp.data) || exp.count!==exp.data.length || exp.data.some(x=>x.project_id!==input.data.projectId)) return fail(503,"unavailable");
    return NextResponse.json({ok:true,...input.data,revision,guide,receipt,experiments:exp.data.map(({id,goal})=>({id,goal}))},{headers});
  });
}
async function smallBody(request:Request){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type")??"") || !request.body) return null;
  const reader=request.body.getReader();let text="",size=0;
  try{
    const dec=new TextDecoder("utf-8",{fatal:true});
    while(true){const p=await reader.read();if(p.done)return JSON.parse(text+dec.decode());
      size+=p.value.byteLength;if(size>2048){await reader.cancel().catch(()=>{});return null;}text+=dec.decode(p.value,{stream:true});}
  }catch{return null;}finally{reader.releaseLock();}
}
export async function POST(request:Request){
  const input=SurveySave.safeParse(await smallBody(request));
  if(!input.success) return fail(400,"invalid");
  const v=input.data;
  return authorize(v,async(user,db,snapshot,payload,revision)=>{
    if(v.revision!==revision) return fail(409,"draft_changed");
    const r=await db.rpc("save_survey_observation",{p_user:user,p_project:v.projectId,p_work:v.workId,p_experiment:v.experimentId,
      p_revision:revision,p_payload:payload,p_operation:v.operationId,p_corrects:v.correctsOperation,
      p_observation:v.observation,p_confirmed:v.confirmed,p_permission:v.permissionConfirmed,p_snapshot:snapshot});
    if(r.error) return fail(503,"unavailable");
    if(r.data==="created" || r.data==="replayed"){
      const receipt=await readReceipt(db,user,v);
      if(!receipt) return fail(503,"unavailable");
      return NextResponse.json({ok:true,workId:v.workId,projectId:v.projectId,operationId:v.operationId,receipt},{headers,status:r.data==="created"?201:200});
    }
    if(r.data==="conflict")return fail(409,"conflict");
    if(r.data==="not_found")return fail(404,"not_found");
    if(r.data==="inactive")return fail(403,"inactive");
    return fail(503,"unavailable");
  });
}
