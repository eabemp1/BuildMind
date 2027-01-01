// No executable entrypoint. Only the separately approved test session may invoke this.
import {approval,exactOrigin,exactTemporaryEndpoint,fingerprint,WEBHOOK} from './ghana-provider-preflight.mjs';
const API='https://api.paystack.co/integration/webhooks', END='/endpoints';
const CODE=/^WHK_[A-Za-z0-9_-]{1,100}$/;
const fail=(code)=>{throw new Error(code);};
// Closed vocabulary only. Never propagate a remote response or exception text.
const SAFE=new Set(['merchant-deadline','merchant-http-failed','merchant-body-missing','merchant-body-oversized','merchant-status-failed','merchant-response-failed','endpoint-shape-invalid','event-groups-invalid','event-catalog-invalid','required-event-unavailable','inventory-changed-before-create','created-endpoint-mismatch','unexpected-existing-code','created-detail-mismatch','endpoint-code-invalid','endpoint-code-mismatch','ping-not-confirmed','signed-ping-not-observed','session-timeout','inventory-page-invalid','inventory-duplicate','inventory-cursor-invalid','inventory-page-limit','inventory-changed-during-read']);
const diagnosticError=e=>SAFE.has(e?.message)?e.message:'other';
// Provider's boolean is its documented delivery result. Require the separate,
// exact authenticated 200 from the proxy as well. Normalize only canonical
// 3-digit status strings; reject null, explicit incompatible or conflicting
// status. A missing optional status is not an invented success.
export function classifyPing(data){
 if(!data||typeof data!=='object'||Array.isArray(data))return {ok:false,httpStatus:null,statusType:'invalid'};
 const own=Object.hasOwn(data,'http_status'),camel=Object.hasOwn(data,'httpStatus');
 const classify=(has,v)=>!has?{n:null,type:'absent'}:Number.isInteger(v)&&v>=100&&v<=599?{n:v,type:'integer'}:typeof v==='string'&&/^[1-5][0-9]{2}$/.test(v)?{n:Number(v),type:'numeric-string'}:v===null?{n:null,type:'null'}:{n:null,type:'invalid'};
 const a=classify(own,data.http_status),b=classify(camel,data.httpStatus);
 if(own&&camel&&(a.n!==b.n||a.n===null||b.n===null))return {ok:false,httpStatus:null,statusType:'conflict'};
 const status=own?a:camel?b:a;
 const accepted=data.ok===true&&(status.type==='absent'||status.n===200);
 return {ok:accepted,httpStatus:status.n,statusType:status.type};
}
function shape(r,events){
 if(!r||!CODE.test(r.webhook_url_code??'')||typeof r.name!=='string'||typeof r.webhook_url!=='string'||typeof r.enabled!=='boolean'||!Number.isSafeInteger(r.event_count)||r.event_count!==events.length||new Set(events).size!==events.length||events.some(x=>typeof x!=='string'||!x))fail('endpoint-shape-invalid');
 return {code:r.webhook_url_code,name:r.name,url:r.webhook_url,enabled:r.enabled,events:[...events].sort()};
}
function grouped(v,catalog=false){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.values(v).some(x=>!Array.isArray(x)))fail('event-groups-invalid');
 const all=Object.values(v).flat().map(x=>catalog?x?.event_name:x);
 if(all.some(x=>typeof x!=='string'||!x)||new Set(all).size!==all.length)fail('event-catalog-invalid');
 return all;
}
export function createMerchantAdapter({env,request=fetch,clock=Date.now}){
 const plan=approval(env);
 const key=env.PAYSTACK_SECRET_KEY;
 if(env.PAYSTACK_PROVIDER_MODE!=='test'||typeof key!=='string'||!/^sk_test_[A-Za-z0-9_-]{12,}$/.test(key)||env.BUILDMIND_PAYSTACK_PRODUCTION_MODE||env.POLAR_ACCESS_TOKEN||env.POLAR_SANDBOX_ACCESS_TOKEN)fail('test-key-or-mode-invalid');
 const want=plan.instrument==='card'?['charge.success','subscription.create','invoice.update']:['charge.success'];
 async function call(method,path,body,deadline){
  const remaining=deadline-clock();
  if(remaining<=0)fail('merchant-deadline');
  let resp;
  try{
   resp=await request(API+path,{method,headers:{Authorization:'Bearer '+key,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(Math.min(remaining,12000))});
   if(!resp.ok)fail('merchant-http-failed');
   // Strict byte ceiling, including chunked bodies; do not log provider content.
   const reader=resp.body?.getReader();if(!reader)fail('merchant-body-missing');
   let size=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>262144){await reader.cancel();fail('merchant-body-oversized');}chunks.push(Buffer.from(value));}
   const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(result?.status!==true)fail('merchant-status-failed');
   return result;
  }catch(e){fail(diagnosticError(e)==='other'?'merchant-response-failed':diagnosticError(e));}
 }
 async function detail(code,deadline){
  if(!CODE.test(code))fail('endpoint-code-invalid');
  const {data}=await call('GET',END+'/'+code,undefined,deadline);
  const row=shape(data,grouped(data?.events));if(row.code!==code)fail('endpoint-code-mismatch');return row;
 }
 async function inventory(deadline=clock()+90000){
  const rows=[],codes=new Set(),cursors=new Set();let cursor=null;
  for(let page=0;page<10;page++){
   const q=new URLSearchParams({limit:'50'});if(cursor)q.set('next',cursor);
   const r=await call('GET',END+'?'+q,undefined,deadline);
   if(!Array.isArray(r.data)||r.data.length>50||!r.meta||!Object.hasOwn(r.meta,'next'))fail('inventory-page-invalid');
   for(const x of r.data){
    const c=x?.webhook_url_code;
    if(!CODE.test(c??'')||codes.has(c))fail('inventory-duplicate');
    codes.add(c);
    const d=await detail(c,deadline);
    if(d.name!==x.name||d.url!==x.webhook_url||d.enabled!==x.enabled||d.events.length!==x.event_count)fail('inventory-changed-during-read');
    rows.push(d);
   }
   cursor=r.meta.next;
   if(cursor===null)return rows;
   if(typeof cursor!=='string'||!cursor||cursor.length>2048||cursors.has(cursor))fail('inventory-cursor-invalid');
   cursors.add(cursor);
  }
  fail('inventory-page-limit');
 }
 // The independent previously approved legacy URL observation remains a human gate;
 // the modern API does not prove legacy URL state or identify merchant-country.
 async function withEndpoint({origin,legacyConfirmed=false,observePing,session,seal}){
  if(legacyConfirmed!==true||typeof observePing!=='function'||typeof session!=='function'||typeof seal!=='function')fail('legacy-or-session-gate');
  const url=exactOrigin(origin)+WEBHOOK;
  const start=clock(), before=await inventory(start+90000);
  if(fingerprint(before)!==plan.expectedFingerprint)fail('prior-inventory-mismatch');
  if(before.some(r=>r.name===plan.label||r.url===url))fail('temporary-endpoint-already-exists');
  let attempted=false,code=null,proof={mode:'test',instrument:plan.instrument,label:plan.label,ping:false,cleaned:false,priorUnchanged:false,sessionCompleted:false,diagnostic:{phase:'catalog',reason:null,pingOk:null,pingHttpStatus:null,pingStatusType:null}};
  try{
   const cat=grouped((await call('GET','/events-catalog',undefined,start+90000)).data,true);
   if(want.some(x=>!cat.includes(x)))fail('required-event-unavailable');
   proof.diagnostic.phase='precreate-inventory';
   // Recheck before mutation, no create retry. A malformed response is ambiguous.
   if(fingerprint(await inventory(start+90000))!==plan.expectedFingerprint)fail('inventory-changed-before-create');
   proof.diagnostic.phase='endpoint-create';attempted=true;
   const created=(await call('POST',END,{name:plan.label,url,events:want},start+120000)).data;
   proof.diagnostic.phase='create-response-shape';
   const row=shape(created,created?.events??[]);
   if(row.name!==plan.label||row.url!==url||row.enabled!==true||row.events.join(',')!==[...want].sort().join(','))fail('created-endpoint-mismatch');
   code=row.code;
   if(before.some(x=>x.code===code))fail('unexpected-existing-code');
   proof.diagnostic.phase='endpoint-detail';
   const d=await detail(code,start+120000);
   if(d.name!==plan.label||d.url!==url||!d.enabled||d.events.join(',')!==row.events.join(','))fail('created-detail-mismatch');
   proof.diagnostic.phase='ping';
   const receipt=await observePing(async()=>{
    const {data}=await call('POST',END+'/'+code+'/ping',undefined,start+120000);
    proof.diagnostic.pingOk=typeof data?.ok==='boolean'?data.ok:null;
    const classified=classifyPing(data);proof.diagnostic.pingHttpStatus=classified.httpStatus;proof.diagnostic.pingStatusType=classified.statusType;
    if(!classified.ok)fail('ping-not-confirmed');
   });
   if(receipt!==true)fail('signed-ping-not-observed');
   proof.ping=true;proof.diagnostic.phase='session';
   // Session must be bounded and cancellation-aware; no checkout is built into adapter.
   const signal=AbortSignal.timeout(8*60*1000);
   await Promise.race([session({signal}),new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('session-timeout')),{once:true}))]);
   if(signal.aborted)fail('session-timeout');
   proof.sessionCompleted=true;proof.diagnostic.phase='complete';
  }catch(e){proof.sessionCompleted=false;proof.diagnostic.reason=diagnosticError(e);}
  finally{
   if(attempted){
    try{await seal();}catch{proof.sessionCompleted=false;}
    try{
     const deadline=clock()+90000;
     const current=await inventory(deadline);
     const matches=current.filter(x=>x.name===plan.label||x.url===url);
     if(matches.length){
      const exact=exactTemporaryEndpoint(current,plan.label,origin);
      if(before.some(x=>x.code===exact)||code&&code!==exact)fail('cleanup-ownership-unproven');
      // Never delete by code alone; get fresh exact endpoint identity.
      const row=await detail(exact,deadline);
      if(row.name!==plan.label||row.url!==url)fail('cleanup-identity-mismatch');
      const result=await call('DELETE',END+'/'+exact,undefined,deadline);
      if(result.data?.webhook_url_code!==exact)fail('cleanup-delete-unconfirmed');
     }
     const after=await inventory(deadline);
     proof.cleaned=!after.some(r=>r.name===plan.label||r.url===url);
     proof.priorUnchanged=proof.cleaned&&fingerprint(after)===plan.expectedFingerprint;
    }catch{/* Report HOLD; don't retry destructive actions or claim restoration. */}
   }
  }
  return Object.freeze(proof);
 }
 return Object.freeze({inventory,withEndpoint});
}
