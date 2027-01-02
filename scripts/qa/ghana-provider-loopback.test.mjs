import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createServer,request} from 'node:http';
import {createRestrictedProxy} from './ghana-provider-tunnel.mjs';
import {ACK,fingerprint,WEBHOOK} from './ghana-provider-preflight.mjs';

// These are synthetic local signatures, not Paystack delivery evidence.
const key='sk_test_fixture_not_real_123',origin='https://synthetic.trycloudflare.com',host=new URL(origin).host;
const sha='a'.repeat(40),env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'eabemp1/BuildMind',GITHUB_REF_NAME:'test/ghana-paystack-actual-20270102',GITHUB_REF:'refs/heads/test/ghana-paystack-actual-20270102',GITHUB_EVENT_NAME:'push',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'2',BM_EXPECTED_SHA:sha,GITHUB_SHA:sha,BM_PAYSTACK_TEST_APPROVED:'1',BM_CONFIRMATION:ACK,BM_INSTRUMENT:'momo',BM_HANDOFF_PUBLIC_SHA256:'c'.repeat(64),BM_TEST_PLAN_CODE:'PLN_fixture',BM_TEST_AMOUNT_MINOR:'200',BM_EXPECTED_ENDPOINTS_SHA256:fingerprint([]),PAYSTACK_PROVIDER_MODE:'test',PAYSTACK_SECRET_KEY:key,BM_QA_LEGACY_SIGNATURE:'1'};
const sign=b=>createHmac('sha512',key).update(b).digest('hex');
const ref='bm-momo-11111111-1111-1111-1111-111111111111';
test('loopback proxy preserves raw legacy signature and exact owned receipt, denies downgrade',async()=>{
 const captured=[];let proxy;
 const app=createServer(async(req,res)=>{let chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks);assert.equal(req.headers.host,host);assert.equal(req.headers['x-forwarded-proto'],'https');assert.equal(req.headers['x-forwarded-host'],host);assert.equal(req.headers['x-paystack-signature'],sign(body));captured.push(body);res.writeHead(200);res.end('ok');});
 await new Promise((r,j)=>{app.once('error',j);app.listen(0,'127.0.0.1',r)});
 try{
  proxy=await createRestrictedProxy({env,appPort:app.address().port});proxy.setOrigin(origin);proxy.setReference(ref);
  const send=(body,extra={})=>new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:proxy.port,path:WEBHOOK,method:'POST',headers:{Host:host,'Content-Length':body.length,'Content-Type':'application/json','X-Paystack-Signature':sign(body),...extra}},res=>{res.resume();res.once('end',()=>resolve(res.statusCode))});req.once('error',reject);req.end(body)});
  const ping=Buffer.from('{"event": "ping", "data": {}}');
  const owned=Buffer.from(JSON.stringify({event:'charge.success',data:{domain:'test',reference:ref}}));
  assert.equal(await proxy.observePing(async()=>assert.equal(await send(ping),200)),true);
  assert.equal(await send(owned),200);
  assert.equal(await send(ping,{'Paystack-Signature':'invalid'}),401);
  assert.equal(await send(ping,{Host:'wrong.example'}),404);
  assert.equal(await send(Buffer.from(JSON.stringify({event:'charge.success',data:{domain:'live',reference:ref}}))),200);
  assert.deepEqual(captured,[ping,owned]);assert.equal(proxy.diagnostic().upstreamPing200,1);assert.equal(proxy.diagnostic().unauthenticated,1);assert.equal(proxy.diagnostic().wrongHost,1);
 }finally{if(proxy)await proxy.close();await new Promise(r=>app.close(r));}
});
