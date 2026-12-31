import crypto from "node:crypto";
import { paystackPaymentsPaused } from "@/lib/billing/paystackPause";

function equalHex(hmac:Buffer,hex:string|null):boolean {
  return !!hex && /^[0-9a-f]{128}$/.test(hex) && crypto.timingSafeEqual(hmac,Buffer.from(hex,"hex"));
}
/** Prefer timestamped raw-body signature. Never fall back on invalid preferred header. */
export function verifyPaystackSignature(raw:Buffer,headers:Headers,now=Date.now()):boolean {
  const preferred=headers.get("paystack-signature");
  if(preferred!==null) {
    const fields=preferred.split(",").map(x=>x.trim());
    const times=fields.filter(x=>x.startsWith("t=")).map(x=>x.slice(2));
    if(times.length!==1||!/^\d{10}$/.test(times[0])||Math.abs(Math.floor(now/1000)-Number(times[0]))>300) return false;
    const signatures=fields.filter(x=>x.startsWith("v1=")).map(x=>x.slice(3)).filter(x=>/^whk_[0-9A-Za-z_-]+:[0-9a-f]{128}$/.test(x)).map(x=>x.slice(x.indexOf(":")+1));
    const secrets=[process.env.PAYSTACK_WEBHOOK_SIGNING_SECRET,process.env.PAYSTACK_WEBHOOK_SECRET,process.env.PAYSTACK_PREVIOUS_WEBHOOK_SIGNING_SECRET].filter((s):s is string=>!!s&&s.startsWith("whsec_"));
    if(!signatures.length||!secrets.length) return false;
    return secrets.some(s=>{const h=crypto.createHmac("sha512",s).update(times[0]+".").update(raw).digest();return signatures.some(x=>equalHex(h,x));});
  }
  // Old deployed configuration supported a non-whsec legacy override. Preserve
  // it while paused; staged release must prove actual provider signing/mode.
  const legacy=process.env.PAYSTACK_WEBHOOK_SECRET;
  const key=paystackPaymentsPaused()&&legacy&&!legacy.startsWith("whsec_")?legacy:process.env.PAYSTACK_SECRET_KEY;
  return !!key&&equalHex(crypto.createHmac("sha512",key).update(raw).digest(),headers.get("x-paystack-signature"));
}

export async function boundedWebhookBody(req:Request,limit=128*1024):Promise<Buffer|null> {
  if(!req.body || Number(req.headers.get("content-length"))>limit) return null;
  const reader=req.body.getReader(),chunks:Uint8Array[]=[];let total=0;
  try {for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){await reader.cancel();return null;}chunks.push(value);}}
  catch{return null;}
  return Buffer.concat(chunks,total);
}
