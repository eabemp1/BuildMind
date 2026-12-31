import { portablePolarLiveRequestAllowed } from "@/lib/billing/polarLive";
export const dynamic="force-dynamic";
/** No secrets, provider calls, database access, or billing activation.
 * Only a canonical production-origin deployment exposes this temporary probe. */
const headers={"Cache-Control":"no-store"};
function check(req:Request,browser:boolean){
 if(process.env.BUILDMIND_POLAR_INGRESS_PROBE!=="1"||
    process.env.APP_URL?.replace(/\/$/,"")!=="https://buildmind.live")return new Response(null,{status:404,headers});
 return Response.json({originAccepted:portablePolarLiveRequestAllowed(req,browser,true),checkoutMode:browser},{headers});
}
export async function GET(req:Request){return check(req,false)}
export async function POST(req:Request){return check(req,true)}
