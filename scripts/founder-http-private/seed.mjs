// Test-only exact synthetic fixture seed: narrowly scoped static checkpoints;
// never log raw response bodies, provider values, user IDs, or stack/message.
import {actors,action,cache,id} from './journey.mjs';
const seedTables=['projects','founder_context','user_behavior_state','reflexion_learning_log','customer_experiments'];
const steps=new Set([...['A','B'].flatMap(who=>[
 ...seedTables.map(t=>'INSERT_'+who+'_'+t),'FREE_'+who,'RLS_'+who
]),'NO_SUBSCRIPTIONS','NO_INTEGRATIONS','WORK_DENIAL','WORK_ZERO','SEED_COMPLETE']);
const statuses=new Set([0,200,201,204,400,401,403,404,405,406,408,409,422,429,500,502,503,504]);
const codes=new Set(['PGRST205','PGRST204','PGRST301','PGRST302','PGRST003','42P01','42703','42501','23502','23503','23505','23514','22P02','22001','22003','P0001','57014','user_not_found','invalid_jwt','bad_jwt','unexpected_failure','not_admin']);
const classification=r=>{const status=r?.error?.status??r?.status,code=r?.error?.code;return 'status_'+(statuses.has(status)?status:'other')+'_code_'+(codes.has(code)?code:'other');};
export function redactSeedFailure(e){
 const label=typeof e?.message==='string'?e.message:'';
 for(const step of steps){
  if(label===step+'_ASSERT'||label===step+'_THROWN')return label;
  for(const status of [...statuses,'other'])for(const code of [...codes,'other'])if(label===step+'_REMOTE_status_'+status+'_code_'+code)return label;
 }
 return 'SEED_UNKNOWN';
}
export function seedPayloads(who,date,now){
 const a=actors[who];if(!a)throw Error('unreviewed_fixture');
 return [
 ['projects',{id:a.project,user_id:a.user,name:`Café workflow ${who}`,title:`Café workflow ${who}`,description:'Understand the current booking process',problem:'Scheduling bookings manually',target_users:'Café operators',startup_stage:'Validation',current_mrr:0,momentum_score:40}],
 ['founder_context',{user_id:a.user,current_stage:'Validation',momentum_score:40,trial_ends_at:null,streak:0,xp:0,tasks_completed_total:0}],
 ['user_behavior_state',[{user_id:a.user,key:'active_project_id',value:a.project},{user_id:a.user,key:'today_action_cache',value:{...cache(who,date),generatedAt:now}},{user_id:a.user,key:'test_mode',value:{on:false}}]],
 ['reflexion_learning_log',{id:a.recommendation,user_id:a.user,project_id:a.project,session_id:'today_action:'+a.recommendation,action_shown:action(who),stage:'Validation',recommendation_shown_at:now,evidence_match_score:null}],
 ['customer_experiments',{id:a.experiment,user_id:a.user,project_id:a.project,stage:'validation',goal:'Understand current booking workflow',audience:'Café operators',hypothesis:'Manual booking has avoidable steps',plan:'Ask about last booking',status:'running'}]
 ];
}
export async function runSeed({db,clients,date,now,count,checkpoint=()=>{}}){
 const owners=Object.values(actors).map(a=>a.user);
 async function at(label,operation,validate){
  if(!steps.has(label))throw Error('unreviewed_step');
  checkpoint(label);let r;
  try{r=await operation();}catch{throw Error(label+'_THROWN');}
  if(!validate(r))throw Error(label+(r?.error?'_REMOTE_'+classification(r):'_ASSERT'));
  return r;
 }
 for(const [who,a] of Object.entries(actors))for(const [t,payload] of seedPayloads(who,date,now))
  await at('INSERT_'+who+'_'+t,()=>db.from(t).insert(payload),r=>r&&!r.error);
 for(const [who,a] of Object.entries(actors))
  await at('FREE_'+who,()=>db.from('founder_context').select('trial_ends_at').eq('user_id',a.user).maybeSingle(),r=>r&&!r.error&&r.data?.trial_ends_at===null);
 await at('NO_SUBSCRIPTIONS',()=>count('subscriptions',owners),n=>n===0);
 await at('NO_INTEGRATIONS',()=>count('integrations',owners),n=>n===0);
 for(const [who,a] of Object.entries(actors))
  await at('RLS_'+who,()=>clients[who].from('projects').select('id').in('id',Object.values(actors).map(x=>x.project)),r=>r&&!r.error&&r.data?.length===1&&r.data[0].id===a.project);
 await at('WORK_DENIAL',()=>clients.A.from('work_items').insert({id:id(90),user_id:actors.A.user,project_id:actors.A.project,kind:'survey',title:'Denied fixture direct write',payload:{}}),r=>r?.error?.code==='42501');
 await at('WORK_ZERO',()=>count('work_items',owners),n=>n===0);
 checkpoint('SEED_COMPLETE');
}
