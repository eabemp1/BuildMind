import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const preload=fileURLToPath(new URL('./provider-egress.cjs',import.meta.url));
test('exact staging network guard denies provider, shared global quota, budget ledger, MCP data and rate limit before transport',()=>{
 // Stub underlying transport first, then load the real guard. No network in this child.
 const code=`const assert=require('node:assert/strict');let reached=[];global.fetch=(x,i)=>{reached.push(String(x));return {ok:true}};require(${JSON.stringify(preload)});const stage='https://aivqbmgecuwrhwqstnbz.supabase.co';for(const p of ['/rest/v1/rpc/bm_ai_global_bump','/rest/v1/ai_global_daily','/rest/v1/rpc/reserve_openai_monthly_budget','/rest/v1/openai_monthly_budget','/rest/v1/rpc/rate_limit_check_and_increment','/rest/v1/ip_rate_limits','/rest/v1/chatgpt_mcp_grants','/rest/v1/rpc/mcp_issuer_subject','/rest/v1/rpc/begin_chatgpt_mcp_link','/rest/v1/rpc/%62m_ai_global_bump']) assert.throws(()=>fetch(stage+p,{method:'POST'}));for(const url of ['https://api.openai.com/v1/responses','https://another-project.supabase.co/rest/v1/projects','https://api.groq.com/openai/v1/chat/completions','https://buildmind.live'])assert.throws(()=>fetch(url));assert.equal(reached.length,0);fetch(stage+'/rest/v1/rpc/bm_ai_usage_spend',{method:'POST'});fetch(stage+'/rest/v1/ai_usage_by_day');fetch(stage+'/auth/v1/token');assert.equal(reached.length,3);`;
 const result=spawnSync(process.execPath,['-e',code],{env:{PATH:process.env.PATH,BM_FOUNDER_FIXTURE_EGRESS:'staging',GROQ_API_KEY:'fixture-never-used'},encoding:'utf8'});
 assert.equal(result.status,0);assert.ok(result.stderr.includes('BM_EXPECTED_FAKE_GROQ_DENIED'));assert.equal(result.stderr.split('BM_FIXTURE_EGRESS_BLOCKED').length-1,13);
});
