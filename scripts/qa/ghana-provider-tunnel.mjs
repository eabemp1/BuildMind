// Restricted test ingress; not invoked by the held workflow.
import {createHmac,timingSafeEqual,createHash,randomBytes} from 'node:crypto';
import {createServer,request as localRequest} from 'node:http';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {approval,exactOrigin,guardedRoute,WEBHOOK} from './ghana-provider-preflight.mjs';
const MAX=128*1024, PIN='758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2';
export function modernSignature(raw,header,secret,now=Math.floor(Date.now()/1000)){
 if(!Buffer.isBuffer(raw)||raw.length>MAX||typeof header!=='string'||header.length>4096||typeof secret!=='string'||!/^whsec_[A-Za-z0-9_-]{12,}$/.test(secret))return false;
 let t=null,entries=[];
 for(const field of header.split(',')){
  const i=field.indexOf('=');if(i<0)continue;const k=field.slice(0,i).trim(),v=field.slice(i+1).trim();
  if(k==='t'){if(t!==null||!/^[0-9]{1,12}$/.test(v))return false;t=v;}
  if(k==='v1'){const m=/^whk_[A-Za-z0-9_-]+:([0-9a-f]{128})$/.exec(v);if(m)entries.push(m[1]);}
 }
 if(t===null||Math.abs(now-Number(t))>300||!entries.length)return false;
 const expected=createHmac('sha512',secret).update(t+'.').update(raw).digest();
 return entries.some(h=>timingSafeEqual(expected,Buffer.from(h,'hex')));
}
// The actual Ghana merchant dashboard exposes only the legacy Test HMAC key.
// In the isolated legacy test branch ONLY, accept its documented header when
// the preferred header is completely absent. Never fall back from bad modern data.
export function legacySignature(raw,header,key){return Buffer.isBuffer(raw)&&raw.length<=MAX&&typeof header==='string'&&/^[0-9a-f]{128}$/.test(header)&&/^sk_test_[A-Za-z0-9_-]{12,}$/.test(key??'')&&timingSafeEqual(createHmac('sha512',key).update(raw).digest(),Buffer.from(header,'hex'));}
// Reject duplicate security-sensitive headers rather than relying on Node normalization.
function single(raw,name){const items=[];for(let i=0;i<raw.length;i+=2)if(raw[i].toLowerCase()===name)items.push(raw[i+1]);return items.length>1?null:items[0];}
function qaCookie(cookie){if(typeof cookie!=='string')return undefined;const values=cookie.split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-bmghanaqa=')).map(s=>s.slice(17));return values.length===1?values[0]:undefined;}
export function routeDecision({origin,method,target,rawHeaders,body,secret,guardToken,reference,legacyKey}){
 if(!origin||typeof target!=='string'||target.length>2048||!target.startsWith('/')||target.startsWith('//')||/[\\%#\x00-\x20]/.test(target))return {kind:'deny'};
 const [path,query,...rest]=target.split('?');
 if(rest.length||query!==undefined&&(path!=='/upgrade'||method!=='GET'||!/^reference=[A-Za-z0-9_-]{1,128}(?:&trxref=[A-Za-z0-9_-]{1,128})?$|^trxref=[A-Za-z0-9_-]{1,128}(?:&reference=[A-Za-z0-9_-]{1,128})?$/.test(query)))return {kind:'deny'};
 const host=single(rawHeaders,'host'),requestOrigin=single(rawHeaders,'origin'),cookie=single(rawHeaders,'cookie');
 if(host===null||requestOrigin===null||cookie===null)return {kind:'deny'};
 const decision=guardedRoute({origin,host,requestOrigin,method,path,qaCookie:qaCookie(cookie),guardToken});
 if(decision==='qa-only')return legacyKey?{kind:'deny'}:{kind:'qa',cookie,path:target};
 if(decision!=='signed-webhook-only')return {kind:'deny'};
 const modern=single(rawHeaders,'paystack-signature'),legacy=single(rawHeaders,'x-paystack-signature');
 if(modern===null||legacy===null)return {kind:'unauthenticated'};
 const legacyMode=modern===undefined&&!!legacyKey;
 if(!(legacyMode?legacySignature(body,legacy,legacyKey):modernSignature(body,modern,secret)))return {kind:'unauthenticated'};
 const sig=legacyMode?legacy:modern,signatureHeader=legacyMode?'x-paystack-signature':'paystack-signature';
 let e;try{e=JSON.parse(body.toString('utf8'));}catch{return {kind:'deny'};}
 if(e?.event==='ping')return {kind:'ping',sig,path,signatureHeader};
 // Merchant events are integration-wide. Ignore unrelated signed TEST events at
 // the proxy without forwarding or storing their data. Only one committed ref.
 const r=e?.data?.reference??e?.data?.transaction?.reference;
 if(e?.data?.domain!=='test'||!reference||r!==reference||!['charge.success','invoice.update'].includes(e.event))return {kind:'ignore'};
 return {kind:'receipt',sig,path,signatureHeader};
}
export async function createRestrictedProxy({env,appPort,guardToken=randomBytes(32).toString('hex'),serverFactory=createServer,forward=localRequest}){
 approval(env);
 const legacyKey=env.GITHUB_REF_NAME==='test/ghana-paystack-actual-20270101'&&env.BM_QA_LEGACY_SIGNATURE==='1'&&/^sk_test_[A-Za-z0-9_-]{12,}$/.test(env.PAYSTACK_SECRET_KEY??'')&&!env.PAYSTACK_WEBHOOK_SIGNING_SECRET?env.PAYSTACK_SECRET_KEY:undefined;
 if(env.PAYSTACK_PROVIDER_MODE!=='test'||(!legacyKey&&!/^whsec_[A-Za-z0-9_-]{12,}$/.test(env.PAYSTACK_WEBHOOK_SIGNING_SECRET??''))||!Number.isInteger(appPort)||appPort<1024||appPort>65535||!/^[a-f0-9]{64}$/.test(guardToken))throw Error('proxy-test-config-invalid');
 let origin=null,ref=null,pings=0;const sockets=new Set();
 const counts={exactWebhookRequests:0,wrongHost:0,modernPresent:0,legacyPresent:0,duplicateSignature:0,unauthenticated:0,authenticatedPing:0,upstreamPing200:0,upstreamPingNon200:0,upstreamPingError:0};
 const inc=k=>{counts[k]=Math.min(1000,counts[k]+1);};
 const server=serverFactory(async(req,res)=>{
  const stop=(status)=>{if(!res.headersSent)res.writeHead(status,{'Cache-Control':'no-store'});res.end();};
  try{
   let bytes=0,chunks=[];
   for await(const chunk of req){bytes+=chunk.length;if(bytes>MAX){stop(413);req.destroy();return;}chunks.push(chunk);}
   const body=Buffer.concat(chunks);
   const exactWebhook=req.method==='POST'&&req.url===WEBHOOK;
   if(exactWebhook){inc('exactWebhookRequests');if(!origin||single(req.rawHeaders,'host')!==new URL(origin).host)inc('wrongHost');const a=single(req.rawHeaders,'paystack-signature'),b=single(req.rawHeaders,'x-paystack-signature');if(a!==undefined)inc('modernPresent');if(b!==undefined)inc('legacyPresent');if(a===null||b===null)inc('duplicateSignature');}
   const d=routeDecision({origin,method:req.method,target:req.url,rawHeaders:req.rawHeaders,body,secret:env.PAYSTACK_WEBHOOK_SIGNING_SECRET,guardToken,reference:ref,legacyKey});
   if(exactWebhook&&d.kind==='unauthenticated')inc('unauthenticated');if(d.kind==='ping')inc('authenticatedPing');
   if(d.kind==='deny'||d.kind==='unauthenticated'){stop(d.kind==='deny'?404:401);return;}
   if(d.kind==='ignore'){stop(200);return;}
   const host=new URL(origin).host;
   const headers={host,'x-forwarded-host':host,'x-forwarded-proto':'https','content-length':String(body.length)};
   if(d.kind==='qa'){headers.cookie=d.cookie.split(';').map(x=>x.trim()).filter(x=>!x.startsWith('__Host-bmghanaqa=')).join('; ');if(req.method==='POST')headers.origin=origin;}
   else headers[d.signatureHeader]=d.sig;
   if(req.method==='POST')headers['content-type']='application/json';
   const upstream=forward({hostname:'127.0.0.1',port:appPort,path:d.path,method:req.method,headers,timeout:10000},r=>{
    if(d.kind==='ping'){if(r.statusCode===200){pings++;inc('upstreamPing200');}else inc('upstreamPingNon200');}
    // No redirects, raw Set-Cookie, or unexpected upstream headers forwarded.
    if(r.statusCode>=300&&r.statusCode<400){r.resume();stop(502);return;}
    res.writeHead(r.statusCode??502,{'content-type':r.headers['content-type']??'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    r.pipe(res);
   });
   upstream.once('error',()=>{if(d.kind==='ping')inc('upstreamPingError');stop(502);});upstream.once('timeout',()=>upstream.destroy());upstream.end(body);
  }catch{stop(502);}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;
 server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return Object.freeze({
  port:server.address().port,guardToken,
  setOrigin(v){if(origin)throw Error('origin-already-set');origin=exactOrigin(v);},
  setReference(v){if(ref||!/^bm-(?:momo-)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v))throw Error('reference-invalid-or-already-set');ref=v;},
  async observePing(send){const before=pings;await send();return pings===before+1;},
  diagnostic(){return Object.freeze({...counts});},
  freeze(){origin=null;ref=null;for(const s of sockets)s.destroy();},
  async close(){origin=null;ref=null;for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve));}
 });
}
export function tunnelOriginFromLog(s){
 const matches=[...new Set(String(s).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?![.a-zA-Z0-9_-])/g)??[])];
 if(matches.length!==1)return null;return exactOrigin(matches[0]);
}
// Await only the exact quick-tunnel origin from the pinned process. The two
// output streams have independent partial lines; interleaving must never
// corrupt a hostname or accidentally synthesize one across stream boundaries.
// Consume/discard later output to keep pipes drained, never log it.
export function waitForQuickTunnelOrigin(child,timeoutMs=25000){
 return new Promise((resolve,reject)=>{
  let settled=false;
  const buffers={stdout:'',stderr:''};
  const finish=(error,value)=>{
   if(settled)return;settled=true;clearTimeout(timer);buffers.stdout='';buffers.stderr='';
   if(error)reject(Error(error));else resolve(value);
  };
  const timer=setTimeout(()=>finish('tunnel-origin-timeout'),timeoutMs);
  const line=value=>{
   if(settled)return;
   try{const origin=tunnelOriginFromLog(value);if(origin)finish(null,origin);}
   catch{finish('tunnel-log-invalid');}
  };
  const scan=side=>chunk=>{
   if(settled)return;
   try{
    const parts=(buffers[side]+chunk.toString()).slice(-32768).split('\n');
    buffers[side]=parts.pop()??'';
    for(const item of parts)line(item);
   }catch{finish('tunnel-log-invalid');}
  };
  child.once('exit',()=>finish('tunnel-exited'));
  child.once('error',()=>finish('tunnel-start-failed'));
  child.stdout.on('data',scan('stdout'));child.stderr.on('data',scan('stderr'));
  // A final unterminated line is only considered once its own stream ends.
  child.stdout.once('end',()=>line(buffers.stdout));child.stderr.once('end',()=>line(buffers.stderr));
 });
}
// Read/hash pinned executable before spawn; no secret environment, private cwd,
// no configuration inherited. Caller must close on every exit path.
export async function startQuickTunnel({env,bin,cwd,port,spawnFn=spawn,read=readFile}){
 approval(env);
 if(env.PAYSTACK_PROVIDER_MODE!=='test'||!Number.isInteger(port)||port<1024||port>65535||typeof bin!=='string'||!bin.startsWith('/')||typeof cwd!=='string'||!cwd.startsWith('/'))throw Error('tunnel-config-invalid');
 let digest;
 try{digest=createHash('sha256').update(await read(bin)).digest('hex');}
 catch{throw Error('tunnel-binary-read-failed');}
 if(digest!==PIN)throw Error('cloudflared-checksum-mismatch');
 let child;
 try{child=spawnFn(bin,['tunnel','--no-autoupdate','--url','http://127.0.0.1:'+port],{cwd,env:{PATH:'/usr/bin:/bin',HOME:cwd},stdio:['ignore','pipe','pipe']});}
 catch{throw Error('tunnel-start-failed');}
 let ended=false;child.once('exit',()=>{ended=true;});
 const close=async()=>{if(ended)return;child.kill('SIGTERM');await new Promise(resolve=>{const timer=setTimeout(()=>{if(!ended)child.kill('SIGKILL');resolve();},2000);child.once('exit',()=>{clearTimeout(timer);resolve();});});};
 try{
  const origin=await waitForQuickTunnelOrigin(child);
  if(ended)throw Error('tunnel-exited');
  return Object.freeze({origin,close});
 }catch(e){await close();throw e;}
}

// Before a temporary merchant endpoint can be created, prove this exact public
// origin reaches this exact proxy. No credentials, cookies, provider API or
// signed event. Only inert unsigned ping; the proxy MUST deny before upstream.
export async function verifyUnsignedIngress({origin,proxy,send,timeoutMs=30000}){
 exactOrigin(origin);
 const dispatch=send??(async()=>{const r=await fetch(origin+WEBHOOK,{method:'POST',headers:{'content-type':'application/json'},body:'{"event":"ping"}',redirect:'error',signal:AbortSignal.timeout(4000)});await r.body?.cancel();return r.status;});
 const until=Date.now()+timeoutMs;
 do{
  const before=proxy.diagnostic();
  if(!before||!Number.isInteger(before.unauthenticated))return false;
  try{const status=await dispatch(),after=proxy.diagnostic();
   if(status===401&&after.unauthenticated===before.unauthenticated+1&&after.exactWebhookRequests===before.exactWebhookRequests+1&&after.authenticatedPing===before.authenticatedPing&&after.wrongHost===before.wrongHost)return true;
  }catch{/* bounded inert readiness probe only */}
  if(Date.now()<until)await delay(Math.min(500,Math.max(1,until-Date.now())));
 }while(Date.now()<until);
 return false;
}
