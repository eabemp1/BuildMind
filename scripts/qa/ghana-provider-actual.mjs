import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {approval} from './ghana-provider-preflight.mjs';
import {runPreparedSession} from './ghana-provider-session.mjs';
import {validateLocalStack,createFreshOwner,buildEnvironment,runtimeEnvironment} from './ghana-provider-fixture-binding.mjs';
import {FIXTURE_MARKER} from './ghana-local-schema.mjs';
const need=(x,label)=>{if(!x)throw Error(label);return x};
const p=path.resolve(process.argv[2]??'');const config=path.join(p,'start.json'),done=path.join(p,'result.json');
const appPort=3017,app='http://127.0.0.1:'+appPort,env={...process.env,PAYSTACK_PROVIDER_MODE:'test',PAYSTACK_SECRET_KEY:process.env.PAYSTACK_TEST_KEY,BM_QA_LEGACY_SIGNATURE:'1',BM_TEST_PLAN_CODE:'PLN_qfvtr25djo7sobv',BM_TEST_AMOUNT_MINOR:'200'};
const result={stage:'start',failurePhase:null,failureReason:null,merchantDiagnostic:null,ingressDiagnostic:null,diagnosticOnly:true,signedPing:false,endpointCleanup:false,fixtureCleanup:false,success:false};
function phase(s){result.stage=s;console.log('Ghana Test-only phase: '+s)}
function setDone(){writeFileSync(done+'.tmp',JSON.stringify(result),{mode:0o600});renameSync(done+'.tmp',done);console.log(JSON.stringify(result));}
let owner,server,closed=false;
const terminate=async()=>{if(!server)return;const s=server;server=null;s.kill('SIGTERM');await Promise.race([new Promise(r=>s.once('exit',r)),delay(3000)]);if(s.exitCode===null&&s.signalCode===null)s.kill('SIGKILL');};
let stopping=false;
process.once('SIGTERM',()=>{stopping=true;void terminate()});
async function main(){
 approval(env);need(env.BM_DIAGNOSTIC_ONLY==='1'&&env.PAYSTACK_TEST_KEY?.startsWith('sk_test_')&&env.BM_INSTRUMENT==='momo'&&!env.PAYSTACK_WEBHOOK_SIGNING_SECRET,'credential-mode');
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
 async function start(origin,kind){need(kind==='paused','diagnostic-only-paused');await terminate();const appEnv=runtimeEnvironment({env,stack,origin,port:appPort,home:bare.HOME,path:bare.PATH,owner:owner.id,phase:kind,signedPing:kind==='admitted'});server=spawn(process.execPath,['--require','./scripts/qa/ghana-provider-egress.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(appPort)],{env:appEnv,stdio:'ignore'});for(let i=0;i<60;i++){if(server.exitCode!==null)throw Error('app-exited');try{const r=await fetch(app+'/api/billing/status',{signal:AbortSignal.timeout(1000)});if(r.status===200)return}catch{}await delay(1000)}throw Error('app-start-timeout')}
 let proof;
 try{
  proof=await runPreparedSession({env,appPort,bin:path.join(p,'bin','cloudflared'),cwd:p,legacyConfirmed:true,fixture,session:async()=>{
   // Diagnostic only: no admitted runtime, checkout, verification or receipt writes.
   phase('signed-ping-passed');

  }});
  result.merchantDiagnostic=proof?.proof?.diagnostic??null;result.ingressDiagnostic=proof?.ingressDiagnostic??null;
  result.endpointCleanup=proof?.proof?.cleaned===true&&proof?.proof?.priorUnchanged===true;result.fixtureCleanup=proof?.cleanup?.fixture===true&&closed;
  result.signedPing=proof?.proof?.ping===true;
  result.success=Boolean(result.signedPing&&result.endpointCleanup&&result.fixtureCleanup&&proof?.proof?.sessionCompleted===true&&proof?.cleanup?.tunnel===true&&proof?.cleanup?.proxy===true);phase(result.success?'complete':'held');
 }finally{await terminate();if(owner)try{await owner.cleanup()}catch{}}
}
main().catch(e=>{result.success=false;result.failurePhase=result.stage;const label=String(e?.message??'');result.failureReason=result.failureReason??(/^(?:credential-mode|scratch-scope|socket-check|schema-apply|fresh-owner-held|fixture-[a-z-]+|local-[a-z-]+|app-start-timeout|app-exited|approval-not-established)$/.test(label)?label:'isolated-prerequisite-failed');phase('held')}).finally(()=>{setDone();if(!result.success)process.exitCode=1});
