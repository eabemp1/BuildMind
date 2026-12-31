// Private reusable transports; import does no I/O. No credential is included.
import assert from 'node:assert/strict';
import {request as httpsRequest} from 'node:https';
import {STAGE,actors,id,validateAppOrigin} from './journey.mjs';
const maxSize=5_000_000;
export function appTransport({origin,ca,cookies}) {
 const local=validateAppOrigin(origin);assert.ok(ca&&cookies.A&&cookies.B);
 return ({who,path,method='GET',body})=>new Promise((resolve,reject)=>{
  const u=new URL(path,local);assert.equal(u.origin,local);assert.ok(['GET','POST','PATCH','DELETE'].includes(method));
  assert.ok(who===null||who==='A'||who==='B');const payload=body===undefined?undefined:JSON.stringify(body);
  let size=0;const chunks=[];const r=httpsRequest(u,{ca,family:4,method,timeout:45_000,rejectUnauthorized:true,headers:{accept:'*/*',...(who?{cookie:cookies[who]}:{}),...(payload?{'content-type':'application/json','content-length':Buffer.byteLength(payload)}:{})}},res=>{
   res.on('data',v=>{size+=v.length;if(size>maxSize)r.destroy(Error('response limit'));else chunks.push(v);});
   res.on('end',()=>{const text=Buffer.concat(chunks).toString();let json;try{json=JSON.parse(text);}catch{}resolve({status:res.statusCode,text,json,contentType:res.headers['content-type']});});
  });r.on('error',()=>reject(Error('isolated application request failed')));r.on('timeout',()=>r.destroy(Error('isolated application request timed out')));if(payload)r.write(payload);r.end();
 });
}
const specs={checkin:['today_checkin_receipts','operation_id,project_id,recommendation_id,action_identity,binding_checked'],reflection:['reflections','id,project_id,today_action,day_key'],work:['work_items','id,project_id,kind,status,note'],evidence:['experiment_evidence','id,experiment_id,kind,status,note,synthetic']};
export function inspectionTransport({stage,serviceKey,fetcher=fetch}) {
 assert.equal(stage,STAGE,'Exact staging origin required');assert.ok(typeof serviceKey==='string'&&serviceKey.length>0);
 return async(type,actor)=>{
  assert.ok(actor===actors.A||actor===actors.B,'Fixture owner only');assert.ok(Object.hasOwn(specs,type));const [table,select]=specs[type];
  const url=new URL('/rest/v1/'+table,STAGE);url.search=new URLSearchParams({select,user_id:'eq.'+actor.user,limit:'10'}).toString();assert.equal(url.origin,STAGE);
  const r=await fetcher(url,{method:'GET',redirect:'error',headers:{apikey:serviceKey,authorization:'Bearer '+serviceKey,accept:'application/json'},signal:AbortSignal.timeout(10_000)});
  if(!r.ok)throw Error('Scoped staging verification failed '+type);const a=await r.json();assert.ok(Array.isArray(a)&&a.length<10,'Unexpected fixture result shape');return a;
 };
}
// The returned authenticated client serves only its two reviewed REST probes.
// Auth-only callers retain the original Auth-only scope; reject any alternate
// origin, resource, method, project list or direct insert payload.
function allowedFixtureRest(u,init,expectedId,includeClient){
 if(!includeClient||u.origin!==STAGE)return false;
 const actor=Object.values(actors).find(a=>a.user===expectedId);
 if(!actor)return false;
 if(u.pathname==='/rest/v1/projects'&&init?.method==='GET'){
  const projects=Object.values(actors).map(a=>a.project);
  return u.searchParams.size===2&&u.searchParams.get('select')==='id'&&u.searchParams.get('id')==='in.('+projects.join(',')+')';
 }
 if(u.pathname==='/rest/v1/work_items'&&init?.method==='POST'&&expectedId===actors.A.user&&u.searchParams.size===0){
  try{const p=JSON.parse(init.body);return p&&Object.keys(p).length===6&&p.id===id(90)&&p.user_id===actor.user&&p.project_id===actor.project&&p.kind==='survey'&&p.title==='Denied fixture direct write'&&p.payload&&typeof p.payload==='object'&&!Array.isArray(p.payload)&&Object.keys(p.payload).length===0;}catch{return false;}
 }
 return false;
}
// Real GoTrue uses the actual server-issued JWT and refresh token. SSR cookies
// must be produced by the installed exact @supabase/ssr dependency; callers
// inject it to avoid hard-coded cookie encodings and chunking assumptions.
export async function loginFixture({stage,anonKey,email,password,expectedId,createServerClient,fetcher=fetch,includeClient=false}) {
 assert.equal(stage,STAGE);assert.ok([actors.A.user,actors.B.user].includes(expectedId));assert.ok(email===`founder-qa-${expectedId.slice(-12)}@fixture.invalid`);assert.ok(anonKey&&password);const jar=new Map();
 const db=createServerClient(STAGE,anonKey,{global:{fetch:async(input,init)=>{const u=new URL(typeof input==='string'?input:input.url??input.href);assert.equal(u.origin,STAGE);assert.ok(u.pathname.startsWith('/auth/v1/')||allowedFixtureRest(u,init,expectedId,includeClient),'Fixture transport scope denied');return fetcher(input,{...init,redirect:'error'});}},cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>{for(const {name,value} of values){if(value)jar.set(name,value);else jar.delete(name);}}}});
 const result=await db.auth.signInWithPassword({email,password});if(result.error||result.data.user?.id!==expectedId||!result.data.session)throw Error('Fixture login did not confirm the exact synthetic owner');
 // Some SSR versions set cookies on auth callback completion, wait for
 // getUser() to confirm the session via the hosted Auth endpoint.
 const confirm=await db.auth.getUser();if(confirm.error||confirm.data.user?.id!==expectedId)throw Error('Fixture Auth verification failed');
 const claims=await db.auth.getClaims();assert.ok(!claims.error&&claims.data?.claims?.sub===expectedId&&typeof claims.data?.claims?.session_id==='string','Fixture signed claims unavailable');
 assert.ok(jar.size>0,'No SSR session cookies produced');const cookie=[...jar].map(([name,value])=>name+'='+value).join('; ');return includeClient?{cookie,client:db,sessionId:claims.data.claims.session_id}:cookie;
}
