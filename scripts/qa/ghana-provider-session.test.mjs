import test from 'node:test';
import assert from 'node:assert/strict';
import {runPreparedSession} from './ghana-provider-session.mjs';
import {ACK,fingerprint} from './ghana-provider-preflight.mjs';
const origin='https://fixture.trycloudflare.com',env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'eabemp1/BuildMind',GITHUB_REF_NAME:'test/ghana-paystack-provider-preparation-20270101',GITHUB_EVENT_NAME:'workflow_dispatch',BM_PAYSTACK_TEST_APPROVED:'1',BM_CONFIRMATION:ACK,BM_INSTRUMENT:'momo',BM_EXPECTED_ENDPOINTS_SHA256:fingerprint([]),GITHUB_RUN_ID:'1',GITHUB_RUN_ATTEMPT:'1',PAYSTACK_PROVIDER_MODE:'test'};
function scenario(failAt){
 const order=[];
 const step=x=>{order.push(x);if(x===failAt)throw Error('fixture failure');};
 const args={env,appPort:3210,bin:'/fixture/cloudflared',cwd:'/fixture',legacyConfirmed:true,
 fixture:{assertPrivateFresh:async()=>step('fresh'),startPaused:async()=>step('paused'),cleanup:async()=>step('fixture-close'),stopRuntime:async()=>step('stop-runtime')},
 session:async({setReference})=>{step('session');setReference('bm-momo-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');},
 makeMerchant:()=>({inventory:async()=>{step('inventory');return [];},withEndpoint:async({session,observePing,seal})=>{step('endpoint');await observePing(async()=>step('ping'));await session({signal:new AbortController().signal});await seal();return {ping:true,cleaned:true,priorUnchanged:true,sessionCompleted:true};}}),
 makeProxy:async()=>{step('proxy');return {port:4321,guardToken:'x'.repeat(64),setOrigin:()=>step('origin'),setReference:()=>step('ref'),freeze:()=>step('freeze'),observePing:async send=>{await send();return true;},close:async()=>step('proxy-close')};},
 checkIngress:async()=>{step('liveness');return true},
 makeTunnel:async()=>{step('tunnel');return {origin,close:async()=>step('tunnel-close')};}};
 return {order,args};
}
test('prepared orchestration exact order with mock services only',async()=>{const c=scenario(),r=await runPreparedSession(c.args);assert.deepEqual(c.order,['fresh','inventory','proxy','tunnel','origin','paused','liveness','endpoint','ping','session','ref','freeze','stop-runtime','tunnel-close','proxy-close','fixture-close']);assert.equal(r.proof.ping,true);assert.deepEqual(r.cleanup,{proxy:true,tunnel:true,fixture:true});});
test('failure after tunnel closes all ephemeral resources, no merchant call',async()=>{const c=scenario('paused'),r=await runPreparedSession(c.args);assert.equal(r.proof,null);assert.equal(c.order.includes('endpoint'),false);assert.deepEqual(r.cleanup,{proxy:true,tunnel:true,fixture:true});});
test('prior mismatch stops before proxy/tunnel',async()=>{const c=scenario();c.args.env={...env,BM_EXPECTED_ENDPOINTS_SHA256:'b'.repeat(64)};const r=await runPreparedSession(c.args);assert.equal(r.proof,null);assert.deepEqual(c.order,['fresh','inventory','fixture-close']);});

test('failed public HTTPS readiness prevents endpoint creation and closes all ephemeral resources',async()=>{const c=scenario();c.args.checkIngress=async()=>false;const r=await runPreparedSession(c.args);assert.equal(r.proof,null);assert.equal(r.sessionDiagnostic.failurePhase,'ingress-liveness');assert.equal(r.sessionDiagnostic.reason,'ingress-not-live');assert.equal(c.order.includes('endpoint'),false);assert.deepEqual(r.cleanup,{proxy:true,tunnel:true,fixture:true});});
