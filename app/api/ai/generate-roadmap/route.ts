import { NextResponse } from "next/server";
import { enforceAndTrackAIUsage, groqJSON } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { dbUtcTimestamp } from "@/lib/dbUtcTimestamp";
import { normalizeStage, STAGE_ORDER, type StartupStage } from "@/lib/stages";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FALLBACK: Record<StartupStage, string[]> = {
  Idea: ["Write your value proposition in one sentence", "Ask one potential user about the last time the problem happened", "List three existing alternatives and what they miss"],
  Validation: ["Invite one potential user to a concrete trial", "Record an actual workaround or past behavior", "Ask what a useful outcome would be worth"],
  MVP: ["Scope the next working prototype to one essential outcome", "Invite one user to complete the core flow", "Record where that user gets stuck"],
  Launch: ["Write one clear launch message for your audience", "Invite one suitable person to try the working product", "Record whether they reach the intended outcome"],
  Growth: ["Choose one channel and one measurable acquisition test", "Compare replies, trials and completed first actions separately", "Ask one inactive user why they stopped"],
  Revenue: ["Ask one existing user about the value they would pay for", "Write one concrete subscription offer", "Record actual purchases separately from interest"],
};
const ESTIMATES: Record<StartupStage, [number, number]> = {
  Idea: [2,5], Validation: [3,10], MVP: [4,21], Launch: [3,10], Growth: [4,30], Revenue: [4,30],
};
type Milestone = {id:string; stage:string|null; title:string|null; status:string|null; is_completed:boolean|null};
type Row = {milestone:StartupStage; tasks:string[]; difficulty:number; estimated_days:number; estimate_is_provisional:boolean};
type Generated = {milestone?: unknown; tasks?: unknown; difficulty?: unknown; estimated_days?: unknown};
const reply = (status:number,error:string) => NextResponse.json({success:false,error},{status,headers:{"Cache-Control":"no-store"}});
const short = (v:unknown,n:number) => typeof v==="string" ? v.trim().slice(0,n) : "";
const existingStage = (m:Milestone) => STAGE_ORDER.find(s=>s.toLowerCase()===(short(m.stage,100)||short(m.title,100)).toLowerCase());
const closed = (m:Milestone) => m.is_completed===true || !["pending","in_progress"].includes(m.status??"");
function safeTasks(input:unknown):string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out:string[]=[];
  for(const value of input.slice(0,20)) {
    const task=short(value,400);
    if(!task||seen.has(task.toLowerCase()))continue;
    seen.add(task.toLowerCase());out.push(task);
    if(out.length===5)break;
  }
  return out;
}
function buildRows(needed:ReadonlySet<StartupStage>, generated:unknown):Row[] {
  const byStage=new Map<StartupStage,Generated>();
  if(Array.isArray(generated)) for(const item of generated.slice(0,12)){
    if(!item || typeof item!=="object")continue;
    const row=item as Generated;
    const stage=STAGE_ORDER.find(s=>s===row.milestone);
    if(stage&&needed.has(stage)&&!byStage.has(stage))byStage.set(stage,row);
  }
  return STAGE_ORDER.map(stage=>{
    const row=byStage.get(stage), tasks=needed.has(stage)?safeTasks(row?.tasks):[];
    const real=tasks.length>0;
    const hasEstimate=real&&typeof row?.difficulty==="number"&&Number.isFinite(row.difficulty)
      &&typeof row?.estimated_days==="number"&&Number.isFinite(row.estimated_days);
    const difficulty=hasEstimate?Math.min(5,Math.max(1,Math.round(row!.difficulty as number))):ESTIMATES[stage][0];
    const days=hasEstimate?Math.min(365,Math.max(1,Math.round(row!.estimated_days as number))):ESTIMATES[stage][1];
    return {milestone:stage,tasks:needed.has(stage)?(real?tasks:FALLBACK[stage]):[],difficulty,estimated_days:days,estimate_is_provisional:!hasEstimate};
  });
}

export async function POST(request: Request) {
  try {
    const routeUser=await getRouteUser();
    if(!routeUser)return reply(401,"Unauthorized");
    const body=await request.json().catch(()=>null);
    const projectId=typeof body?.projectId==="string"?body.projectId.trim().toLowerCase():"";
    if(!UUID.test(projectId))return reply(400,"A valid project ID is required.");
    const admin=createAdminClient();
    // Resolve ownership and canonical context BEFORE charging quota, using a
    // model or touching milestones. A client-supplied user or context is never authority.
    const {data:project,error:projectError}=await admin.from("projects")
      .select("id,user_id,title,name,description,target_users,problem,startup_stage,updated_at")
      .eq("id",projectId).eq("user_id",routeUser.userId).maybeSingle();
    if(projectError)return reply(503,"Could not verify project ownership. Try again.");
    if(!project || project.id!==projectId || project.user_id!==routeUser.userId)return reply(404,"Project not found.");
    const projectRevision=dbUtcTimestamp(project.updated_at);
    if(project.updated_at!=null&&!projectRevision)return reply(503,"Could not verify the project revision. Try again.");
    const projectContext={title:project.title??null,name:project.name??null,description:project.description??null,target_users:project.target_users??null,problem:project.problem??null};
    const stage=normalizeStage(project.startup_stage);
    const idx=STAGE_ORDER.indexOf(stage);
    const detailed=STAGE_ORDER.slice(idx,idx+2);
    const {data:milestones,count,error:milestoneError}=await admin.from("milestones")
      .select("id,stage,title,status,is_completed",{count:"exact"})
      .eq("project_id",projectId).eq("user_id",routeUser.userId).limit(100);
    if(milestoneError||!milestones||count===null||count!==milestones.length)return reply(503,"Could not verify the existing roadmap.");
    const needed=new Set<StartupStage>();
    for(const s of detailed){
      const matches=(milestones as Milestone[]).filter(m=>existingStage(m)===s);
      if(matches.length>1)return reply(409,"The roadmap has conflicting stages; your existing tasks were kept.");
      if(!matches.length){needed.add(s);continue;}
      const m=matches[0];
      if(closed(m))continue;
      const q=await admin.from("tasks").select("id",{count:"exact",head:true})
        .eq("milestone_id",m.id).eq("user_id",routeUser.userId);
      if(q.error||typeof q.count!=="number")return reply(503,"Could not verify the existing tasks.");
      if(q.count===0)needed.add(s);
    }
    let generated:unknown;
    if(needed.size){
      try{
        await enforceAndTrackAIUsage(routeUser.userId,routeUser.plan);
        const result=await groqJSON<{roadmap?:unknown}>(
          `You are BuildMind's execution strategist for solo founders with limited time and budget.
Return JSON with roadmap array for these stages only: ${[...needed].join(", ")}.
Each item: milestone, tasks (3–5 concrete strings), difficulty (1–5), estimated_days (1–365).
Tasks must be achievable by one person, specific to this project, evidence-seeking, achievable in hours, and must not require hiring or mass outreach. Do not invent customer evidence or completed work.`,
          `Project: ${short(project.title||project.name,160)}\nIdea: ${short(project.description,2400)}\nTarget users: ${short(project.target_users,800)}\nProblem: ${short(project.problem,1600)}\nCurrent stage: ${stage}`
        );
        generated=result?.roadmap;
      }catch{/* Quota/provider unavailable: deterministic stage-scoped starter tasks. */}
    }
    const roadmap=buildRows(needed,generated);
    // One service-only transaction. It rechecks ownership, current project
    // version and existing stage/task rows under a lock. There is no destructive fallback.
    const {data,error}=await admin.rpc("fill_project_roadmap",{
      p_owner:routeUser.userId,p_project:projectId,p_expected_updated_at:projectRevision,
      p_expected_stage:stage,p_expected_context:projectContext,p_rows:roadmap,
    });
    if(error||!data||typeof data!=="object")return reply(503,"Could not save the roadmap. Your existing tasks were kept.");
    if(data.status==="not_found")return reply(404,"Project not found.");
    if(data.status==="stale"||data.status==="conflict")return reply(409,"The project changed. Refresh and try again; existing work was kept.");
    if(data.status!=="filled"&&data.status!=="unchanged")return reply(503,"Could not verify the roadmap save.");
    if(!Number.isSafeInteger(data.milestones_added)||!Number.isSafeInteger(data.tasks_added)||data.milestones_added<0||data.tasks_added<0)return reply(503,"Could not verify the roadmap save.");
    return NextResponse.json({success:true,data:{roadmap,status:data.status,milestones_added:data.milestones_added,tasks_added:data.tasks_added}},{headers:{"Cache-Control":"no-store"}});
  }catch{
    return reply(503,"Roadmap generation is temporarily unavailable.");
  }
}
