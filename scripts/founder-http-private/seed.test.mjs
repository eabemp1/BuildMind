import test from 'node:test';import assert from 'node:assert/strict';
import {actors} from './journey.mjs';
import {seedPayloads,runSeed,redactSeedFailure} from './seed.mjs';
const date='2026-12-31',now=date+'T00:00:00.000Z';
// Read-only staging catalog checked after run: each named seed field exists,
// omitted required columns default, service can insert/select all 5, and
// project owner policy enforces auth.uid()=user_id. No actual users or rows.
const columns={
 projects:'id user_id name title description problem target_users startup_stage current_mrr momentum_score',
 founder_context:'user_id current_stage momentum_score trial_ends_at streak xp tasks_completed_total',
 user_behavior_state:'user_id key value',
 reflexion_learning_log:'id user_id project_id session_id action_shown stage recommendation_shown_at evidence_match_score',
 customer_experiments:'id user_id project_id stage goal audience hypothesis plan status'
};
test('actual seed payloads match scoped catalog columns and use only exact approved owner/project IDs',()=>{
 for(const who of ['A','B'])for(const [table,p] of seedPayloads(who,date,now)){
  for(const row of Array.isArray(p)?p:[p]){
   assert.deepEqual(Object.keys(row).sort(),columns[table].split(' ').sort());
   assert.equal(row.user_id,actors[who].user);if(row.project_id)assert.equal(row.project_id,actors[who].project);
  }
  if(table==='projects')assert.equal(p.current_mrr,0);
  if(table==='founder_context')assert.equal(p.trial_ends_at,null);
  if(table==='customer_experiments'){assert.equal(p.stage,'validation');assert.equal(p.status,'running');}
 }
});
function fixture(failLabel=null,failResult=null){
 let step='',checkpoints=[],calls=[];
 const done=v=>{calls.push(step);if(step===failLabel){if(failResult instanceof Error)throw failResult;return failResult;}return v;};
 const db={from:t=>({insert:p=>done({error:null,status:201}),select:()=>({eq:()=>({maybeSingle:()=>done({error:null,data:{trial_ends_at:null}})})})})};
 const clients=Object.fromEntries(Object.entries(actors).map(([who,a])=>[who,{from:t=>({select:()=>({in:()=>done({error:null,data:[{id:a.project}]})}),insert:()=>done({error:{code:'42501'},status:403})})}]));
 const count=()=>done(0);
 return {args:{db,clients,date,now,count,checkpoint:label=>{step=label;checkpoints.push(label)}},checkpoints,calls};
}
test('all 18 seed operations are checkpointed, correct scopes succeed, and every operation can be localized',async()=>{
 const f=fixture();await runSeed(f.args);assert.equal(f.checkpoints.at(-1),'SEED_COMPLETE');assert.equal(f.calls.length,18);
 for(const label of f.calls){const x=fixture(label,new Error('fake unexpected token raw content'));await assert.rejects(runSeed(x.args),e=>redactSeedFailure(e)===label+'_THROWN');assert.equal(x.checkpoints.at(-1),label);}
});
test('remote seed diagnostic reports only reviewed labels/status/code and suppresses raw details',async()=>{
 const lbl='INSERT_A_projects',x=fixture(lbl,{error:{code:'23503',message:'do not expose',details:'private'},status:409});
 await assert.rejects(runSeed(x.args),e=>redactSeedFailure(e)===lbl+'_REMOTE_status_409_code_23503');
 assert.equal(redactSeedFailure(Error('INSERT_A_projects_REMOTE_status_409_code_secret')),'SEED_UNKNOWN');
 assert.equal(redactSeedFailure(Error('unexpected raw content')),'SEED_UNKNOWN');
 const bad=fixture('WORK_DENIAL',{error:null,status:201});
 await assert.rejects(runSeed(bad.args),e=>redactSeedFailure(e)==='WORK_DENIAL_ASSERT');
 const wrong=fixture('RLS_B',{error:null,data:[{id:actors.A.project}]});
 await assert.rejects(runSeed(wrong.args),e=>redactSeedFailure(e)==='RLS_B_ASSERT');
});
