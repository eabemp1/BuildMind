/** Explicit Hostless production admission. No geo headers determine price. */
const clean=(v:string|undefined)=>v?.trim()||undefined;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP="https://buildmind.live";
const DB="https://dkzucweuzvutxmilpxbd.supabase.co";
const origin=(v:string|undefined)=>{try{const u=new URL(v??"");return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&u.pathname==="/"&&!u.search&&!u.hash?u.origin:null}catch{return null}};
export function portablePolarLiveRequested(){return Boolean(clean(process.env.BUILDMIND_POLAR_PRODUCTION_MODE));}
export type PortablePolarLive={origin:string;productId:string;accessToken:string;webhookSecret:string;webhookEnabled:boolean;checkoutEnabled:boolean};
export function portablePolarLiveConfig():PortablePolarLive|null{
 const e=process.env;
 // Do not permit a legacy Vercel/Render fixture or a Sandbox credential set to become live.
 if(e.BUILDMIND_POLAR_PRODUCTION_MODE!=="1"||clean(e.VERCEL_ENV)||e.RENDER==="true"||
    clean(e.BUILDMIND_POLAR_SANDBOX_MODE)||clean(e.POLAR_SERVER)!=="production"||
    origin(e.APP_URL)!==APP||origin(e.NEXT_PUBLIC_APP_URL)!==APP||
    origin(e.BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN)!==APP||
    origin(e.NEXT_PUBLIC_SUPABASE_URL)!==DB||origin(e.POLAR_PRODUCTION_SUPABASE_ORIGIN)!==DB||
    clean(e.POLAR_SANDBOX_ACCESS_TOKEN)||clean(e.POLAR_SANDBOX_WEBHOOK_SECRET)||
    clean(e.POLAR_SANDBOX_BUILDER_PRODUCT_ID)||clean(e.POLAR_SANDBOX_QA_USER_ID))return null;
 const accessToken=clean(e.POLAR_ACCESS_TOKEN),productId=clean(e.POLAR_BUILDER_PRODUCT_ID),webhookSecret=clean(e.POLAR_WEBHOOK_SECRET);
 if(!accessToken||!productId||!uuid.test(productId)||!webhookSecret?.startsWith("whsec_")||webhookSecret.length<32)return null;
 const webhookEnabled=e.BUILDMIND_POLAR_LIVE_WEBHOOK==="1"&&e.BUILDMIND_POLAR_REFUND_PROJECTION==="1";
 // Do not open checkout before authoritative receipt ingress and rollout admission.
 const checkoutEnabled=webhookEnabled&&e.BUILDMIND_POLAR_LIVE_CHECKOUT==="1"&&e.BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED==="1"&&e.BUILDMIND_POLAR_LIFECYCLE_QUALIFIED==="1";
 return {origin:APP,productId,accessToken,webhookSecret,webhookEnabled,checkoutEnabled};
}
/** Exact Origin + Host; an internal listener is accepted only after an explicit
 * real-host ingress verification. Webhook authenticity additionally requires HMAC. */
export function portablePolarLiveRequestAllowed(req:Request,browser:boolean,probe=false){
 return canonicalProductionRequestAllowed(req,browser,process.env.BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED==="1",probe);
}
/** Shared canonical listener shape; each payment provider owns its own verification flag. */
export function canonicalProductionRequestAllowed(req:Request,browser:boolean,ingressVerified:boolean,probe=false){
 try{
  const u=new URL(req.url), host=req.headers.get("host"), forward=req.headers.get("x-forwarded-host");
  if(u.username||u.password||host!=="buildmind.live"||(forward!==null&&forward!=="buildmind.live")||
     (browser&&req.headers.get("origin")!==APP))return false;
  if(u.origin===APP)return true;
  if((!probe&&!ingressVerified)||req.headers.get("x-forwarded-proto")!=="https")return false;
  const port=process.env.PORT;
  if(!port||!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535)return false;
  const loopback=["0.0.0.0","localhost","127.0.0.1","[::1]"].includes(u.hostname)&&u.port===port;
  // Live Hostless proof: HTTPS public traffic becomes an HTTPS loopback URL
  // on the configured runtime port. Its proxy replaces conflicting forwarded
  // host/proto and rejects the alternate public alias before reaching Next.
  // Keep canonical Host AND forwarded Host mandatory for this exact shape.
  if(u.protocol==="https:")return loopback&&forward==="buildmind.live";
  if(u.protocol!=="http:")return false;
  return loopback||(u.hostname==="buildmind.live"&&(!u.port||u.port===port));
 }catch{return false}
}
