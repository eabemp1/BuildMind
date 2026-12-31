// Runs ONLY inside the approved disposable CI job. Reads local stack JSON
// privately, never prints fixture tokens, never opens a tunnel/provider.
import { readFileSync } from "node:fs";
import { spawn,spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { FIXTURE_MARKER } from "./ghana-local-schema.mjs";
const require=(value,label)=>{if(!value)throw Error("Local prerequisite: "+label+" not qualified");return value;};
function localUrl(raw,protocol){
 const u=new URL(raw);require(u.protocol===protocol&&u.hostname==="127.0.0.1"&&u.port,"Exact local service URL");
 return u;
}
function mask(values){for(const v of values.filter(Boolean))process.stdout.write("::add-mask::"+String(v).replace(/%/g,"%25").replace(/\r/g,"%0D").replace(/\n/g,"%0A")+"\n");}
function run(command,args,env,opts={}){
 const result=spawnSync(command,args,{env,stdio:"inherit",timeout:opts.timeout??300000});
 if(result.status!==0)throw Error("Isolated step failed: "+opts.label);
}
async function main(){
 require(process.env.GITHUB_ACTIONS==="true"&&process.env.BM_QA_APPROVED_CI===FIXTURE_MARKER,"Approved fixture-only runner");
 const [jsonFile,psql]=process.argv.slice(2);require(jsonFile&&psql,"Private fixture config and local psql");
 const raw=JSON.parse(readFileSync(jsonFile,"utf8"));
 require(raw.runtime==="native"&&raw.env,"Fresh local native stack");
 const e=raw.env,api=localUrl(e.API_URL,"http:"),db=localUrl(e.DB_URL,"postgresql:");
 require(db.username==="postgres"&&db.pathname==="/postgres"&&!db.search&&!db.hash&&!api.username&&!api.password&&api.pathname==="/","Fresh local postgres target");
 const sockets=spawnSync("ss",["-H","-ltn"],{encoding:"utf8"});require(sockets.status===0,"Loopback listener inspection");
 for(const port of [api.port,db.port]){
  const addresses=sockets.stdout.split("\n").map(line=>line.trim().split(/\s+/)[3]).filter(addr=>addr?.endsWith(":"+port));
  require(addresses.length>0&&addresses.every(addr=>addr==="127.0.0.1:"+port||addr==="[::1]:"+port),"Private API and DB listeners");
 }
 const password=decodeURIComponent(db.password);
 require(e.ANON_KEY&&e.SERVICE_ROLE_KEY&&password,"Local fixture Auth values");
 mask([e.ANON_KEY,e.SERVICE_ROLE_KEY,e.PUBLISHABLE_KEY,e.SECRET_KEY,e.DB_URL,password]);
 const bare={PATH:process.env.PATH,HOME:process.env.HOME,CI:"1",NODE_ENV:"production"};
 const target={...bare,BM_QA_ALLOW_LOCAL_SCHEMA:FIXTURE_MARKER,BM_QA_PSQL:psql,PGHOST:"127.0.0.1",PGPORT:db.port,PGDATABASE:"postgres",PGUSER:"postgres",PGPASSWORD:password};
 run(process.execPath,["scripts/qa/ghana-local-schema.mjs","--apply"],target,{label:"curated local schema",timeout:180000});
 const app="http://127.0.0.1:3017";
 const appEnv={...bare,APP_URL:app,NEXT_PUBLIC_APP_URL:app,NEXT_PUBLIC_SUPABASE_URL:api.origin,NEXT_PUBLIC_SUPABASE_ANON_KEY:e.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:e.SERVICE_ROLE_KEY,PORT:"3017",PAYSTACK_PAYMENT_PAUSED:"true",BM_JOBS:"off",GROQ_API_KEY:"fixture-no-access-not-a-key",NEXT_TELEMETRY_DISABLED:"1"};
 run(process.execPath,["node_modules/next/dist/bin/next","build"],appEnv,{label:"credential-free provider build",timeout:420000});
 // Required instrumentation sentinel matches the existing portable fixture.
 // It is not a credential. The preloaded fixture network guard rejects
 // every fetch outside exact local app and Supabase origins.
 const server=spawn(process.execPath,["--require","./scripts/qa/ghana-local-network-guard.cjs","node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","3017"],{env:appEnv,stdio:["ignore","pipe","pipe"]});
 let diagnostic="";
 const capture=(chunk)=>{const s=String(chunk);const lines=s.split("\n");for(const line of lines){
  const envMissing=line.match(/Required environment variable "([A-Z0-9_]+)" is not set/);
  if(envMissing)diagnostic="Missing mandatory runtime variable "+envMissing[1];
  if(/EADDRINUSE/.test(line))diagnostic="Local runtime port already in use";
  if(/EACCES/.test(line))diagnostic="Runtime permission unavailable";
 }};
 server.stdout.on("data",capture);server.stderr.on("data",capture);
 let running=false,lastStatus="no local response";
 try{
   for(let i=0;i<80;i++){
    if(server.exitCode!==null)break;
    try{const r=await fetch(app+"/api/billing/status",{signal:AbortSignal.timeout(3000)});lastStatus=String(r.status);if(r.status===200){running=true;break;}}catch{}
    await delay(1000);
   }
   if(!running)console.error("Local startup held: status "+lastStatus+", exit code "+String(server.exitCode)+(diagnostic?", "+diagnostic:""));
   require(running,"Actual local app status route");
   const smokeEnv={...bare,BM_QA_ALLOW_LOCAL_AUTH:FIXTURE_MARKER,BM_QA_SUPABASE_URL:api.origin,BM_QA_APP_URL:app,BM_QA_LOCAL_ANON_KEY:e.ANON_KEY,BM_QA_LOCAL_SERVICE_ROLE_KEY:e.SERVICE_ROLE_KEY};
   run(process.execPath,["scripts/qa/ghana-local-auth-smoke.mjs"],smokeEnv,{label:"real authenticated route smoke",timeout:180000});
 }finally{server.kill("SIGTERM");}
}
main().catch(e=>{console.error("Local-only CI held: "+(e.message?.startsWith("Isolated step failed")||e.message?.startsWith("Local prerequisite:")?e.message:"prerequisite/fixture failed"));process.exitCode=1;});
