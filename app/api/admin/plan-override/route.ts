import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { isAdminUser } from "@/lib/server/adminAuth";
export async function POST(){
 const user=await getRouteUser();
 if(!user||!(await isAdminUser(user.userId)))return NextResponse.json({error:"Admin access required."},{status:403,headers:{"Cache-Control":"private, no-store"}});
 return NextResponse.json({error:"Subscription override is disabled to protect payment and entitlement records. Use isolated test tools; verified payment receipts determine billing."},{status:409,headers:{"Cache-Control":"private, no-store"}});
}
