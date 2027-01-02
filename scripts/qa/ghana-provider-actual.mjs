import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {request as loopbackRequest} from 'node:http';
import {loopbackLifecycle} from './ghana-runtime-lifecycle.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {constants,createHash,publicEncrypt} from 'node:crypto';
import path from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {approval} from './ghana-provider-preflight.mjs';
import {runPreparedSession} from './ghana-provider-session.mjs';
import {validateLocalStack,createFreshOwner,buildEnvironment,runtimeEnvironment} from './ghana-provider-fixture-binding.mjs';
import {FIXTURE_MARKER} from './ghana-local-schema.mjs';
import holdClassifier from './checkout-hold-classification.cjs';
const need=(x,label)=>{if(!x)throw Error(label);return x};
const p=path.resolve(process.argv[2]??'');const config=path.join(p,'start.json'),ready=path.join(p,'handoff.enc'),done=path.join(p,'result.json');
const appPort=3017,app='http://127.0.0.1:'+appPort,env={...process.env,PAYSTACK_PROVIDER_MODE:'test',PAYSTACK_SECRET_KEY:process.env.PAYSTACK_TEST_KEY,BM_QA_LEGACY_SIGNATURE:'1',BM_TEST_PLAN_CODE:'PLN_qfvtr25djo7sobv',BM_TEST_AMOUNT_MINOR:'200'};
const result={stage:'start',failurePhase:null,failureReason:null,merchantDiagnostic:null,ingressDiagnostic:null,sessionDiagnostic:null,checkoutAttempted:false,checkoutResponseHttp:null,checkoutHoldDiagnostic:null,providerInitDiagnostic:null,checkoutInitialized:false,signedReceipt:false,verified:false,canonicalFree:false,endpointCleanup:false,fixtureCleanup:false,success:false};
function phase(s){result.stage=s;console.log('Ghana Test-only phase: '+s)}
function setDone(){writeFileSync(done+'.tmp',JSON.stringify(result),{mode:0o600});renameSync(done+'.tmp',done);console.log(JSON.stringify(result));}
let owner,closed=false;
const lifecycle=loopbackLifecycle({port:appPort,ready:async()=>{try{return (await fetch(app+'/api/billing/status',{signal:AbortSignal.timeout(1000)})).status===200}catch{return false}}});
const terminate=()=>lifecycle.stop();
let stopping=false;
process.once('SIGTERM',()=>{stopping=true;void terminate()});
async function main(){
 approval(env);need(env.PAYSTACK_TEST_KEY?.startsWith('sk_test_')&&env.BM_INSTRUMENT==='momo'&&!env.PAYSTACK_WEBHOOK_SIGNING_SECRET,'credential-mode');
 need(p.startsWith(process.env.RUNNER_TEMP+'/ghana-actual-'),'scratch-scope');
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
 async function start(origin,kind){const appEnv=runtimeEnvironment({env,stack,origin,port:appPort,home:bare.HOME,path:bare.PATH,owner:owner.id,phase:kind,signedPing:kind==='admitted'});await lifecycle.start(process.execPath,['--require','./scripts/qa/ghana-provider-egress.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(appPort)],appEnv)}
 async function local(origin,route,method='GET',body,auth=true){
  const h={host:new URL(origin).host,'x-forwarded-host':new URL(origin).host,'x-forwarded-proto':'https',origin,'content-type':'application/json'};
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
 let proof;
 try{
  proof=await runPreparedSession({env,appPort,bin:path.join(p,'bin','cloudflared'),cwd:p,legacyConfirmed:true,fixture,session:async({signal,origin,setReference})=>{
   phase('signed-ping-passed');try{await start(origin,'admitted')}catch(e){result.failurePhase='admitted-runtime';const label=String(e?.message??'');result.failureReason=/^(?:runtime-(?:config|port-occupied|spawn-failed|exited|ready-timeout|stop-signal|stop-timeout)|fixture-(?:test-credential-mode|ingress-not-qualified|test-quote|stack-invalid|build-config))$/.test(label)?label:'admitted-runtime-other';throw e}phase('admitted-app-ready');
   const read=await local(origin,'/api/billing/status'),before=await read.json();result.failurePhase='authenticated-context';need(read.status===200&&before.authenticated===true&&before.plan==='free'&&before.basePlan==='free','auth-state');
   const anonymous=await local(origin,'/api/billing/checkout','POST',{country:'GH',plan:'builder',payment_method:'mobile_money'},false);result.failurePhase='anonymous-denial';need(anonymous.status===401,'anonymous-not-rejected');
   // Exactly one authenticated initialization; checkout link is encrypted to
   // an ephemeral offline public key because repo workflow artifacts are public.
   result.failurePhase='checkout-admission';result.checkoutAttempted=true;const response=await local(origin,'/api/billing/checkout','POST',{country:'GH',plan:'builder',payment_method:'mobile_money'}),d=await response.json();result.checkoutResponseHttp=response.status;
   // Aggregate only the fresh synthetic owner's rows before fixture teardown.
   const heldRows=await admin.from('paystack_momo_commitments').select('hosted_url').eq('user_id',owner.id).eq('mode','test').limit(3);
   result.checkoutHoldDiagnostic=holdClassifier.classifyAppHold(response.status,d,heldRows.error?null:heldRows.data);
   try{
    const raw=JSON.parse(readFileSync(path.join(bare.HOME,'momo-init-diagnostic.json'),'utf8'));
    // Allow only exact phases and scalar types, never emit original payload.
    const phases=['body-invalid','body-denied','provider-started','provider-transport-error','provider-response'];
    const categories=['email-validation','metadata-validation','channel-unavailable','amount-or-currency','callback-validation','reference-rejected','authorization','other','absent'];
    if(phases.includes(raw.phase)) result.providerInitDiagnostic={phase:raw.phase,...(raw.phase==='provider-response'?{httpStatus:Number.isInteger(raw.httpStatus)&&raw.httpStatus>=100&&raw.httpStatus<=599?raw.httpStatus:null,providerStatus:typeof raw.providerStatus==='boolean'?raw.providerStatus:null,category:categories.includes(raw.category)?raw.category:'other',referenceMatches:raw.referenceMatches===true,hostedUrlShape:raw.hostedUrlShape===true}:{})};
   }catch{/* no provider response observation */}
   need(response.status===200&&d.test===true&&d.currency==='GHS'&&d.amount_minor===200&&d.recurring===false&&d.period==='calendar_month_utc'&&d.payment_method==='mobile_money'&&!d.existing&&/^bm-momo-[0-9a-f-]{36}$/.test(d.reference)&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]{5,200}$/.test(d.url),'checkout-not-qualified');
   result.failurePhase='checkout-binding';const row=await admin.from('paystack_momo_commitments').select('user_id,mode,currency,amount_minor,catalog_plan_code,hosted_url').eq('reference',d.reference).single();need(!row.error&&row.data.user_id===owner.id&&row.data.mode==='test'&&row.data.amount_minor===200&&row.data.currency==='GHS'&&row.data.catalog_plan_code===env.BM_TEST_PLAN_CODE&&row.data.hosted_url===d.url,'checkout-binding');
   setReference(d.reference);result.checkoutInitialized=true;result.failurePhase='hosted-test-payment';phase('awaiting-hosted-test-payment');
   const pem=readFileSync('scripts/qa/ghana-actual-handoff-public.pem');need(createHash('sha256').update(pem).digest('hex')==='ef4ee680e526594609d8c107680f9895910ae0ab7432447468b5f7231e3f4d08','handoff-key');
   const encrypted=publicEncrypt({key:pem,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(d.url));writeFileSync(ready+'.tmp',encrypted,{mode:0o600});renameSync(ready+'.tmp',ready);
   // No verification calls before signed webhook receipt appears. The only
   // path inserting this test receipt is the signed, exact-reference ingress.
   let receipt;while(!signal.aborted&&!stopping){const q=await admin.from('paystack_momo_receipts').select('user_id,mode,amount_minor,currency,paid_at,period_end,revoked_at').eq('reference',d.reference).maybeSingle();need(!q.error,'receipt-read');if(q.data){receipt=q.data;break;}await delay(2000);}
   need(receipt&&receipt.user_id===owner.id&&receipt.mode==='test'&&receipt.amount_minor===200&&receipt.currency==='GHS'&&receipt.revoked_at===null&&Date.parse(receipt.period_end)>Date.parse(receipt.paid_at),'receipt-unverified');
   result.signedReceipt=true;result.failurePhase='verify-receipt';phase('signed-receipt-recorded');
   const v=await local(origin,'/api/billing/paystack/verify','POST',{reference:d.reference}),vr=await v.json();need(v.status===200&&vr.ok===true&&vr.test===true&&vr.plan==='free'&&vr.reference===d.reference,'verify-held');result.verified=true;
   const sub=await admin.from('subscriptions').select('plan,status,provider').eq('user_id',owner.id).single();need(!sub.error&&sub.data.plan==='free'&&sub.data.status==='free'&&sub.data.provider===null,'live-entitlement-not-free');result.canonicalFree=true;
   const cards=await admin.from('paystack_paid_receipts').select('*',{count:'exact',head:true});need(!cards.error&&cards.count===0,'unexpected-card-receipt');
  }});
  result.merchantDiagnostic=proof?.proof?.diagnostic??null;result.ingressDiagnostic=proof?.ingressDiagnostic??null;result.sessionDiagnostic=proof?.sessionDiagnostic??null;
  // Preserve the driver's more specific phase (e.g. checkout-admission) when set.
  if(!result.failurePhase&&result.sessionDiagnostic?.failurePhase)result.failurePhase=result.sessionDiagnostic.failurePhase;
  if(!result.failureReason&&result.sessionDiagnostic?.reason)result.failureReason=result.sessionDiagnostic.reason;
  result.endpointCleanup=proof?.proof?.cleaned===true&&proof?.proof?.priorUnchanged===true;result.fixtureCleanup=proof?.cleanup?.fixture===true&&closed;
  result.success=Boolean(result.checkoutInitialized&&result.signedReceipt&&result.verified&&result.canonicalFree&&result.endpointCleanup&&result.fixtureCleanup&&proof?.proof?.sessionCompleted===true&&proof?.cleanup?.tunnel===true&&proof?.cleanup?.proxy===true);if(result.success)result.failurePhase=null;phase(result.success?'complete':'held');
 }finally{await terminate();if(owner)try{await owner.cleanup()}catch{}}
}
main().catch(e=>{result.success=false;result.failurePhase=result.stage;const label=String(e?.message??'');result.failureReason=result.failureReason??(/^(?:credential-mode|scratch-scope|socket-check|schema-apply|fresh-owner-held|fixture-[a-z-]+|local-[a-z-]+|app-start-timeout|app-exited|approval-not-established)$/.test(label)?label:'isolated-prerequisite-failed');phase('held')}).finally(()=>{setDone();if(!result.success)process.exitCode=1});


