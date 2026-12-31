import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { generateKeyPair, SignJWT, jwtVerify, exportJWK } from 'jose';
import { chromium } from 'playwright';
const app='http://localhost:39444', db='https://localhost:39443';
const dir=await mkdtemp(join(tmpdir(),'bm-admin-metrics-'));
const cert=join(dir,'cert.pem'), key=join(dir,'key.pem');
const A=randomUUID(), B=randomUUID(), C=randomUUID(), P=randomUUID(), M=randomUUID();
const now=new Date(), midnight=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()));
const yesterday=new Date(midnight.getTime()-1000).toISOString(), today=midnight.toISOString();
const user=(id,created_at=today)=>({id, aud:'authenticated', role:'authenticated', email:id+'@fixture.invalid', created_at, is_anonymous:false,user_metadata:{is_admin:true,plan:'builder'},app_metadata:{provider:'email'}});
const accounts=[user(A,yesterday),user(B),user(C)];
const row=()=>randomUUID();
const fixtures={
 founder_context:[{id:row(),user_id:B,last_active:null}],
 projects:[{id:P,user_id:B,created_at:today}],
 milestones:[{id:M,project_id:P}],
 tasks:[{id:row(),milestone_id:M,is_completed:true,updated_at:today,created_at:today}],
 reflections:[{id:row(),user_id:B,outcome:'completed',created_at:today}],
 reflexion_learning_log:[{id:row(),user_id:B,outcome:'completed',outcome_recorded_at:today}],
 subscriptions:[{id:row(),user_id:B,plan:'builder'}],
};
let mode='good', reads=0, unexpected=0, child, browser, server, output='';
const certResult=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',key,'-out',cert],{stdio:'ignore'});
assert.equal(certResult.status,0);
const kp=await generateKeyPair('ES256',{extractable:true});
const jwk={...await exportJWK(kp.publicKey),kid:'synthetic-auth',alg:'ES256',use:'sig'};
const token=async id => await new SignJWT({role:'authenticated',session_id:randomUUID(),is_anonymous:false}).setProtectedHeader({alg:'ES256',kid:jwk.kid}).setIssuer(db+'/auth/v1').setAudience('authenticated').setSubject(id).setIssuedAt().setExpirationTime('1h').sign(kp.privateKey);
const cookie=async id=>{const access_token=await token(id);return 'base64-'+Buffer.from(JSON.stringify({access_token,refresh_token:'fixture-no-refresh',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user:user(id)})).toString('base64url')};
const send=(res,status,data,headers={})=>{res.writeHead(status,{'content-type':'application/json',...headers});res.end(JSON.stringify(data))};
try {
 server=createServer({key:await readFile(key),cert:await readFile(cert)},async(req,res)=>{
  try {
   const u=new URL(req.url,db);
   assert.equal(req.method,'GET');
   if(u.pathname==='/auth/v1/.well-known/jwks.json')return send(res,200,{keys:[jwk]});
   if(u.pathname==='/auth/v1/user'){
    const jwt=req.headers.authorization?.replace(/^Bearer /,'');
    const claims=(await jwtVerify(jwt,kp.publicKey,{issuer:db+'/auth/v1',audience:'authenticated'})).payload;
    assert.ok([A,B,C].includes(claims.sub));return send(res,200,user(claims.sub));
   }
   assert.equal(req.headers.authorization,'Bearer fixture-service');
   if(u.pathname==='/rest/v1/profiles') {
    assert.equal(u.searchParams.get('select'),'is_admin');
    return send(res,200,[{is_admin:u.searchParams.get('id')==='eq.'+A}]);
   }
   if(u.pathname==='/auth/v1/admin/users'){
    reads++;
    const page=Number(u.searchParams.get('page'));
    return send(res,200,{users:page===1?(mode==='empty'?[]:accounts):[],aud:'authenticated'});
   }
   if(u.pathname.startsWith('/rest/v1/')){
    reads++;
    const table=u.pathname.split('/').at(-1);
    assert.ok(Object.hasOwn(fixtures,table));
    assert.equal(u.searchParams.get('order'),'id.asc');
    assert.match(req.headers.prefer??'',/count=exact/);
    if(mode==='bad'&&table==='tasks')return send(res,500,{message:'SYNTHETIC_PRIVATE_BACKEND_DETAIL'});
    const data=mode==='empty'?[]:fixtures[table], header=data.length?'0-'+(data.length-1)+'/'+data.length:'*/0';
    return send(res,200,data,{'content-range':header});
   }
   throw Error('fixture unexpected path');
  } catch { unexpected++; send(res,400,{message:'synthetic fixture denied'}); }
 });
 await new Promise((r,j)=>server.listen(39443,'127.0.0.1',r).once('error',j));
 const guard=join(dir,'egress.cjs');
 await writeFile(guard,"const old=global.fetch;global.fetch=function(input,...opts){const u=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(!['localhost','127.0.0.1','::1'].includes(u.hostname))throw new Error('FIXTURE_EGRESS_DENIED');return old(input,...opts)};");
 child=spawn(process.execPath,['-r',guard,'node_modules/next/dist/bin/next','start','-p','39444','-H','127.0.0.1'],{env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',NODE_EXTRA_CA_CERTS:cert,NEXT_PUBLIC_APP_URL:app,NEXT_PUBLIC_SUPABASE_URL:db,NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture-public',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',GROQ_API_KEY:'fixture-no-provider'},stdio:['ignore','pipe','pipe']});
 for(const stream of [child.stdout,child.stderr])stream.on('data',v=>{output+=v.toString()});
 for(let i=0;i<90;i++){try{if((await fetch(app+'/auth/login')).ok)break}catch{};if(child.exitCode!==null||i===89)throw Error('fixture Next startup failure');await new Promise(r=>setTimeout(r,1000))}
 const av=await cookie(A), bv=await cookie(B);
 async function req(v){const headers=v?{cookie:'sb-localhost-auth-token='+v}:{};return fetch(app+'/api/system/growth-metrics',{headers,redirect:'manual'})}
 assert.equal((await req()).status,401);assert.equal(reads,0);
 assert.equal((await req(bv)).status,403);assert.equal(reads,0);
 console.log('PASS actual anonymous 401 and metadata-forged/nonadmin 403; no metric source accesses');
 const data=await (await req(av)).json();
 assert.equal(data.ok,true); assert.equal(data.data.acquisition.registeredAccountsToday,2);
 assert.equal(data.data.acquisition.builderSubscriptionAccounts,1);
 assert.equal(data.data.acquisition.genuineNewUsersToday,null); assert.equal(data.data.acquisition.firstVerifiedLivePayersThisWeek,null);
 assert.equal(data.data.conversion.paidActivatedUsers,null);assert.equal(data.data.weeklyActive.founders,1);
 assert.equal(data.data.executionBehavior.completedTasks,1);assert.equal(data.data.executionBehavior.completedReflexionActions,1);
 assert.equal(data.data.acquisition.dayStart,today);
 assert.equal(data.data.acquisition.weekStart,new Date(midnight.getTime()-((midnight.getUTCDay()+6)%7)*86400000).toISOString());
 console.log('PASS actual route: synthetic registration/Builder/source indicators only; verified users/payers/activation null; Accra day/week');
 mode='empty';const empty=await(await req(av)).json();assert.equal(empty.ok,true);assert.equal(empty.data.acquisition.registeredAccountsToday,0);assert.equal(empty.data.acquisition.firstVerifiedLivePayersThisWeek,null);
 console.log('PASS actual route: proven diagnostic zero distinct from unknown');
 mode='bad';const bad=await req(av);assert.equal(bad.status,503);assert.deepEqual(await bad.json(),{ok:false,error:'Growth metrics unavailable: source data could not be read completely.'});
 console.log('PASS actual route: source failure 503 with no private diagnostic');
 mode='good';
 const chrome=process.env.QA_CHROME||'/usr/bin/google-chrome';
 browser=await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});
 const ctx=await browser.newContext(); await ctx.addCookies([{name:'sb-localhost-auth-token',value:av,url:app},{name:'bm_onb',value:A,url:app}]);
 await ctx.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==app){await route.abort();return}
  if(u.pathname.startsWith('/api/')&&u.pathname!=='/api/system/growth-metrics'){await route.fulfill({status:503,contentType:'application/json',body:'{"error":"Unrelated dashboard fixture omitted"}'});return}
  await route.continue();
 });
 const page=await ctx.newPage(); await page.goto(app+'/admin',{waitUntil:'domcontentloaded'});
 const nav=page.getByRole('button',{name:'Growth',exact:true});await nav.click();
 await page.getByText('New auth accounts today (all types)',{exact:true}).waitFor({timeout:30000});
 assert.ok(await page.getByText('Builder subscription markers',{exact:true}).isVisible());
 assert.ok(await page.getByText('First verified live payers this week',{exact:true}).isVisible());
 assert.ok(await page.getByText('Unavailable',{exact:true}).count()>=3);
 mode='bad';
 await page.getByRole('button',{name:'Refresh',exact:true}).last().click();
 await page.getByText('No counts are shown until the source is available.',{exact:false}).waitFor({timeout:30000});
 assert.equal(await page.getByText('New auth accounts today (all types)',{exact:true}).count(),0);
 assert.equal(await page.getByText('Builder subscription markers',{exact:true}).count(),0);
 console.log('PASS actual Admin Growth UI: unknown evidence is visible, failed refresh clears prior counts');
 assert.equal(unexpected,0);assert.ok(!output.includes('FIXTURE_EGRESS_DENIED'));
 console.log('PASS bounded loopback-only synthetic fixture; no provider calls or real database');
} finally {
 await browser?.close();
 child?.kill('SIGTERM');
 server?.closeAllConnections();if(server)await new Promise(r=>server.close(r));
 await rm(dir,{recursive:true,force:true});
}
