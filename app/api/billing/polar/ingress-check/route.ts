import { portablePolarLiveRequestAllowed } from "@/lib/billing/polarLive";
export const dynamic="force-dynamic";
/** No secret, raw header, provider call, database access or billing activation.
 * Temporary diagnostic emits only bounded categories; never trusts its output
 * as admission and remains off without an explicit production probe flag. */
const headers={"Cache-Control":"no-store"};
const origin="https://buildmind.live";
const knownHosts=new Map([["buildmind.live","canonical"],["www.buildmind.live","www"],["buildmind-preview.hostless.app","hostless-alias"],["buildmind-preview.internal","hostless-private"],["localhost","loopback"],["127.0.0.1","loopback"],["0.0.0.0","loopback"],["[::1]","loopback"]]);
function classifyHost(input:string|null){
 if(input===null)return "absent";
 if(knownHosts.has(input))return knownHosts.get(input)!;
 if(input.includes(","))return "multiple";
 try{const url=new URL("http://"+input);if(url.username||url.password||url.pathname!=="/"||url.search||url.hash)return "other";
  const category=knownHosts.get(url.hostname);return category&&url.port?`${category}-with-port`:"other";
 }catch{return "other"}
}
function shape(req:Request){
 const u=new URL(req.url),runtimePort=process.env.PORT;
 const proto=req.headers.get("x-forwarded-proto");
 return {urlProtocol:u.protocol==="https:"?"https":u.protocol==="http:"?"http":"other",
  urlHost:classifyHost(u.host),host:classifyHost(req.headers.get("host")),forwardedHost:classifyHost(req.headers.get("x-forwarded-host")),
  forwardedProto:proto===null?"absent":proto==="https"?"https":proto==="http"?"http":proto.includes(",")?"multiple":"other",
  urlPort:u.port?u.port===runtimePort?"runtime":u.port==="3000"?"app-3000":u.port==="8000"?"app-8000":"other":"absent",
  runtimePortConfigured:!!runtimePort&&/^\d{1,5}$/.test(runtimePort),
  origin:req.headers.get("origin")===null?"absent":req.headers.get("origin")===origin?"canonical":"other"};
}
function check(req:Request,browser:boolean){
 if(process.env.BUILDMIND_POLAR_INGRESS_PROBE!=="1"||
    process.env.APP_URL?.replace(/\/$/,"")!==origin)return new Response(null,{status:404,headers});
 return Response.json({originAccepted:portablePolarLiveRequestAllowed(req,browser,true),checkoutMode:browser,shape:shape(req)},{headers});
}
export async function GET(req:Request){return check(req,false)}
export async function POST(req:Request){return check(req,true)}
