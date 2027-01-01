// Prepared orchestration, not a CLI and not called by the held workflow.
// Does not initialize or submit checkout. Once separately approved, the caller
// provides the reviewed #252 disposable Auth/runtime binding and actual UI driver.
import {approval} from './ghana-provider-preflight.mjs';
import {createMerchantAdapter} from './ghana-provider-adapter.mjs';
import {createRestrictedProxy,startQuickTunnel} from './ghana-provider-tunnel.mjs';
export async function runPreparedSession({env,appPort,bin,cwd,legacyConfirmed,fixture,session,
  makeMerchant=createMerchantAdapter,makeProxy=createRestrictedProxy,makeTunnel=startQuickTunnel}){
 const p=approval(env);
 if(env.PAYSTACK_PROVIDER_MODE!=='test'||legacyConfirmed!==true||typeof fixture?.assertPrivateFresh!=='function'||typeof fixture?.startPaused!=='function'||typeof fixture?.cleanup!=='function'||typeof fixture?.stopRuntime!=='function'||typeof session!=='function')throw Error('prepared-session-held');
 // Caller must establish actual local disposable Auth before any network or tunnel.
 await fixture.assertPrivateFresh();
 let proxy,tunnel,proof=null,cleanup={proxy:false,tunnel:false,fixture:false};
 try{
  const merchant=makeMerchant({env});
  // Verify exact prior inventory (no mutation) before opening public ingress.
  const prior=await merchant.inventory();
  const {fingerprint}=await import('./ghana-provider-preflight.mjs');
  if(fingerprint(prior)!==p.expectedFingerprint)throw Error('approved-inventory-mismatch');
  proxy=await makeProxy({env,appPort});
  tunnel=await makeTunnel({env,bin,cwd,port:proxy.port});
  proxy.setOrigin(tunnel.origin);
  await fixture.startPaused({origin:tunnel.origin,appPort});
  proof=await merchant.withEndpoint({origin:tunnel.origin,legacyConfirmed,observePing:s=>proxy.observePing(s),seal:async()=>{proxy.freeze();await fixture.stopRuntime();},session:async({signal})=>{
   // The approved driver must verify signed ingress and exact sandbox quote;
   // a real browser run is not supplied here. Expose only exact fixture controls.
   await session({signal,origin:tunnel.origin,guardToken:proxy.guardToken,setReference:v=>proxy.setReference(v)});
  }});
 }catch{/* No raw exception/payload may reach logs. */}
 finally{
  // Close public service before deleting local fixture, even if merchant cleanup failed.
  if(tunnel)try{await tunnel.close();cleanup.tunnel=true;}catch{}
  if(proxy)try{await proxy.close();cleanup.proxy=true;}catch{}
  try{await fixture.cleanup();cleanup.fixture=true;}catch{}
 }
 return Object.freeze({mode:'test',instrument:p.instrument,label:p.label,proof,cleanup,ingressDiagnostic:proxy?.diagnostic?.()??null});
}
