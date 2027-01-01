import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadFounderIntelligence } from "@/lib/founderIntelligence";
import { buildFounderMirror } from "@/lib/founderMirror";
import { buildStartupRelationshipGraph, traceRelationshipChain } from "@/lib/founderRelationships";
import { getFounderIntelligenceAccuracy } from "@/lib/learningLoop";
import { loadBehavioralContext } from "@/lib/behavioralLayers";
import { validateMirrorRows, compareMirrorEvidence } from "@/lib/mirrorEvidence";
import { mirrorGate } from "@/lib/mirrorGate";
import { projectSaysSimulated, TEST_MODE_KEY } from "@/lib/testMode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ ok: false }, { status: 401 });

  const admin = createAdminClient();
  const url = new URL(request.url);
  const expectedOwner = url.searchParams.get("expectedOwner");
  if (expectedOwner && expectedOwner !== user.id) return NextResponse.json({ok:false}, {status:409});
  const requested = url.searchParams.get("projectId");
  if (requested && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requested)) return NextResponse.json({ok:false}, {status:400});
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: {"Cache-Control":"private, no-store"} });
  try {
  let projectQuery = admin.from("projects").select("*").eq("user_id", user.id);
  if (requested) projectQuery = projectQuery.eq("id", requested);
  const projectRes = await projectQuery.order("updated_at",{ascending:false}).limit(1).maybeSingle();
  if (projectRes.error) throw new Error("project_lookup_failed");
  const project = projectRes.data;
  if (requested && !project) return reply({ok:false},404);
  if (project && (project.user_id !== user.id || typeof project.id !== "string" || (requested && project.id !== requested))) throw new Error("project_scope_failed");
  const projectId = project?.id ?? null;
  const scope = {ownerId:user.id,projectId,projectName:project?.name ?? null};
  const now = new Date();
  const cutoff = new Date(now.getTime()-30*86400000).toISOString();
  let notes = admin.from("reflections").select("id,user_id,project_id,note,today_action",{count:"exact"}).eq("user_id",user.id);
  let recent = admin.from("reflections").select("*",{count:"exact"}).eq("user_id",user.id);
  if (projectId) { notes=notes.eq("project_id",projectId); recent=recent.eq("project_id",projectId); }
  const [noteResult, recentResult, mode, milestonesRes, tasksRes, profileRes, accountProjects] = await Promise.all([
    notes.limit(1001),
    recent.gte("created_at",cutoff).lte("created_at",now.toISOString()).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(81),
    admin.from("user_behavior_state").select("value").eq("user_id",user.id).eq("key",TEST_MODE_KEY).maybeSingle(),
    projectId ? admin.from("milestones").select("*").eq("project_id",projectId).eq("user_id",user.id).order("created_at",{ascending:true}) : Promise.resolve({data:[],error:null}),
    admin.from("tasks").select("*").eq("user_id",user.id).order("updated_at",{ascending:false}).limit(80),
    admin.from("profiles").select("full_name, display_name").eq("id",user.id).maybeSingle(),
    admin.from("projects").select("name,description,problem").eq("user_id",user.id).order("created_at",{ascending:false}).limit(3),
  ]);
  if ([noteResult,recentResult,mode,milestonesRes,tasksRes,accountProjects].some(r=>r.error)) throw new Error("evidence_read_failed");
  const realNotes=validateMirrorRows(noteResult.data,noteResult.count,user.id,projectId,1000);
  const recentRows=validateMirrorRows(recentResult.data,recentResult.count,user.id,projectId,80);
  if (mode.data && typeof mode.data.value?.on !== "boolean") throw new Error("invalid_test_mode");
  const testMode=mode.data?.value?.on===true || Boolean(accountProjects.data?.some(p=>projectSaysSimulated(`${p.name??""} ${p.description??""} ${p.problem??""}`))) || projectSaysSimulated(`${project?.name??""} ${project?.description??""} ${project?.problem??""}`);
  const gate=mirrorGate(realNotes.map(r=>r.note),testMode);
  if (gate.gated) return reply({ok:true,scope,gate});
  // Only explicit outcomes count towards the compared execution sample.
  const reflections=recentRows.filter(r => ["completed","done","blocked","partial","learned","abandoned","overridden","skipped"].includes(r.outcome) && typeof (r.today_action ?? r.note) === "string" && (r.today_action ?? r.note).trim());
  const preloaded={project,milestones:milestonesRes.data??[],tasks:tasksRes.data??[],reflections,now,writeDecisionCache:false};
  const state = await loadFounderIntelligence(admin,user.id,projectId??undefined,preloaded);
  const accuracy = await getFounderIntelligenceAccuracy(admin, user.id);
  const mirror = buildFounderMirror(state, accuracy);

  const profile=profileRes.error ? null : profileRes.data;
  const founderName=profile?.display_name??profile?.full_name??null;
  const behavioral=await loadBehavioralContext(admin,user.id,state.execution_state.momentum.score??50,founderName,null,{rows:reflections,now}).catch(()=>null);
  const behavioralStats=behavioral ? [...(behavioral.execution?.strengths??[]),...(behavioral.execution?.avoidanceZones??[])].map(c=>({label:String(c.category),completed:Math.round(c.completionRate*c.totalTasks),total:c.totalTasks})) : null;
  const measuredStrength = behavioralStats?.find(c=>c.completed/c.total > .70);
  const measuredAvoidance = behavioralStats?.find(c=>c.completed/c.total < .35);
  const describe = (c: typeof measuredStrength) => c ? `${c.label}: ${c.completed} of ${c.total} recorded action reports marked completed.` : "Not enough comparable reported outcomes to make this claim.";
  const archetype = behavioral?.archetype ? {...behavioral.archetype, tagline:"A provisional interpretation, not a personality diagnosis.", strength:describe(measuredStrength),blindSpot:describe(measuredAvoidance)} : null;
  const comparison=compareMirrorEvidence(state.founder.pattern_stats??[],behavioralStats,reflections.length);
  if(comparison.differences.length) mirror.may_be_wrong_about=[...comparison.differences,...mirror.may_be_wrong_about];
  const graph = buildStartupRelationshipGraph(preloaded, state);

  return reply({
    ok: true,
    scope,
    data: {
      mirror,
      evidence_comparison: {...comparison,sampleSize:reflections.length,excludedUnknown:recentRows.length-reflections.length,projectName:scope.projectName},
      intelligence: state,
      relationship_chain: traceRelationshipChain(
        graph,
        state.startup.stalled_milestones[0] ?? state.startup.active_milestones[0] ?? null,
      ),
      relationship_graph_summary: {
        nodes: graph.nodes.length,
        edges: graph.edges.length,
      },
      // Full graph for the interactive node-graph view — built from the
      // exact same preloaded rows and the exact same
      // buildStartupRelationshipGraph() call the narrative chain above
      // used, so the summary/chain/full-graph views can never disagree.
      relationship_graph: graph,
      behavioral: behavioral
        ? {
            archetype,
            milestone: behavioral.milestone,
            first_insight: behavioral.firstInsight,
            signature_card: behavioral.signatureCard,
            pattern_report: behavioral.patternReport,
            checkins_total: behavioral.checkinsTotal,
            days_since_start: behavioral.daysSinceStart,
          }
        : null,
    },
  });
  } catch { return reply({ok:false,reason:"evidence_unavailable"},503); }
}
