import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const PLAN="PLN_qfvtr25djo7sobv", AMOUNT=200;
function need(x,label) { if(!x) throw Error(label); return x; }
const endpointCode=/^WHK_[A-Za-z0-9_-]{1,100}$/;
const hash=(rows)=>createHash("sha256").update(JSON.stringify(rows)).digest("hex");
const groups=(v)=>{need(v&&typeof v==="object"&&!Array.isArray(v)&&Object.values(v).every(Array.isArray),"invalid-event-groups");const a=Object.values(v).flat();need(a.every(x=>typeof x==="string"&&x.length>0)&&new Set(a).size===a.length,"invalid-events");return a.sort()};
export async function inspect({key,request=fetch}){
  need(/^sk_test_[A-Za-z0-9_-]{12,}$/.test(key??""),"not-test-key");
  async function get(path){
    need(/^\/(?:plan\/PLN_[A-Za-z0-9]+|integration\/webhooks\/endpoints(?:\/WHK_[A-Za-z0-9_-]+|\?.*)?)$/.test(path),"path-denied");
    const r=await request("https://api.paystack.co"+path,{method:"GET",headers:{Authorization:"Bearer "+key},redirect:"error",signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Error("provider-http-"+r.status);
    const reader=r.body?.getReader();need(reader,"missing-body");
    let bytes=0,parts=[];while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;need(bytes<=262144,"body-limit");parts.push(Buffer.from(value));}
    const obj=JSON.parse(Buffer.concat(parts).toString("utf8"));need(obj.status===true,"provider-rejected");
    return obj;
  }
  const p=(await get("/plan/"+PLAN)).data;
  need(p?.domain==="test"&&p.plan_code===PLAN&&p.currency==="GHS"&&p.amount===AMOUNT&&p.interval==="monthly","plan-unverified");
  const rows=[],seen=new Set(),cursors=new Set();let next=null;
  for(let page=0;page<10;page++){
    const qs=new URLSearchParams({limit:"50"});if(next)qs.set("next",next);
    const r=await get("/integration/webhooks/endpoints?"+qs);
    need(Array.isArray(r.data)&&r.data.length<=50&&r.meta&&Object.hasOwn(r.meta,"next"),"invalid-inventory");
    for(const x of r.data){
      need(endpointCode.test(x?.webhook_url_code??"")&&!seen.has(x.webhook_url_code),"invalid-endpoint-code");
      seen.add(x.webhook_url_code);
      const d=(await get("/integration/webhooks/endpoints/"+x.webhook_url_code)).data;
      const events=groups(d?.events);
      need(d?.webhook_url_code===x.webhook_url_code&&d.name===x.name&&typeof d.name==="string"&&d.webhook_url===x.webhook_url&&typeof d.webhook_url==="string"&&d.enabled===x.enabled&&typeof d.enabled==="boolean"&&d.event_count===x.event_count&&events.length===x.event_count,"endpoint-mismatch");
      rows.push({code:d.webhook_url_code,name:d.name,url:d.webhook_url,enabled:d.enabled,events});
    }
    next=r.meta.next;
    if(next===null){rows.sort((a,b)=>a.code.localeCompare(b.code));return {test:true,currency:"GHS",amountMinor:AMOUNT,interval:"monthly",endpointCount:rows.length,inventorySha256:hash(rows)};}
    need(typeof next==="string"&&next.length>0&&next.length<=2048&&!cursors.has(next),"invalid-cursor");cursors.add(next);
  }
  throw Error("pagination-limit");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const e=process.env;
    need(e.GITHUB_ACTIONS==="true"&&e.GITHUB_REPOSITORY==="eabemp1/BuildMind"&&e.GITHUB_REF==="refs/heads/test/ghana-test-inventory-20270101"&&e.GITHUB_EVENT_NAME==="push"&&e.GITHUB_RUN_ATTEMPT==="1"&&e.BM_TEST_APPROVED==="1"&&/^[a-f0-9]{40}$/.test(e.BM_EXPECTED_SHA??"")&&e.GITHUB_SHA===e.BM_EXPECTED_SHA,"approval-not-established");
    const r=await inspect({key:e.PAYSTACK_TEST_KEY});console.log(JSON.stringify(r));
  }catch(e){console.error("Test-only inventory held:",/^(?:provider-http-[1-5][0-9]{2}|plan-unverified|approval-not-established|not-test-key|invalid-inventory|invalid-endpoint-code|invalid-event-groups|invalid-events|endpoint-mismatch|invalid-cursor|pagination-limit)$/.test(e.message)?e.message:"provider-or-validation-error");process.exitCode=1;}
}
