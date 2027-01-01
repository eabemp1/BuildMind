import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyPing,createMerchantAdapter} from './ghana-provider-adapter.mjs';
import {ACK,fingerprint} from './ghana-provider-preflight.mjs';
import {modernSignature,routeDecision,tunnelOriginFromLog,startQuickTunnel,createRestrictedProxy} from './ghana-provider-tunnel.mjs';
import {createHmac} from 'node:crypto';
const origin='https://test-fixture.trycloudflare.com',label='BuildMind-Ghana-QA-1-1-card',key='sk_test_fixture_only_dummy',secret='whsec_fixture_only_dummy',guard='a'.repeat(64);
const old={code:'WHK_old',name:'other',url:'https://example.org/webhook',enabled:true,events:['charge.success']};
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'eabemp1/BuildMind',GITHUB_REF_NAME:'test/ghana-paystack-provider-preparation-20270101',GITHUB_EVENT_NAME:'workflow_dispatch',BM_PAYSTACK_TEST_APPROVED:'1',BM_CONFIRMATION:ACK,BM_INSTRUMENT:'card',BM_EXPECTED_ENDPOINTS_SHA256:fingerprint([old]),GITHUB_RUN_ID:'1',GITHUB_RUN_ATTEMPT:'1',PAYSTACK_PROVIDER_MODE:'test',PAYSTACK_SECRET_KEY:key};
function fixture({ambiguous=false,failPing=false,concurrent=false,duplicate=false,pingData=null}={}){
 const rows=[structuredClone(old)],calls=[];
 const asRow=r=>({webhook_url_code:r.code,name:r.name,webhook_url:r.url,enabled:r.enabled,event_count:r.events.length});
 const ok=(data,meta)=>new Response(JSON.stringify({status:true,data,...(meta?{meta}:{})}),{status:200});
 const request=async(url,o)=>{
  assert.equal(o.headers.Authorization,'Bearer '+key);assert.equal(o.redirect,'error');assert.equal(new URL(url).origin,'https://api.paystack.co');
  const p=new URL(url).pathname.replace('/integration/webhooks','');calls.push([o.method,p]);
  if(p==='/events-catalog')return ok({test:['charge.success','subscription.create','invoice.update'].map(event_name=>({event_name}))});
  if(p==='/endpoints'&&o.method==='GET')return ok(rows.map(asRow),{next:null});
  if(p==='/endpoints'&&o.method==='POST'){
   const b=JSON.parse(o.body);assert.equal(b.name,label);assert.equal(b.url,origin+'/api/billing/paystack/webhook');
   const r={code:'WHK_temp',name:b.name,url:b.url,enabled:true,events:b.events};rows.push(r);
   if(concurrent)rows[0].enabled=false;
   if(duplicate)rows.push({...r,code:'WHK_other'});
   if(ambiguous)throw Error('simulated post-commit timeout');
   return ok({...asRow(r),events:r.events});
  }
  const code=p.split('/')[2],r=rows.find(x=>x.code===code);
  if(p.endsWith('/ping'))return ok(pingData??{ok:!failPing,http_status:failPing?500:200});
  if(o.method==='DELETE'){assert.equal(code,'WHK_temp');rows.splice(rows.indexOf(r),1);return ok({webhook_url_code:code});}
  if(r)return ok({...asRow(r),events:{test:r.events}});
  throw Error('unexpected request');
 };
 return {rows,calls,adapter:createMerchantAdapter({env,request})};
}
const run=(adapter,extra={})=>adapter.withEndpoint({origin,legacyConfirmed:true,observePing:async send=>{await send();return true;},session:async()=>{},seal:async()=>{},...extra});
test('exact additive endpoint, ping, delete and prior restoration',async()=>{const f=fixture(),p=await run(f.adapter);assert.deepEqual(p,{mode:'test',instrument:'card',label,ping:true,cleaned:true,priorUnchanged:true,sessionCompleted:true,diagnostic:{phase:'complete',reason:null,pingOk:true,pingHttpStatus:200,pingStatusType:'integer'}});assert.deepEqual(f.rows,[old]);assert.equal(f.calls.filter(c=>c[0]==='POST'&&c[1]==='/endpoints').length,1);});
test('ambiguous create never retried; exact cleanup and held result',async()=>{const f=fixture({ambiguous:true}),p=await run(f.adapter);assert.equal(p.cleaned,true);assert.equal(p.sessionCompleted,false);assert.equal(f.calls.filter(c=>c[0]==='POST').length,1);});
test('failed ping and failed signed observation held with cleanup',async()=>{for(const f of [fixture({failPing:true}),fixture()]){const p=await run(f.adapter,{observePing:async send=>{await send();return false;}});assert.equal(p.ping,false);assert.equal(p.cleaned,true);assert.equal(p.diagnostic.phase,'ping');assert.ok(['ping-not-confirmed','signed-ping-not-observed'].includes(p.diagnostic.reason));assert.ok([200,500].includes(p.diagnostic.pingHttpStatus));}});
test('concurrent change never overwritten; prior unchanged false',async()=>{const f=fixture({concurrent:true}),p=await run(f.adapter);assert.equal(p.cleaned,true);assert.equal(p.priorUnchanged,false);assert.equal(f.rows[0].enabled,false);assert.equal(f.calls.some(c=>c[0]==='PATCH'),false);});
test('ambiguous duplicate ownership no deletion',async()=>{const f=fixture({duplicate:true}),p=await run(f.adapter);assert.equal(p.cleaned,false);assert.equal(f.calls.some(c=>c[0]==='DELETE'),false);});
test('live key, missing owner legacy check and wrong approved fingerprint refuse mutation',async()=>{assert.throws(()=>createMerchantAdapter({env:{...env,PAYSTACK_SECRET_KEY:'sk_live_fixture_only_dummy'}}));const f=fixture();await assert.rejects(run(f.adapter,{legacyConfirmed:false}));assert.equal(f.calls.length,0);const a=createMerchantAdapter({env:{...env,BM_EXPECTED_ENDPOINTS_SHA256:'b'.repeat(64)},request:async()=>new Response(JSON.stringify({status:true,data:[],meta:{next:null}}))});await assert.rejects(run(a));});
const signed=(object,t=Math.floor(Date.now()/1000))=>{const body=Buffer.from(JSON.stringify(object)),signature='t='+t+',v1=whk_test:'+createHmac('sha512',secret).update(t+'.').update(body).digest('hex');return {body,signature};};
test('modern raw HMAC, skew and tampering',()=>{const a=signed({event:'ping'});assert.equal(modernSignature(a.body,a.signature,secret),true);assert.equal(modernSignature(Buffer.from('{}'),a.signature,secret),false);const old=signed({event:'ping'},Math.floor(Date.now()/1000)-301);assert.equal(modernSignature(old.body,old.signature,secret),false);assert.equal(modernSignature(a.body,a.signature+',t=1',secret),false);});
test('proxy decision public ping, unrelated event ignore, exact owned test receipt, no forwarded trust',()=>{const reference='bm-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';const route=(obj,extra={})=>{const a=signed(obj);return routeDecision({origin,method:'POST',target:'/api/billing/paystack/webhook',rawHeaders:['Host',new URL(origin).host,'Paystack-Signature',a.signature],body:a.body,secret,guardToken:guard,reference,...extra});};assert.equal(route({event:'ping'}).kind,'ping');assert.equal(route({event:'charge.success',data:{domain:'test',reference}}).kind,'receipt');assert.equal(route({event:'charge.success',data:{domain:'live',reference}}).kind,'ignore');assert.equal(route({event:'charge.success',data:{domain:'test',reference:'someone-else'}}).kind,'ignore');assert.equal(route({event:'ping'},{rawHeaders:['Host',new URL(origin).host,'Host','evil.org']}).kind,'deny');assert.equal(route({event:'ping'},{target:'/api/billing/paystack/%77ebhook'}).kind,'deny');});
test('QA token and exact callback, all other paths refused',()=>{const q={origin,method:'GET',target:'/upgrade?reference=bm-foo&trxref=bm-foo',rawHeaders:['Host',new URL(origin).host,'Cookie','__Host-bmghanaqa='+guard],body:Buffer.alloc(0),secret,guardToken:guard};assert.equal(routeDecision(q).kind,'qa');for(const t of ['/upgrade?next=https://evil.org','/api/admin','/rest/v1','/_next/static/../secret'])assert.equal(routeDecision({...q,target:t}).kind,'deny');assert.equal(routeDecision({...q,method:'POST',target:'/api/billing/checkout'}).kind,'deny');});
test('tunnel log parser and checksum refusal before any spawn',async()=>{assert.equal(tunnelOriginFromLog('info '+origin),origin);assert.equal(tunnelOriginFromLog(origin+' https://another.trycloudflare.com'),null);let called=false;await assert.rejects(startQuickTunnel({env,bin:'/tmp/cloudflared',cwd:'/tmp/fixture',port:3210,read:async()=>Buffer.from('not-pinned'),spawnFn:()=>{called=true;}}));assert.equal(called,false);});

test('deceptive tunnel suffix refused',()=>assert.equal(tunnelOriginFromLog('https://fixture.trycloudflare.com.evil.org'),null));

test('actual proxy handler with fake HTTP server and upstream; strips forwarded headers and guard token',async()=>{
 const {EventEmitter}=await import('node:events'),{Readable,Writable}=await import('node:stream');
 let receive,forwarded;
 const serverFactory=handler=>{receive=handler;const server=new EventEmitter();server.listen=(_port,host,cb)=>{assert.equal(host,'127.0.0.1');cb();};server.address=()=>({port:5432});server.close=cb=>cb();return server;};
 const forward=(opts,cb)=>{forwarded=opts;const out=new EventEmitter();out.end=()=>{const r=Readable.from(['ok']);r.statusCode=200;r.headers={'content-type':'text/plain'};cb(r);};return out;};
 const proxy=await createRestrictedProxy({env:{...env,PAYSTACK_WEBHOOK_SIGNING_SECRET:secret},appPort:3210,guardToken:guard,serverFactory,forward});
 proxy.setOrigin(origin);
 const invoke=async(method,url,rawHeaders,body=Buffer.alloc(0))=>{
  const req=Readable.from([body]);Object.assign(req,{method,url,rawHeaders});let status;
  const res=new Writable({write(_chunk,_encoding,cb){cb();}});res.writeHead=s=>{status=s;res.headersSent=true;};res.headersSent=false;
  const done=new Promise(resolve=>res.once('finish',resolve));await receive(req,res);await done;return status;
 };
 assert.equal(await invoke('GET','/api/billing/status',['Host',new URL(origin).host]),404);assert.equal(forwarded,undefined);
 const a=signed({event:'ping'});assert.equal(await proxy.observePing(async()=>assert.equal(await invoke('POST','/api/billing/paystack/webhook',['Host',new URL(origin).host,'Paystack-Signature',a.signature,'X-Forwarded-Host','evil.org'],a.body),200)),true);
 assert.equal(forwarded.hostname,'127.0.0.1');assert.equal(forwarded.headers['x-forwarded-host'],new URL(origin).host);assert.equal(forwarded.headers['x-forwarded-proto'],'https');
 assert.equal(await invoke('GET','/api/billing/status',['Host',new URL(origin).host,'Cookie','__Host-bmghanaqa='+guard+'; sb-auth-token=synthetic']),200);
 assert.equal(forwarded.headers.cookie,'sb-auth-token=synthetic');await invoke('POST','/api/billing/paystack/webhook',['Host',new URL(origin).host,'Paystack-Signature','bad'],Buffer.from('{}'));await invoke('POST','/api/billing/paystack/webhook',['Host','wrong.example','X-Paystack-Signature','x'],Buffer.from('{}'));assert.deepEqual(proxy.diagnostic(),{exactWebhookRequests:3,wrongHost:1,modernPresent:2,legacyPresent:1,duplicateSignature:0,unauthenticated:1,authenticatedPing:1,upstreamPing200:1,upstreamPingNon200:0,upstreamPingError:0});await proxy.close();
});

test('diagnostics are bounded and omit raw network errors on ambiguous create',async()=>{const p=await run(fixture({ambiguous:true}).adapter);assert.deepEqual(p.diagnostic,{phase:'endpoint-create',reason:'merchant-response-failed',pingOk:null,pingHttpStatus:null,pingStatusType:null});assert.equal(p.priorUnchanged,true);assert.equal(JSON.stringify(p).includes('simulated post-commit'),false);});

test('documented delivery and independently authenticated 200 are required; tolerate missing or canonical string status only',async()=>{for(const data of [{ok:true,http_status:200},{ok:true,http_status:'200'},{ok:true},{ok:true,httpStatus:200}]){let f=fixture({pingData:data}),p=await run(f.adapter);assert.equal(p.ping,true);assert.equal(p.cleaned,true);assert.equal(classifyPing(data).ok,true);f=fixture({pingData:data});p=await run(f.adapter,{observePing:async send=>{await send();return false;}});assert.equal(p.ping,false);assert.equal(p.sessionCompleted,false);assert.equal(p.diagnostic.reason,'signed-ping-not-observed');assert.equal(p.cleaned,true);}});
test('explicit negative, null, ambiguous, non-200 or conflicting provider status never admits session',async()=>{for(const data of [{ok:false,http_status:200},{ok:true,http_status:null},{ok:true,http_status:'0200'},{ok:true,http_status:'200 '},{ok:true,http_status:204},{ok:true,http_status:401},{ok:true,http_status:true},{ok:true,http_status:{value:200}},{ok:'true',http_status:200},{ok:true,http_status:200,httpStatus:500}]){assert.equal(classifyPing(data).ok,false);let called=false;const f=fixture({pingData:data}),p=await run(f.adapter,{session:async()=>{called=true;}});assert.equal(called,false);assert.equal(p.ping,false);assert.equal(p.cleaned,true);assert.equal(p.diagnostic.reason,'ping-not-confirmed');}});
