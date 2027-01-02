// Offline diagnostics only. Every merchant/tunnel/fixture dependency is injected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {runPreparedSession} from './ghana-provider-session.mjs';
import {waitForQuickTunnelOrigin,startQuickTunnel,tunnelOriginFromLog,verifyUnsignedIngress} from './ghana-provider-tunnel.mjs';
import {ACK,fingerprint} from './ghana-provider-preflight.mjs';
const origin='https://fixture.trycloudflare.com';
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'eabemp1/BuildMind',GITHUB_REF_NAME:'test/ghana-paystack-provider-preparation-20270101',GITHUB_EVENT_NAME:'workflow_dispatch',
 BM_PAYSTACK_TEST_APPROVED:'1',BM_CONFIRMATION:ACK,BM_INSTRUMENT:'momo',BM_EXPECTED_ENDPOINTS_SHA256:fingerprint([]),GITHUB_RUN_ID:'1',GITHUB_RUN_ATTEMPT:'1',PAYSTACK_PROVIDER_MODE:'test'};
const fakePrivate='fake-private-payload-DO-NOT-LOG';
function configured({failAt=null,message=fakePrivate,heldProof=false,cleanupFail=null,badOrigin=false,merchantCleanupHeld=false}={}){
 const order=[];
 const step=x=>{order.push(x);if(x===failAt||x===cleanupFail)throw Error(message)};
 const args={env,appPort:3210,bin:'/fixture/cloudflared',cwd:'/fixture',legacyConfirmed:true,
 fixture:{assertPrivateFresh:async()=>step('fixture-fresh'),startPaused:async()=>step('paused-runtime'),cleanup:async()=>step('fixture-close'),stopRuntime:async()=>step('seal')},
 session:async()=>step('driver'),
 makeMerchant:()=>{step('merchant-setup');return {inventory:async()=>{step('inventory-read');return[]},withEndpoint:async({session,seal})=>{
  step('merchant-session');
  if(heldProof)return {ping:false,cleaned:true,priorUnchanged:true,sessionCompleted:false,diagnostic:{phase:'ping',reason:'signed-ping-not-observed'}};
  let completed=false;try{await session({signal:new AbortController().signal});completed=true;}catch{}
  try{await seal()}catch{completed=false}
  return {ping:true,cleaned:!merchantCleanupHeld,priorUnchanged:!merchantCleanupHeld,sessionCompleted:completed};
 }}},
 makeProxy:async()=>{step('proxy-start');return {port:4321,guardToken:'x'.repeat(64),setOrigin:v=>{step('origin-bind');if(v!==origin)throw Error('Unexpected test tunnel origin')},setReference:()=>{},freeze:()=>step('freeze'),observePing:async()=>true,close:async()=>step('proxy-close'),diagnostic:()=>({exactWebhookRequests:0})}},
 checkIngress:async()=>{step('ingress-liveness');return true},
 makeTunnel:async()=>{step('tunnel-start');return {origin:badOrigin?'https://bad.invalid':origin,close:async()=>step('tunnel-close')}}};
 return {args,order};
}
const happy=['fixture-fresh','merchant-setup','inventory-read','inventory-check','proxy-start','tunnel-start','origin-bind','paused-runtime','ingress-liveness','driver','seal','merchant-session'];
const safeDiagnostic=r=>{
 const output=JSON.stringify(r.sessionDiagnostic);for(const hidden of [fakePrivate,origin,'bad.invalid','guardToken','BuildMind-Ghana-QA'])assert.ok(!output.includes(hidden),hidden);
};
test('success emits exact static milestones and no identifying payload',async()=>{
 const c=configured(),r=await runPreparedSession(c.args);assert.deepEqual(r.sessionDiagnostic,{phase:'complete',failurePhase:null,reason:null,completed:happy,cleanupFailures:[]});
 assert.deepEqual(r.cleanup,{proxy:true,tunnel:true,fixture:true});safeDiagnostic(r);
});
for(const [stage,known,finished,clean] of [
 ['fixture-fresh','fresh-owner-held',[],{proxy:false,tunnel:false,fixture:true}],
 ['merchant-setup','test-key-or-mode-invalid',['fixture-fresh'],{proxy:false,tunnel:false,fixture:true}],
 ['inventory-read','merchant-http-failed',['fixture-fresh','merchant-setup'],{proxy:false,tunnel:false,fixture:true}],
 ['proxy-start','proxy-test-config-invalid',happy.slice(0,4),{proxy:false,tunnel:false,fixture:true}],
 ['tunnel-start','tunnel-origin-timeout',happy.slice(0,5),{proxy:true,tunnel:false,fixture:true}],
 ['origin-bind','origin-already-set',happy.slice(0,6),{proxy:true,tunnel:true,fixture:true}],
 ['paused-runtime','isolated-build',happy.slice(0,7),{proxy:true,tunnel:true,fixture:true}],
 ['ingress-liveness','ingress-not-live',happy.slice(0,8),{proxy:true,tunnel:true,fixture:true}],
]){
 test('classifies '+stage+' and preserves start/cleanup fences',async()=>{
  const c=configured({failAt:stage,message:known}),r=await runPreparedSession(c.args);
  assert.equal(r.proof,null);assert.deepEqual(r.sessionDiagnostic,{phase:'held',failurePhase:stage,reason:known,completed:finished,cleanupFailures:[]});
  assert.deepEqual(r.cleanup,clean);assert.equal(c.order.includes('merchant-session'),false);safeDiagnostic(r);
 });
}
test('other tunnel failures are enumerated; arbitrary exception is redacted',async()=>{
 for(const code of ['tunnel-config-invalid','cloudflared-checksum-mismatch','tunnel-binary-read-failed','tunnel-start-failed','tunnel-exited','tunnel-log-invalid',fakePrivate]){
  const c=configured({failAt:'tunnel-start',message:code}),r=await runPreparedSession(c.args);
  assert.equal(r.sessionDiagnostic.failurePhase,'tunnel-start');assert.equal(r.sessionDiagnostic.reason,code===fakePrivate?'other':code);
  assert.equal(r.ingressDiagnostic.exactWebhookRequests,0);assert.equal(c.order.includes('paused-runtime'),false);safeDiagnostic(r);
 }
});
test('invalid returned origin is distinguished from tunnel startup and never reaches build',async()=>{
 const c=configured({badOrigin:true}),r=await runPreparedSession(c.args);
 assert.equal(r.sessionDiagnostic.failurePhase,'origin-bind');assert.equal(r.sessionDiagnostic.reason,'origin-invalid');
 assert.ok(r.sessionDiagnostic.completed.includes('tunnel-start'));assert.ok(!r.sessionDiagnostic.completed.includes('origin-bind'));
 assert.equal(c.order.includes('paused-runtime'),false);assert.equal(r.cleanup.tunnel,true);safeDiagnostic(r);
});
test('inventory fingerprint mismatch cannot proceed to proxy or tunnel',async()=>{
 const c=configured();c.args.env={...env,BM_EXPECTED_ENDPOINTS_SHA256:'b'.repeat(64)};const r=await runPreparedSession(c.args);
 assert.equal(r.sessionDiagnostic.failurePhase,'inventory-check');assert.equal(r.sessionDiagnostic.reason,'approved-inventory-mismatch');
 assert.equal(c.order.includes('proxy-start'),false);
});
test('merchant-held proof retains its own diagnostic; no driver success invented',async()=>{
 const c=configured({heldProof:true}),r=await runPreparedSession(c.args);
 assert.equal(r.sessionDiagnostic.failurePhase,'merchant-session');assert.equal(r.sessionDiagnostic.reason,'merchant-proof-held');
 assert.equal(r.proof.diagnostic.phase,'ping');assert.equal(c.order.includes('driver'),false);safeDiagnostic(r);
});
test('driver failure precedes seal inside held merchant proof and remains first failure',async()=>{
 const c=configured({failAt:'driver',message:'checkout-not-qualified'}),r=await runPreparedSession(c.args);
 assert.equal(r.sessionDiagnostic.failurePhase,'driver');assert.equal(r.sessionDiagnostic.reason,'checkout-not-qualified');
 assert.equal(r.proof.sessionCompleted,false);assert.ok(r.sessionDiagnostic.completed.includes('seal'));safeDiagnostic(r);
});
test('seal failure and unverified merchant restoration are held independently',async()=>{
 const c=configured({failAt:'seal',message:'runtime-stop-timeout'}),r=await runPreparedSession(c.args);
 assert.equal(r.sessionDiagnostic.failurePhase,'seal');assert.equal(r.sessionDiagnostic.reason,'runtime-stop-timeout');
 const cr=configured({merchantCleanupHeld:true}),rr=await runPreparedSession(cr.args);
 assert.equal(rr.sessionDiagnostic.failurePhase,'merchant-cleanup');assert.equal(rr.sessionDiagnostic.reason,'merchant-cleanup-unconfirmed');
});
test('cleanup failure is bounded and does not suppress later local cleanup',async()=>{
 const c=configured({cleanupFail:'tunnel-close'}),r=await runPreparedSession(c.args);
 assert.deepEqual(r.sessionDiagnostic.cleanupFailures,['tunnel-close']);assert.equal(r.sessionDiagnostic.failurePhase,'cleanup');
 assert.equal(r.cleanup.tunnel,false);assert.equal(r.cleanup.proxy,true);assert.equal(r.cleanup.fixture,true);safeDiagnostic(r);
});
function processFixture(){const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();return child;}
test('legacy shared partial-line algorithm loses a valid interleaved origin',()=>{
 const chunks=['info https://fixture','other innocent info\n','.trycloudflare.com |\n'];
 let buffer='';const found=[];
 // Exact prior scan algorithm: both stream listeners mutate this one buffer.
 for(const chunk of chunks){buffer=(buffer+chunk.toString()).slice(-32768);const lines=buffer.split('\n');buffer=lines.pop()??'';for(const line of lines){const u=tunnelOriginFromLog(line);if(u)found.push(u);}}
 assert.deepEqual(found,[]);
});
test('interleaved partial streams preserve the true tunnel origin',async()=>{
 const child=processFixture(),p=waitForQuickTunnelOrigin(child,100);
 child.stderr.write('info https://fixture');child.stdout.write('other innocent info\n');child.stderr.write('.trycloudflare.com |\n');
 assert.equal(await p,origin);child.emit('exit',0);
});
test('fragments from independent streams cannot synthesize an origin',async()=>{
 const child=processFixture(),p=waitForQuickTunnelOrigin(child,15);
 child.stdout.write('https://fixture');child.stderr.write('.trycloudflare.com\n');
 await assert.rejects(p,{message:'tunnel-origin-timeout'});child.emit('exit',0);
});
test('same-stream final unterminated complete line accepted only at end',async()=>{
 const child=processFixture(),p=waitForQuickTunnelOrigin(child,100);
 child.stderr.write('info https://fixture.trycloudflare.com');child.stderr.end();
 assert.equal(await p,origin);child.emit('exit',0);
});
test('deceptive suffix or incomplete hostname cannot establish origin',async()=>{
 const child=processFixture(),p=waitForQuickTunnelOrigin(child,15);
 child.stderr.write('https://fixture.trycloudflare.com.evil.invalid\nhttps://fixture.trycloudflare.co\n');
 await assert.rejects(p,{message:'tunnel-origin-timeout'});child.emit('exit',0);
});
test('early exit and spawn error are exact static categories, not error payload',async()=>{
 let c=processFixture(),p=waitForQuickTunnelOrigin(c,100);c.emit('exit',7);
 await assert.rejects(p,{message:'tunnel-exited'});
 c=processFixture();p=waitForQuickTunnelOrigin(c,100);c.emit('error',Error(fakePrivate));
 await assert.rejects(p,{message:'tunnel-start-failed'});
});
test('binary read failure or checksum mismatch cannot spawn',async()=>{
 let spawned=0;const a={env,bin:'/fixture/cloudflared',cwd:'/fixture',port:3210,spawnFn:()=>{spawned++}};
 await assert.rejects(startQuickTunnel({...a,read:async()=>{throw Error(fakePrivate)}}),{message:'tunnel-binary-read-failed'});
 await assert.rejects(startQuickTunnel({...a,read:async()=>Buffer.from('not-pinned')}),{message:'cloudflared-checksum-mismatch'});
 assert.equal(spawned,0);
});

test('only a proxy-observed unsigned deny establishes public readiness; never an arbitrary edge 401',async()=>{
 const origin='https://fixture.trycloudflare.com',d={unauthenticated:0,exactWebhookRequests:0,authenticatedPing:0,wrongHost:0},proxy={diagnostic:()=>({...d})};
 assert.equal(await verifyUnsignedIngress({origin,proxy,send:async()=>401,timeoutMs:1}),false);
 assert.equal(await verifyUnsignedIngress({origin,proxy,send:async()=>{d.unauthenticated++;d.exactWebhookRequests++;return 401},timeoutMs:5}),true);
});
