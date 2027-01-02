// Test-only instrumented guard. The original endpoint, owner and amount
// restrictions are retained. Diagnostics contain a closed vocabulary only.
const fs=require('node:fs'),path=require('node:path');
const {classifyProviderInit}=require('./checkout-hold-classification.cjs');
const initial=global.fetch;
const allowedLocal=new Set([process.env.NEXT_PUBLIC_SUPABASE_URL,'http://127.0.0.1:'+process.env.PORT]);
const validCode=(s)=>typeof s==='string'&&/^sk_test_[A-Za-z0-9_-]{12,}$/.test(s);
const diagnostic=process.env.HOME&&path.basename(process.env.HOME)==='home'?path.join(process.env.HOME,'momo-init-diagnostic.json'):null;
let initializeCount=0;
function record(v){
 if(!diagnostic)return;
 try{fs.writeFileSync(diagnostic+'.tmp',JSON.stringify(v),{mode:0o600});fs.renameSync(diagnostic+'.tmp',diagnostic)}catch{/* never relax the gate */}
}
async function safeSnapshot(res,reference){
 // Parse a bounded clone only; leave the original response untouched.
 let reader,size=0,chunks=[];
 try{reader=res.clone().body?.getReader();if(!reader)throw Error('no-body');
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){void reader.cancel().catch(()=>{});throw Error('large-body')}chunks.push(Buffer.from(value))}
  return classifyProviderInit(res.status,JSON.parse(Buffer.concat(chunks).toString('utf8')),reference);
 }catch{return classifyProviderInit(res.status,null,reference)}
}
global.fetch=async function(input,init){
 const u=new URL(typeof input==='string'||input instanceof URL?input:input.url),method=(init?.method??input?.method??'GET').toUpperCase();
 if(allowedLocal.has(u.origin))return initial(input,init);
 if(u.origin!=='https://api.paystack.co'||u.username||u.password||u.search||u.hash||!validCode(process.env.PAYSTACK_SECRET_KEY)||new Headers(init?.headers).get('Authorization')!=='Bearer '+process.env.PAYSTACK_SECRET_KEY)throw Error('test-network-denied');
 if(method==='GET'&&(/^\/plan\/PLN_qfvtr25djo7sobv$/.test(u.pathname)||/^\/transaction\/verify\/bm-momo-[0-9a-f-]{36}$/.test(u.pathname)))return initial(input,{...init,redirect:'error'});
 if(method!=='POST'||u.pathname!=='/transaction/initialize')throw Error('test-network-denied');
 if(++initializeCount!==1)throw Error('test-network-init-repeat');
 let b;try{b=JSON.parse(init.body)}catch{record({phase:'body-invalid'});throw Error('test-network-invalid')}
 if(b.currency!=='GHS'||b.amount!==200||b.channels?.length!==1||b.channels[0]!=='mobile_money'||b.plan!==undefined||!/^bm-momo-[0-9a-f-]{36}$/.test(b.reference)||!/^bm-qa-[0-9a-f-]{36}@example.invalid$/.test(b.email)){record({phase:'body-denied'});throw Error('test-network-guard')}
 record({phase:'provider-started'});
 let res;
 try{res=await initial(input,{...init,redirect:'error'});}
 catch{record({phase:'provider-transport-error'});throw Error('test-network-transport-error')}
 // The clone is bounded and diagnostics never contain raw response data.
 record({phase:'provider-response',...await safeSnapshot(res,b.reference)});
 return res;
};
