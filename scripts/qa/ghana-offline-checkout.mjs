import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {request as loopbackRequest} from 'node:http';
import {loopbackLifecycle} from './ghana-runtime-lifecycle.mjs';
import {setTimeout as delay} from 'node:timers/promises';

import path from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {approval} from './ghana-provider-preflight.mjs';

import {validateLocalStack,createFreshOwner,buildEnvironment,runtimeEnvironment} from './ghana-provider-fixture-binding.mjs';
import {FIXTURE_MARKER} from './ghana-local-schema.mjs';
const need=(x,label)=>{if(!x)throw Error(label);return x};
const p=path.resolve(process.argv[2]??'');const config=path.join(p,'start.json'),done=path.join(p,'offline-result.json');
const appPort=3017,app='http://127.0.0.1:'+appPort;
if(process.env.GITHUB_REF_NAME!=='test/ghana-paystack-momo-held-20270101'||process.env.GITHUB_EVENT_NAME!=='push'||process.env.GITHUB_REPOSITORY!=='eabemp1/BuildMind'||process.env.PAYSTACK_TEST_KEY||process.env.PAYSTACK_SECRET_KEY||process.env.POLAR_ACCESS_TOKEN)throw Error('offline-only-guard');
const fakeSha='0'.repeat(40);
const env={PATH:process.env.PATH,GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'eabemp1/BuildMind',GITHUB_REF_NAME:'test/ghana-paystack-actual-20270101',GITHUB_REF:'refs/heads/test/ghana-paystack-actual-20270101',GITHUB_EVENT_NAME:'push',GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:'1',GITHUB_SHA:fakeSha,BM_EXPECTED_SHA:fakeSha,BM_EXPECTED_ENDPOINTS_SHA256:'4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945',BM_INSTRUMENT:'momo',BM_PAYSTACK_TEST_APPROVED:'1',BM_CONFIRMATION:'GHANA TEST ONLY NO REAL MONEY',PAYSTACK_PROVIDER_MODE:'test',PAYSTACK_SECRET_KEY:'sk_test_offlinefixtureonly000000000',BM_QA_LEGACY_SIGNATURE:'1',BM_TEST_PLAN_CODE:'PLN_qfvtr25djo7sobv',BM_TEST_AMOUNT_MINOR:'200'};
const result={stage:'start',offlineOnly:true,success:false,checkpoints:{},fixtureCleanup:false};
function phase(s){result.stage=s;console.log('Ghana Test-only phase: '+s)}
function setDone(){writeFileSync(done+'.tmp',JSON.stringify(result),{mode:0o600});renameSync(done+'.tmp',done);console.log(JSON.stringify(result));}
let owner,closed=false;
const lifecycle=loopbackLifecycle({port:appPort,ready:async()=>{try{return (await fetch(app+'/api/billing/status',{signal:AbortSignal.timeout(1000)})).status===200}catch{return false}}});
const terminate=()=>lifecycle.stop();
let stopping=false;
process.once('SIGTERM',()=>{stopping=true;void terminate()});
async function main(){
 approval(env);
 need(p.startsWith(process.env.RUNNER_TEMP+'/ghana-offline-'),'scratch-scope');
 const e=JSON.parse(readFileSync(config,'utf8')),sockets=spawnSync('ss',['-H','-ltn'],{encoding:'utf8'});need(sockets.status===0,'socket-check');
 const stack=validateLocalStack(e,sockets.stdout.split('\n').map(l=>l.trim().split(/\s+/)[3]).filter(Boolean));const db=new URL(e.env.DB_URL);
 const bare={PATH:env.PATH,HOME:path.join(p,'home'),CI:'1',NODE_ENV:'production'};
 const pg={...bare,BM_QA_ALLOW_LOCAL_SCHEMA:FIXTURE_MARKER,BM_QA_PSQL:process.argv[3],PGHOST:'127.0.0.1',PGPORT:db.port,PGDATABASE:'postgres',PGUSER:'postgres',PGPASSWORD:decodeURIComponent(db.password)};
 const mask=v=>{if(v)process.stdout.write('::add-mask::'+String(v).replace(/%/g,'%25').replace(/\r/g,'%0D').replace(/\n/g,'%0A')+'\n')};
 [stack.anon,stack.service,e.env.DB_URL,pg.PGPASSWORD].forEach(mask);
 phase('native-schema');const applied=spawnSync(process.execPath,['scripts/qa/ghana-local-schema.mjs','--apply'],{env:pg,stdio:'inherit',timeout:180000});need(applied.status===0,'schema-apply');phase('native-schema-ready');
 const admin=createClient(stack.api,stack.service,{auth:{persistSession:false,autoRefreshToken:false}});
 // PostgREST starts before the additive fixture schema, and may initially
 // cache an empty schema. Request reload on the already-proved loopback DB
 // and wait for its exact private marker through service-role REST. No
 // provider or public tunnel is created until readiness is visible.
 const reloaded=spawnSync(process.argv[3],['-X','--set=ON_ERROR_STOP=1','-q','-c',"NOTIFY pgrst, 'reload schema';"],{env:pg,stdio:'ignore',timeout:10000});need(reloaded.status===0,'fixture-reload-notify');
 let markerReady=false,lastMarkerClass='unavailable';
 for(let i=0;i<30;i++){const q=await admin.from('__buildmind_ghana_qa_fixture').select('fixture').eq('id',1).maybeSingle();if(!q.error&&q.data?.fixture===FIXTURE_MARKER){markerReady=true;break}if(!q.error&&q.data)throw Error('fixture-wrong-marker');lastMarkerClass=q.error?.code==='PGRST205'?'schema-cache':q.error?.code==='42501'?'acl-denied':q.error?.code==='PGRST116'?'marker-absent':'other';await delay(1000)}
 if(!markerReady){result.failureReason='fixture-rest-'+lastMarkerClass;throw Error('fixture-rest-not-ready');}
 phase('native-rest-ready');
 const fixture={
  async assertPrivateFresh(){owner=await createFreshOwner({stack,makeAdmin:(u,k)=>createClient(u,k,{auth:{persistSession:false,autoRefreshToken:false}}),makeOwner:(u,k,o)=>createServerClient(u,k,o)});phase('native-auth-ready');},
  async startPaused({origin}){phase('build');const b=buildEnvironment({env,stack,origin,port:appPort,home:bare.HOME,path:bare.PATH});const built=spawnSync(process.execPath,['node_modules/next/dist/bin/next','build'],{env:b,stdio:'ignore',timeout:420000});need(built.status===0,'isolated-build');await start(origin,'paused');phase('paused-app-ready');},
  async stopRuntime(){await terminate()},
  async cleanup(){await terminate();if(owner){await owner.cleanup();owner=null}closed=true},
 };
 async function start(origin,kind){const appEnv=runtimeEnvironment({env,stack,origin,port:appPort,home:bare.HOME,path:bare.PATH,owner:owner.id,phase:kind,signedPing:kind==='admitted'});await lifecycle.start(process.execPath,['--require','./scripts/qa/ghana-offline-mock-egress.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(appPort)],appEnv)}
 async function local(origin,route,method='GET',body,auth=true,port443=false){
  const h={host:new URL(origin).host,'x-forwarded-host':new URL(origin).host,'x-forwarded-proto':'https',origin,'content-type':'application/json'};
  if(port443)h['x-forwarded-port']='443';
  if(auth)h.cookie=owner.cookies().map(q=>q.name+'='+q.value).join('; ');
  // Match the exact restricted tunnel's raw HTTP transport. Undici fetch
  // rewrote the trusted Host in the native Next fixture; do not relax the gate.
  const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));
  if(bytes)h['content-length']=String(bytes.length);
  return new Promise((resolve,reject)=>{
   const r=loopbackRequest({hostname:'127.0.0.1',port:appPort,path:route,method,headers:h,timeout:15000},res=>{
    const pieces=[];let size=0;
    res.on('data',b=>{size+=b.length;if(size>262144){r.destroy(new Error('local-response-too-large'));return}pieces.push(b)});
    res.on('end',()=>resolve({status:res.statusCode,json:async()=>JSON.parse(Buffer.concat(pieces).toString('utf8'))}));
    res.on('error',reject);
   });
   r.on('timeout',()=>r.destroy(new Error('local-request-timeout')));r.on('error',reject);r.end(bytes??undefined);
  })
 }
 const origin='https://fixture.trycloudflare.com';
 try{
  await fixture.assertPrivateFresh();
  await fixture.startPaused({origin});
  await start(origin,'admitted');phase('admitted-app-ready');
  const read=await local(origin,'/api/billing/status'),before=await read.json().catch(()=>({}));
  result.checkpoints.auth={http:read.status,authenticated:before.authenticated===true,free:before.plan==='free',baseFree:before.basePlan==='free',momo:before.paymentOptions?.mobileMoney===true};
  need(read.status===200&&before.authenticated===true&&before.plan==='free'&&before.basePlan==='free','checkpoint-auth-state');
  phase('auth-state-passed');
  const anonymous=await local(origin,'/api/billing/checkout','POST',{country:'GH',plan:'builder',payment_method:'mobile_money'},false);
  result.checkpoints.anonymous={http:anonymous.status};need(anonymous.status===401,'checkpoint-anonymous');
  phase('anonymous-rejected');
  const raw=await local(origin,'/api/qa/ghana-offline-diagnostic','POST',{},true,false),normalized=await local(origin,'/api/qa/ghana-offline-diagnostic','POST',{},true,true);
  const rawBody=await raw.json().catch(()=>({})),normBody=await normalized.json().catch(()=>({}));
  const fields=['allowed','urlOriginMatch','urlHostMatch','loopback','portMatch','portDefault','urlHttps','host','chosenForwardHost','forwardHttps','forwardPort443','origin','ownerMatch','verifiedEmail','momo','paused','providerTest','foundingReadOk'];
  const flags=x=>Object.fromEntries(fields.map(k=>[k,typeof x[k]==='boolean'?x[k]:null]));
  result.checkpoints.ingress={rawHttp:raw.status,raw:flags(rawBody),normalizedHttp:normalized.status,normalized:flags(normBody)};
  need(raw.status===200&&normalized.status===200,'checkpoint-ingress-diagnostic');
  const usePort=rawBody.allowed!==true&&normBody.allowed===true;
  const response=await local(origin,'/api/billing/checkout','POST',{country:'GH',plan:'builder',payment_method:'mobile_money'},true,usePort),d=await response.json().catch(()=>({}));
  const refer=/^bm-momo-[0-9a-f-]{36}$/.test(d.reference??'');
  const classified=typeof d.error==='string'?(d.error.includes('Too many')?'rate-limit':d.error.includes('plan')||d.error.includes('price')?'price':d.error.includes('verification')?'verification':d.error.includes('temporarily')?'paused':d.error.includes('Not authenticated')?'auth':'other'):null;
  result.checkpoints.checkout={http:response.status,test:d.test===true,exactAmount:d.amount_minor===200,exactCurrency:d.currency==='GHS',momo:d.payment_method==='mobile_money',recurring:d.recurring===false,period:d.period==='calendar_month_utc',reference:refer,exactMockUrl:d.url==='https://checkout.paystack.com/offline_fixture_only',existing:d.existing===true,errorClass:classified};
  need(response.status===200&&d.test===true&&d.currency==='GHS'&&d.amount_minor===200&&d.recurring===false&&d.period==='calendar_month_utc'&&d.payment_method==='mobile_money'&&!d.existing&&refer&&d.url==='https://checkout.paystack.com/offline_fixture_only','checkpoint-quote');
  phase('mock-quote-passed');
  const q=await admin.from('paystack_momo_commitments').select('user_id,mode,currency,amount_minor,catalog_plan_code,hosted_url').eq('reference',d.reference).single();
  result.checkpoints.binding={noError:!q.error,owner:q.data?.user_id===owner.id,mode:q.data?.mode==='test',amount:q.data?.amount_minor===200,currency:q.data?.currency==='GHS',plan:q.data?.catalog_plan_code===env.BM_TEST_PLAN_CODE,url:q.data?.hosted_url===d.url};
  need(Object.values(result.checkpoints.binding).every(Boolean),'checkpoint-binding');
  const sub=await admin.from('subscriptions').select('plan,status,provider').eq('user_id',owner.id).single();
  result.checkpoints.entitlement={free:!sub.error&&sub.data.plan==='free'&&sub.data.status==='free'&&sub.data.provider===null};need(result.checkpoints.entitlement.free,'checkpoint-entitlement');
  result.success=true;phase('complete');
 } finally {await fixture.cleanup();result.fixtureCleanup=closed;}

}
main().catch(e=>{result.success=false;result.failurePhase=result.stage;const label=String(e?.message??'');result.failureReason=/^(?:checkpoint-[a-z-]+|offline-only-guard|scratch-scope|socket-check|schema-apply|fresh-owner-held|fixture-[a-z-]+|local-[a-z-]+|runtime-[a-z-]+|isolated-build)$/.test(label)?label:'isolated-prerequisite-failed';phase('held')}).finally(()=>{setDone();if(!result.success)process.exitCode=1});

