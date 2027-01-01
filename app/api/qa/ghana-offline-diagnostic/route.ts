// HELD BRANCH ONLY: exact credential-free disposable Next fixture.
// No raw host, owner, token, key, email, record contents, or secret returned.
import {NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {portablePaystackTestConfig,portablePaystackTestRequestAllowed} from '@/lib/billing/paystackTest';
import {momoCheckoutAdmitted} from '@/lib/billing/paystackMomoGate';
import {providerConfig} from '@/lib/billing/paystackReceipts';
import {paystackPaymentsPaused} from '@/lib/billing/paystackPause';
export async function POST(req:Request){
 const fixture='https://fixture.trycloudflare.com',cfg=portablePaystackTestConfig();
 if(process.env.PAYSTACK_SECRET_KEY!=='sk_test_offlinefixtureonly000000000'||cfg?.appOrigin!==fixture)return new NextResponse(null,{status:404});
 const u=new URL(req.url),h=new URL(fixture).hostname;
 const {data:{user},error}=await (await createClient()).auth.getUser();
 if(error||user?.id!==cfg.qaUserId)return new NextResponse(null,{status:401});
 const db=await createAdminClient().from('subscriptions').select('is_founding_member').eq('user_id',user.id).maybeSingle();
 return NextResponse.json({allowed:portablePaystackTestRequestAllowed(req,true),urlOriginMatch:u.origin===fixture,urlHostMatch:u.hostname===h,loopback:['127.0.0.1','localhost','[::1]'].includes(u.hostname),portMatch:u.port===process.env.PORT,portDefault:u.port==='',urlHttps:u.protocol==='https:',host:req.headers.get('host')===h,chosenForwardHost:req.headers.get('x-forwarded-host')===h,forwardHttps:req.headers.get('x-forwarded-proto')==='https',forwardPort443:req.headers.get('x-forwarded-port')==='443',origin:req.headers.get('origin')===fixture,ownerMatch:user.id===cfg.qaUserId,verifiedEmail:!!user.email_confirmed_at,momo:momoCheckoutAdmitted(),paused:paystackPaymentsPaused(),providerTest:providerConfig()?.mode==='test',foundingReadOk:!db.error},{headers:{'Cache-Control':'no-store'}});
}
