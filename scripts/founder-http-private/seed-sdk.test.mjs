// Pinned actual Supabase SDK serialization and PostgREST status/error mapping,
// mocked network only: no staging/production requests or credentials.
import test from 'node:test';import assert from 'node:assert/strict';import {createClient} from '@supabase/supabase-js';
import {actors} from './journey.mjs';import {runSeed,seedPayloads,redactSeedFailure} from './seed.mjs';
const date='2026-12-31',now=date+'T00:00:00.000Z';
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
function fixture(directStatus){
 const expected=['A','B'].flatMap(w=>seedPayloads(w,date,now));let inserts=0;
 const make=f=>createClient('https://localhost:38443','fixture-never-a-real-key',{global:{fetch:f},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const db=make(async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,'https://localhost:38443');
  const t=u.pathname.split('/').at(-1);
  if(init.method==='POST'){const [table,payload]=expected[inserts++];assert.equal(t,table);assert.deepEqual(JSON.parse(init.body),payload);return new Response(null,{status:201});}
  assert.equal(t,'founder_context');assert.ok(u.searchParams.get('user_id').startsWith('eq.'));return json([{trial_ends_at:null}]);
 });
 const clients=Object.fromEntries(Object.entries(actors).map(([who,a])=>[who,make(async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,'https://localhost:38443');
  if(init.method==='POST'){assert.equal(who,'A');assert.equal(u.pathname,'/rest/v1/work_items');
   return directStatus===403?json({code:'42501',message:'permission denied for table work_items'},403):new Response(null,{status:201});
  }
  assert.equal(u.pathname,'/rest/v1/projects');assert.ok(u.searchParams.get('id').includes(actors.A.project)&&u.searchParams.get('id').includes(actors.B.project));return json([{id:a.project}]);
 })]));
 return {args:{db,clients,date,now,count:async()=>0},inserts:()=>inserts};
}
test('actual locked SDK serializes exact seed payloads and preserves PostgREST 42501 denial',async()=>{const x=fixture(403);await runSeed(x.args);assert.equal(x.inserts(),10);});
test('actual locked SDK empty successful Work direct insert is rejected, never weakened to an empty result',async()=>{const x=fixture(201);await assert.rejects(runSeed(x.args),e=>redactSeedFailure(e)==='WORK_DENIAL_ASSERT');});
