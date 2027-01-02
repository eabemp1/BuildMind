// Prepared orchestration, not a CLI and not called by the held workflow.
// Does not initialize or submit checkout. Once separately approved, the caller
// provides the reviewed #252 disposable Auth/runtime binding and actual UI driver.
import {approval,fingerprint} from './ghana-provider-preflight.mjs';
import {createMerchantAdapter} from './ghana-provider-adapter.mjs';
import {createRestrictedProxy,startQuickTunnel,verifyUnsignedIngress} from './ghana-provider-tunnel.mjs';
// QA-only static diagnostics. Never preserve exception text, URLs, endpoint
// labels, provider payloads, secrets, or customer identifiers in this record.
const REASONS=Object.freeze({
 'fixture-fresh':new Set(['fresh-owner-held']),
 'merchant-setup':new Set(['test-key-or-mode-invalid']),
 'inventory-read':new Set(['merchant-deadline','merchant-http-failed','merchant-body-missing','merchant-body-oversized','merchant-status-failed','merchant-response-failed','endpoint-shape-invalid','event-groups-invalid','event-catalog-invalid','inventory-page-invalid','inventory-duplicate','inventory-cursor-invalid','inventory-page-limit','inventory-changed-during-read']),
 'inventory-check':new Set(['approved-inventory-mismatch']),
 'proxy-start':new Set(['proxy-test-config-invalid']),
 'tunnel-start':new Set(['tunnel-config-invalid','cloudflared-checksum-mismatch','tunnel-binary-read-failed','tunnel-start-failed','tunnel-exited','tunnel-origin-timeout','tunnel-log-invalid']),
 'origin-bind':new Set(['origin-already-set','origin-invalid']),
 'ingress-liveness':new Set(['ingress-not-live']),
 'paused-runtime':new Set(['isolated-build','runtime-config','runtime-port-occupied','runtime-spawn-failed','runtime-exited','runtime-ready-timeout','runtime-stop-signal','runtime-stop-timeout']),
 'merchant-session':new Set(['merchant-proof-held','legacy-or-session-gate','prior-inventory-mismatch','temporary-endpoint-already-exists','merchant-deadline','merchant-http-failed','merchant-response-failed']),
 'merchant-cleanup':new Set(['merchant-cleanup-unconfirmed']),
 'driver':new Set(['session-timeout','checkout-not-qualified','checkout-binding','receipt-unverified','verify-held','live-entitlement-not-free']),
 'seal':new Set(['runtime-stop-signal','runtime-stop-timeout']),
 'cleanup':new Set(['cleanup-unconfirmed']),
});
function safeReason(phase,error){
 let m;try{m=error?.message;}catch{return 'other';}
 if(phase==='origin-bind'&&m==='Unexpected test tunnel origin')return 'origin-invalid';
 return typeof m==='string'&&REASONS[phase]?.has(m)?m:'other';
}
export async function runPreparedSession({env,appPort,bin,cwd,legacyConfirmed,fixture,session,
  makeMerchant=createMerchantAdapter,makeProxy=createRestrictedProxy,makeTunnel=startQuickTunnel,checkIngress=verifyUnsignedIngress}){
 const p=approval(env);
 if(env.PAYSTACK_PROVIDER_MODE!=='test'||legacyConfirmed!==true||typeof fixture?.assertPrivateFresh!=='function'||typeof fixture?.startPaused!=='function'||typeof fixture?.cleanup!=='function'||typeof fixture?.stopRuntime!=='function'||typeof session!=='function')throw Error('prepared-session-held');
 let proxy,tunnel,proof=null,cleanup={proxy:false,tunnel:false,fixture:false};
 let phase='fixture-fresh',failurePhase=null,reason=null;
 const completed=[],cleanupFailures=[];
 const enter=v=>{phase=v;};
 const done=v=>{if(!completed.includes(v))completed.push(v);};
 const failed=(v,e)=>{if(!failurePhase){failurePhase=v;reason=safeReason(v,e);}};
 try{
  // Exact local fresh Auth proof still precedes any merchant or tunnel.
  await fixture.assertPrivateFresh();done('fixture-fresh');
  enter('merchant-setup');const merchant=makeMerchant({env});done(phase);
  // Verify exact prior inventory (no mutation) before opening public ingress.
  enter('inventory-read');const prior=await merchant.inventory();done(phase);
  enter('inventory-check');if(fingerprint(prior)!==p.expectedFingerprint)throw Error('approved-inventory-mismatch');done(phase);
  enter('proxy-start');proxy=await makeProxy({env,appPort});done(phase);
  enter('tunnel-start');tunnel=await makeTunnel({env,bin,cwd,port:proxy.port});done(phase);
  enter('origin-bind');proxy.setOrigin(tunnel.origin);done(phase);
  enter('paused-runtime');await fixture.startPaused({origin:tunnel.origin,appPort});done(phase);
  // A hostname and local app readiness do not prove that public HTTPS routes
  // reach this exact proxy. No vendor endpoint is created before an inert,
  // unsigned deny request is observed by this proxy. No signed retry.
  enter('ingress-liveness');if(await checkIngress({origin:tunnel.origin,proxy})!==true)throw Error('ingress-not-live');done(phase);
  enter('merchant-session');
  proof=await merchant.withEndpoint({origin:tunnel.origin,legacyConfirmed,observePing:s=>proxy.observePing(s),seal:async()=>{
   enter('seal');try{proxy.freeze();await fixture.stopRuntime();done('seal');}catch(e){failed('seal',e);throw e;}
  },session:async({signal})=>{
   // The approved driver must verify signed ingress and exact sandbox quote;
   // a real browser run is not supplied here. Expose only exact fixture controls.
   enter('driver');try{await session({signal,origin:tunnel.origin,guardToken:proxy.guardToken,setReference:v=>proxy.setReference(v)});done('driver');}
   catch(e){failed('driver',e);throw e;}
  }});
  // The merchant adapter may return a held proof instead of throwing.
  // Preserve an earlier driver failure; its own safe diagnostic still travels
  // separately, never infer that a successful endpoint was a successful payment.
  enter('merchant-session');
  if(proof?.sessionCompleted===true)done(phase);
  else failed(phase,Error('merchant-proof-held'));
  if(proof?.sessionCompleted===true&&(proof.cleaned!==true||proof.priorUnchanged!==true))failed('merchant-cleanup',Error('merchant-cleanup-unconfirmed'));
 }catch(e){failed(phase,e);}
 finally{
  // Close public service before deleting local fixture, even if merchant cleanup failed.
  if(tunnel)try{await tunnel.close();cleanup.tunnel=true;}catch{cleanupFailures.push('tunnel-close');}
  if(proxy)try{await proxy.close();cleanup.proxy=true;}catch{cleanupFailures.push('proxy-close');}
  try{await fixture.cleanup();cleanup.fixture=true;}catch{cleanupFailures.push('fixture-close');}
 }
 if(cleanupFailures.length)failed('cleanup',Error('cleanup-unconfirmed'));
 let ingressDiagnostic=null;
 try{ingressDiagnostic=proxy?.diagnostic?.()??null;}catch{/* aggregate optional */}
 const sessionDiagnostic=Object.freeze({phase:failurePhase?'held':'complete',failurePhase,reason,
  completed:Object.freeze(completed),cleanupFailures:Object.freeze(cleanupFailures)});
 return Object.freeze({mode:'test',instrument:p.instrument,label:p.label,proof,cleanup,ingressDiagnostic,sessionDiagnostic});
}
