// Synthetic example journeys, NOT real founders, payments, or engine-generated
// recommendations. The actual MCP handlers consume these recorded snapshots.
import { randomUUID } from "node:crypto";

export function founderFixture(A,B,PA,PB) {
  const examples = [
    { stage:"Idea", next:"Validation", situation:"no milestones", action:"Interview two clinic receptionists about missed appointments", why:"Check the problem with people who experience it", time:"30 minutes", tier:"not_ready", step:"milestones", evidence:[], scores:[], missing:/Evidence the problem is real/ },
    { stage:"Validation", next:"MVP", situation:"two measured scores and one missing", action:"Write the smallest test for the appointment hypothesis", why:"Turn validated findings into a testable scope", time:"25 minutes", tier:"checklist_only", step:"reflections", evidence:["artifact","experiment"], scores:[5,5,null], missing:/The specific solution, and why/ },
    { stage:"MVP", next:"Launch", situation:"previously completed task reopened", action:"Repair one core booking flow before a beta", why:null, time:null, tier:"not_ready", step:"milestones", evidence:["artifact"], scores:[4,4,4], missing:/Feedback from real, non-founder users/ },
    { stage:"Launch", next:"Growth", situation:"completed checklist with recorded evidence and scores", action:"Run one small onboarding experiment and record the outcome", why:"Test activation instead of assuming distribution works", time:"35 minutes", tier:"ready", step:"review", evidence:["metric","experiment"], scores:[4,4,5], missing:/Real user exposure/ },
    { stage:"Growth", next:"Revenue", situation:"only founder judgment, no payment evidence", action:"Ask three activated users whether they would pay for the core workflow", why:"Test a real monetization barrier", time:null, tier:"checklist_only", step:"evidence", evidence:["founder_judgment"], scores:[4,4,4], missing:/Evidence someone actually paid/ },
    { stage:"Revenue", next:null, situation:"terminal stage, no implied payment", action:"Check whether the last invoice was actually paid", why:"Stage labels do not prove business outcomes", time:"15 minutes", tier:"not_applicable", step:"terminal", evidence:[], scores:[4,4,4] },
  ].map(e=>({...e,id:e.stage==="Validation"?PA:randomUUID()}));
  const projects = examples.map(e=>({user_id:A,id:e.id,name:e.id===PA?"Founder A fixture project":`Fixture ${e.stage} venture`,title:null,startup_stage:e.stage,current_mrr:null,execution_score:0}));
  projects.push({user_id:B,id:PB,name:"Founder B fixture project",title:null,startup_stage:"Idea",current_mrr:987654,execution_score:0});
  const saved=new Map();
  const tables={milestones:[],tasks:[],reflections:[],project_stage_evidence:[]};
  const recent=new Date(Date.now()-86400000).toISOString();
  for(const e of examples) {
    // Dense Launch case exercises the bounded data path and linear milestone
    // scan at 120 milestones / 480 tasks; all figures are fixture-only.
    const milestones=e.stage==="Idea"?0:e.stage==="Launch"?120:1;
    for(let i=0;i<milestones;i++) {
      const id=randomUUID();
      tables.milestones.push({id,user_id:A,project_id:e.id,title:"PRIVATE_FIXTURE_MILESTONE",status:"completed",stage:e.stage});
      for(let j=0;j<(e.stage==="Launch"?4:1);j++) tables.tasks.push({id:randomUUID(),user_id:A,milestone_id:id,is_completed:e.stage!=="MVP",milestones:{user_id:A,project_id:e.id}});
    }
    for(const confidence of e.scores) tables.reflections.push({id:randomUUID(),user_id:A,project_id:e.id,confidence,outcome:"completed",created_at:recent,note:"PRIVATE_FIXTURE_REFLECTION"});
    for(const evidence_type of e.evidence) tables.project_stage_evidence.push({id:randomUUID(),user_id:A,project_id:e.id,from_stage:e.stage,to_stage:e.next,evidence_type,metric_value:"PRIVATE_FIXTURE_EVIDENCE"});
  }
  // Data that would cause false readiness if an owner/project filter were
  // dropped. Legacy unassigned remains counted in native UI by contract, but
  // never contributes to the external MCP project assessment.
  tables.reflections.push({id:randomUUID(),user_id:A,project_id:null,confidence:null,outcome:"completed",created_at:recent,note:"PRIVATE_FIXTURE_LEGACY"});
  tables.reflections.push({id:randomUUID(),user_id:B,project_id:PA,confidence:1,outcome:"blocked",created_at:recent});
  tables.project_stage_evidence.push({id:randomUUID(),user_id:B,project_id:PA,from_stage:"Validation",to_stage:"MVP",evidence_type:"founder_judgment"});
  const setSaved=(example)=> {
    const now=new Date();
    saved.set(A,{user_id:A,key:"today_action_cache",value:{projectId:example.id,stage:example.stage,date:now.toISOString().slice(0,10),generatedAt:now.toISOString(),data:{action:example.action,why:example.why,time:example.time,target_user:"PRIVATE_FIXTURE_TARGET",message:"PRIVATE_FIXTURE_DRAFT"},intelligence:{internal:"PRIVATE_FIXTURE_INTELLIGENCE"}}});
  };
  function rows(table,params) {
    let records=table==="projects"?projects:table==="user_behavior_state"?[...saved.values()]:tables[table];
    if(!records) return undefined;
    for(const [name,value] of params.entries()) {
      const attr=r=>name.split(".").reduce((obj,k)=>obj?.[k],r);
      if(value.startsWith("eq.")) records=records.filter(r=>String(attr(r))===value.slice(3));
      else if(value.startsWith("gte.")) records=records.filter(r=>String(attr(r))>=value.slice(4));
      else if(value.startsWith("in.(")&&value.endsWith(")")) {
        const allowed=value.slice(4,-1).split(","); records=records.filter(r=>allowed.includes(String(attr(r))));
      } else if(name==="or") {
        // Native readiness allows exactly the current project or legacy null.
        const match=/^\(project_id\.eq\.([a-f0-9-]+),project_id\.is\.null\)$/.exec(value);
        if(!match) throw Error("Unexpected fixture OR");
        records=records.filter(r=>r.project_id===match[1]||r.project_id===null);
      }
    }
    const count=records.length;
    const limit=Number(params.get("limit")??count);
    return {count,records:records.slice(0,limit)};
  }
  return {examples,projects,setSaved,rows};
}
