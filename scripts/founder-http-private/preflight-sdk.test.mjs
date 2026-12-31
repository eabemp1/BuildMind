import test from 'node:test';import assert from 'node:assert/strict';import {createClient} from '@supabase/supabase-js';import {actors} from './journey.mjs';import {exactOwnerCount,redactPreflightFailure} from './preflight.mjs';
const owners=[actors.A.user,actors.B.user];
const client=(f)=>createClient('https://localhost:38443','fixture-never-a-real-key',{global:{fetch:f},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
test('locked SDK original missing legacy relation HEAD has no usable absent-table code or exact count',async()=>{
 const db=client(async(input,init)=>{assert.equal(new URL(input).origin,'https://localhost:38443');assert.equal(init.method,'HEAD');return new Response(null,{status:404,statusText:'Not Found'});});
 const r=await db.from('ai_usage_daily').select('user_id',{count:'exact',head:true}).in('user_id',owners);
 assert.ok(!['42P01','PGRST205'].includes(r.error?.code??''));assert.ok(!Number.isInteger(r.count));
 console.log('Reproduced original absent HEAD: no recognized code and no integer count; original preflight would fail');
});
test('locked SDK valid empty HEAD count and bounded GET both return integer zero',async()=>{
 let called=[];const db=client(async(input,init)=>{const u=new URL(input);assert.equal(u.origin,'https://localhost:38443');called.push({method:init.method,limit:u.searchParams.get('limit')});assert.ok(u.searchParams.get('user_id').includes(owners[0]));return new Response(init.method==='HEAD'?null:'[]',{status:200,headers:{'content-range':'*/0','content-type':'application/json'}});});
 const r=await db.from('ai_usage_by_day').select('user_id',{count:'exact',head:true}).in('user_id',owners);assert.equal(r.count,0);assert.equal(await exactOwnerCount(db,'ai_usage_by_day',owners),0);assert.deepEqual(called,[{method:'HEAD',limit:null},{method:'GET',limit:'1'}]);
});
test('locked SDK expected missing required table GET logs only allowed status/code',async()=>{
 const db=client(async(input,init)=>{assert.equal(new URL(input).origin,'https://localhost:38443');assert.equal(init.method,'GET');return new Response(JSON.stringify({code:'PGRST205',message:'private arbitrary text must not be displayed'}),{status:404,headers:{'content-type':'application/json'}});});
 await assert.rejects(exactOwnerCount(db,'ai_usage_by_day',owners),e=>redactPreflightFailure(e)==='COUNT_REMOTE_ai_usage_by_day_status_404_code_PGRST205');
});
