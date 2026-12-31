/** A real provider test is allowed only on a separately identified temporary
 * stage. The public/test service is never the live app or the Polar fixture. */
import { portablePolarLiveRequested } from "./polarLive";
import { portablePolarSandboxRequested } from "./polarPreview";
const LIVE_DB="https://dkzucweuzvutxmilpxbd.supabase.co";
const POLAR_QA_DB="https://aivqbmgecuwrhwqstnbz.supabase.co";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const loopback=(hostname:string)=>["127.0.0.1","localhost","[::1]"].includes(hostname);
const origin=(raw:string|undefined,allowLocal=false)=>{
 try{const u=new URL(raw??"");if(u.username||u.password||u.pathname!=="/"||u.search||u.hash)return null;
  if(u.protocol==="https:"&&!u.port)return u.origin;
  if(allowLocal&&u.protocol==="http:"&&loopback(u.hostname)&&u.port)return u.origin;
  return null;
 }catch{return null;}
};
export function portablePaystackTestRequested(){return process.env.PAYSTACK_PROVIDER_MODE==="test"||Boolean(process.env.BUILDMIND_PAYSTACK_TEST_MODE?.trim());}
export function portablePaystackTestConfig():{appOrigin:string;qaUserId:string;key:string}|null{
 const e=process.env,app=origin(e.PAYSTACK_TEST_APP_ORIGIN),db=origin(e.PAYSTACK_TEST_SUPABASE_ORIGIN,true),owner=e.PAYSTACK_TEST_QA_USER_ID?.trim(),key=e.PAYSTACK_SECRET_KEY?.trim();
 if(e.BUILDMIND_PAYSTACK_TEST_MODE!=="1"||e.PAYSTACK_PROVIDER_MODE!=="test"||!app||!db||
   app!==origin(e.APP_URL)||app!==origin(e.NEXT_PUBLIC_APP_URL)||db!==origin(e.NEXT_PUBLIC_SUPABASE_URL,true)||
   db===LIVE_DB||db===POLAR_QA_DB||db===app||!owner||!UUID.test(owner)||!key?.startsWith("sk_test_")||key.length<12||
   portablePolarLiveRequested()||portablePolarSandboxRequested()||e.POLAR_SERVER?.trim()==="sandbox"||
   e.BUILDMIND_PAYSTACK_PRODUCTION_MODE?.trim()||e.POLAR_ACCESS_TOKEN?.trim()||e.POLAR_WEBHOOK_SECRET?.trim()||
   e.POLAR_SANDBOX_ACCESS_TOKEN?.trim()||e.POLAR_SANDBOX_WEBHOOK_SECRET?.trim()||
   ["buildmind.live","www.buildmind.live"].includes(new URL(app).hostname)||new URL(app).hostname.endsWith(".buildmind.live"))return null;
 return {appOrigin:app,qaUserId:owner.toLowerCase(),key};
}
export function portablePaystackTestRequestAllowed(req:Request,browser:boolean):boolean{
 const config=portablePaystackTestConfig();if(!config)return false;
 try{const u=new URL(req.url),host=new URL(config.appOrigin).hostname,forward=req.headers.get("x-forwarded-host");
  if(u.username||u.password||req.headers.get("host")!==host||(forward!==null&&forward!==host)||(browser&&req.headers.get("origin")!==config.appOrigin))return false;
  if(u.origin===config.appOrigin)return true;
  return process.env.BUILDMIND_PAYSTACK_TEST_INGRESS_VERIFIED==="1"&&forward===host&&req.headers.get("x-forwarded-proto")==="https"&&
   ["http:","https:"].includes(u.protocol)&&loopback(u.hostname)&&Boolean(process.env.PORT)&&u.port===process.env.PORT;
 }catch{return false;}
}
