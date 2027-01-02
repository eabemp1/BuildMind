// QA-only synthetic ingress, never import merchant/actual checkout orchestration.
import assert from "node:assert/strict";
import {createServer, request} from "node:http";
import {createHmac,randomBytes} from "node:crypto";
import {spawn} from "node:child_process";
import {connect} from "node:net";
import {setTimeout as delay} from "node:timers/promises";
import {createRestrictedProxy,startQuickTunnel,modernSignature} from "./ghana-provider-tunnel.mjs";
import {WEBHOOK,exactOrigin} from "./ghana-provider-preflight.mjs";
import {pathToFileURL} from "node:url";

export const BRANCH="test/ghana-current-reconciled-20270102";
export function fixtureEnv(){
 // Construct an isolated test-double approval for the existing helper. This is
 // never passed to merchant/session/actual runners. No real environment inherited.
 return {GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:"eabemp1/BuildMind",GITHUB_REF_NAME:"test/ghana-paystack-provider-preparation-20270101",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_RUN_ID:"1",GITHUB_RUN_ATTEMPT:"1",BM_PAYSTACK_TEST_APPROVED:"1",BM_CONFIRMATION:"GHANA TEST ONLY NO REAL MONEY",BM_INSTRUMENT:"momo",BM_EXPECTED_ENDPOINTS_SHA256:"4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",PAYSTACK_PROVIDER_MODE:"test",PAYSTACK_WEBHOOK_SIGNING_SECRET:"whsec_"+randomBytes(24).toString("hex")};
}
export function assertInfraJob(env){
 assert.equal(env.BM_QA_INFRA_ONLY,"1");assert.equal(env.GITHUB_REPOSITORY,"eabemp1/BuildMind");
 assert.equal(env.GITHUB_REF_NAME,BRANCH);assert.equal(env.GITHUB_EVENT_NAME,"push");assert.equal(env.GITHUB_RUN_ATTEMPT,"1");
 // No real provider secrets or merchant approval variables are accepted.
 for(const key of ["PAYSTACK_TEST_KEY","PAYSTACK_SECRET_KEY","PAYSTACK_WEBHOOK_SIGNING_SECRET","PAYSTACK_WEBHOOK_SECRET","POLAR_ACCESS_TOKEN","POLAR_SANDBOX_ACCESS_TOKEN","BM_PAYSTACK_TEST_APPROVED","BM_EXPECTED_SHA","SUPABASE_ACCESS_TOKEN","SUPABASE_SERVICE_ROLE_KEY","OPENAI_API_KEY","GROQ_API_KEY"])assert.ok(!env[key],"unexpected credential/merchant approval");
}
export function signedPing(marker,secret){
 const body=JSON.stringify({event:"ping",data:{marker}}),t=Math.floor(Date.now()/1000);
 const signature="t="+t+",v1=whk_fixture:"+createHmac("sha512",secret).update(t+".").update(body).digest("hex");
 return {body,signature};
}
const listening=port=>new Promise(resolve=>{const s=connect({host:"127.0.0.1",port});const done=v=>{s.destroy();resolve(v)};s.on("connect",()=>done(true));s.on("error",()=>done(false));s.setTimeout(500,()=>done(true));});
async function closedPort(port){for(let i=0;i<20;i++){if(!await listening(port))return true;await delay(100)}return false;}
export async function localRequest(port,host,path,method="GET",body="",signature){
 const headers={host,"content-type":"application/json","content-length":Buffer.byteLength(body)};if(signature)headers["paystack-signature"]=signature;
 return new Promise((resolve,reject)=>{const r=request({hostname:"127.0.0.1",port,path,method,headers,timeout:4000},res=>{let bytes=0;res.on("data",b=>{bytes+=b.length;if(bytes>4096)r.destroy()});res.on("end",()=>resolve(res.statusCode));res.on("error",reject)});r.on("error",reject);r.on("timeout",()=>r.destroy());r.end(body);});
}
async function externalRequest(origin,path,method="GET",body="",signature){
 exactOrigin(origin);
 const headers={"content-type":"application/json"};if(signature)headers["paystack-signature"]=signature;
 const res=await fetch(origin+path,{method,headers,...(method==="POST"?{body}:{}),redirect:"error",signal:AbortSignal.timeout(4000)});
 await res.body?.cancel();return res.status;
}
const allowed=new Set(["tunnel-config-invalid","cloudflared-checksum-mismatch","tunnel-binary-read-failed","tunnel-start-failed","tunnel-exited","tunnel-origin-timeout","tunnel-log-invalid"]);
export async function ingressPreflight({bin,cwd,external=false,makeTunnel,start=startQuickTunnel,sendExternal=externalRequest}={}){
 const env=fixtureEnv(),secret=env.PAYSTACK_WEBHOOK_SIGNING_SECRET,marker=randomBytes(24).toString("hex"),ping=signedPing(marker,secret);
 let proxy,tunnel,upstreamPort,proxyPort,child,phase="local-listener",upstreamHits=0,passed=false;
 const milestones=[],sockets=new Set();
 // The only upstream is this synthetic single-purpose ping listener. No app,
 // auth, DB, user content, provider API or mutating route is ever exposed.
 const upstream=createServer(async(req,res)=>{
   const stop=n=>{res.writeHead(n,{"Cache-Control":"no-store"});res.end()};
   if(req.method!=="POST"||req.url!==WEBHOOK)return stop(404);
   let n=0;const chunks=[];try{for await(const b of req){n+=b.length;if(n>4096){req.destroy();return}chunks.push(b)}const raw=Buffer.concat(chunks);
    if(!modernSignature(raw,req.headers["paystack-signature"],secret))return stop(401);
    const x=JSON.parse(raw.toString());if(x?.event!=="ping"||x?.data?.marker!==marker||upstreamHits!==0)return stop(404);
    upstreamHits++;return stop(200);
   }catch{return stop(400)}
 });
 upstream.on("connection",s=>{sockets.add(s);s.once("close",()=>sockets.delete(s))});
 try{
  await new Promise((resolve,reject)=>{upstream.once("error",reject);upstream.listen(0,"127.0.0.1",resolve)});
  upstreamPort=upstream.address().port;milestones.push("local-listener");
  phase="proxy-start";proxy=await createRestrictedProxy({env,appPort:upstreamPort});proxyPort=proxy.port;milestones.push(phase);
  phase="tunnel-start";
  tunnel=external?await start({env,bin,cwd,port:proxyPort,spawnFn:(...args)=>{child=spawn(...args);return child}}):await makeTunnel({port:proxyPort});
  milestones.push(phase);phase="origin-bind";const origin=exactOrigin(tunnel.origin);proxy.setOrigin(origin);milestones.push(phase);
  const send=external?(...a)=>sendExternal(origin,...a):(...a)=>localRequest(proxyPort,new URL(origin).host,...a);
  // An advertised hostname is not proof of reachability. Only a denial
  // observed by our exact proxy proves the remote request reached the listener.
  // Poll only unsigned inert ping, never retry a signed request.
  phase="https-liveness";const until=Date.now()+30000;let live=false;
  do{const before=proxy.diagnostic().unauthenticated;
    try{const status=await send(WEBHOOK,"POST",ping.body);if(status===401&&proxy.diagnostic().unauthenticated===before+1){live=true;break}}catch{}
    await delay(500);
  }while(Date.now()<until);
  assert.ok(live,"ingress-not-live");milestones.push(phase);
  phase="deny-probes";assert.equal(await send("/"),404);assert.equal(await send("/upgrade"),404);
  assert.equal(await send("/api/billing/checkout","POST","{}"),404);
  assert.equal(await send("/api/billing/paystack/verify","POST","{}"),404);
  assert.equal(await send(WEBHOOK,"POST",ping.body,ping.signature.replace(/.$/,(x)=>x==="0"?"1":"0")),401);
  assert.equal(upstreamHits,0);milestones.push(phase);
  phase="signed-ping";assert.equal(await send(WEBHOOK,"POST",ping.body,ping.signature),200);
  const d=proxy.diagnostic();assert.equal(upstreamHits,1);assert.equal(d.authenticatedPing,1);assert.equal(d.upstreamPing200,1);
  assert.equal(d.wrongHost,0);assert.equal(d.upstreamPingError,0);assert.equal(d.upstreamPingNon200,0);milestones.push(phase);passed=true;
 }catch(e){
  return {success:false,phase,reason:allowed.has(e?.message)?e.message:"bounded-check-failed",milestones,cleanup:await cleanup()};
 }
 return {success:passed,phase:"complete",milestones,cleanup:await cleanup()};
 async function cleanup(){
  let tunnelClosed=true,proxyClosed=true,upstreamClosed=true;
  try{if(tunnel)await tunnel.close()}catch{tunnelClosed=false}
  if(child){
   if(child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");
   for(let i=0;i<20&&child.exitCode===null&&child.signalCode===null;i++)await delay(100);
   if(child.exitCode===null&&child.signalCode===null)tunnelClosed=false;
  }
  try{if(proxy){proxy.freeze();await proxy.close();proxyClosed=await closedPort(proxyPort)}}catch{proxyClosed=false}
  try{for(const s of sockets)s.destroy();if(upstream.listening)await new Promise(resolve=>upstream.close(resolve));if(upstreamPort)upstreamClosed=await closedPort(upstreamPort)}catch{upstreamClosed=false}
  return {tunnelClosed,proxyClosed,upstreamClosed};
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{assertInfraJob(process.env);
  const result=await ingressPreflight({external:true,bin:process.argv[2],cwd:process.argv[3]});
  console.log(JSON.stringify(result));if(!result.success||Object.values(result.cleanup).some(v=>!v))process.exitCode=1;
 }catch{console.log(JSON.stringify({success:false,phase:"job-scope",reason:"bounded-check-failed"}));process.exitCode=1}
}
