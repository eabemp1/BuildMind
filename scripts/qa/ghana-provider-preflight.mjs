// Offline, fail-closed preparation: no provider, tunnel or credentials.
import {createHash,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export const ACK='GHANA TEST ONLY NO REAL MONEY', WEBHOOK='/api/billing/paystack/webhook';
export function exactOrigin(input){
 if(typeof input!=='string'||!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(input))throw Error('Unexpected test tunnel origin');
 return input;
}
export function approval(e){
 const heldTemplate=e.GITHUB_REF_NAME==='test/ghana-paystack-provider-preparation-20270101'&&e.GITHUB_EVENT_NAME==='workflow_dispatch';
 const actual=e.GITHUB_REF_NAME==='test/ghana-paystack-actual-20270102'&&e.GITHUB_REF==='refs/heads/test/ghana-paystack-actual-20270102'&&e.GITHUB_EVENT_NAME==='push'&&e.GITHUB_RUN_ATTEMPT==='1'&&/^[a-f0-9]{40}$/.test(e.BM_EXPECTED_SHA??'')&&e.GITHUB_SHA===e.BM_EXPECTED_SHA&&/^[a-f0-9]{64}$/.test(e.BM_EXPECTED_ENDPOINTS_SHA256??'')&&/^[a-f0-9]{64}$/.test(e.BM_HANDOFF_PUBLIC_SHA256??'')&&/^PLN_[A-Za-z0-9]+$/.test(e.BM_TEST_PLAN_CODE??'')&&e.BM_TEST_AMOUNT_MINOR==='200'&&e.BM_INSTRUMENT==='momo';
 if(e.GITHUB_ACTIONS!=='true'||e.GITHUB_REPOSITORY!=='eabemp1/BuildMind'||(!heldTemplate&&!actual)||e.BM_PAYSTACK_TEST_APPROVED!=='1'||e.BM_CONFIRMATION!==ACK||!['card','momo'].includes(e.BM_INSTRUMENT)||!/^[a-f0-9]{64}$/.test(e.BM_EXPECTED_ENDPOINTS_SHA256??'')||!/^\d+$/.test(e.GITHUB_RUN_ID??'')||!/^\d+$/.test(e.GITHUB_RUN_ATTEMPT??''))throw Error('Test-only approval not established');
 return {instrument:e.BM_INSTRUMENT,expectedFingerprint:e.BM_EXPECTED_ENDPOINTS_SHA256,label:'BuildMind-Ghana-QA-'+e.GITHUB_RUN_ID+'-'+e.GITHUB_RUN_ATTEMPT+'-'+e.BM_INSTRUMENT};
}
// Input must be a complete canonical inventory; no raw inventory should be logged.
export function fingerprint(rows){
 if(!Array.isArray(rows)||rows.length>500)throw Error('Endpoint inventory incomplete');
 const seen=new Set();
 const normalized=rows.map(r=>{
 if(!r||typeof r.code!=='string'||!/^WHK[A-Za-z0-9_-]+$/.test(r.code)||seen.has(r.code)||typeof r.name!=='string'||typeof r.url!=='string'||typeof r.enabled!=='boolean'||!Array.isArray(r.events)||r.events.some(x=>typeof x!=='string'||!x))throw Error('Unrecognized endpoint inventory');
 seen.add(r.code);return {code:r.code,name:r.name,url:r.url,enabled:r.enabled,events:[...new Set(r.events)].sort()};
 }).sort((a,b)=>a.code.localeCompare(b.code));
 return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
export function exactTemporaryEndpoint(rows,label,origin){
 const url=exactOrigin(origin)+WEBHOOK,candidates=rows.filter(r=>r.name===label||r.url===url);
 if(candidates.length!==1||candidates[0].name!==label||candidates[0].url!==url||!/^WHK[A-Za-z0-9_-]+$/.test(candidates[0].code??''))throw Error('Temporary endpoint ownership ambiguous; do not delete');
 return candidates[0].code;
}
export function guardedRoute({origin,host,requestOrigin,method,path,qaCookie,guardToken}){
 if(host!==new URL(exactOrigin(origin)).host)return 'deny';
 if(method==='POST'&&path===WEBHOOK)return 'signed-webhook-only';
 if(typeof qaCookie!=='string'||typeof guardToken!=='string'||guardToken.length<32)return 'deny';
 const a=Buffer.from(qaCookie),b=Buffer.from(guardToken);
 if(a.length!==b.length||!timingSafeEqual(a,b))return 'deny';
 if(method==='GET'&&(path==='/upgrade'||path==='/api/billing/status'||/^\/_next\/static\/[A-Za-z0-9_./-]+$/.test(path)&&!path.includes('..')))return 'qa-only';
 if(method==='POST'&&requestOrigin===origin&&['/api/billing/checkout','/api/billing/paystack/verify'].includes(path))return 'qa-only';
 return 'deny';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const plan=approval(process.env);console.log('Protected preflight passed: '+plan.instrument+' / '+plan.label);
 // Deliberate hold: fixture binding and actual Test Mode browser selectors
 // require separate review. No tunnel, endpoint, checkout or payment can start.
 throw Error('HOLD: reviewed fixture and browser binding not approved; no provider session was started');
}
