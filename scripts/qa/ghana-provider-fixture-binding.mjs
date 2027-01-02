// Pure bindings and injectable local Auth fixture. No provider access or launch.
import {randomUUID,randomBytes} from 'node:crypto';
import {approval,exactOrigin} from './ghana-provider-preflight.mjs';
const MARKER='ghana-paystack-local-auth-v1', UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const tables=['paystack_checkout_commitments','paystack_paid_receipts','paystack_momo_commitments','paystack_momo_receipts','paystack_momo_adjustments'];
const insist=(x,l)=>{if(!x)throw Error('fixture-'+l);return x;};
function local(raw,protocol){
 const u=new URL(raw);insist(u.protocol===protocol&&u.hostname==='127.0.0.1'&&u.port&&!u.search&&!u.hash,'nonlocal-url');return u;
}
export function validateLocalStack(raw,listenerRows){
 insist(raw?.runtime==='native'&&raw.env,'native-unqualified');
 const e=raw.env,api=local(e.API_URL,'http:'),db=local(e.DB_URL,'postgresql:');
 insist(api.pathname==='/'&&!api.username&&!api.password&&db.username==='postgres'&&db.pathname==='/postgres'&&!!db.password&&api.port!==db.port,'identity');
 for(const port of [api.port,db.port]){
  const found=listenerRows.filter(x=>x.endsWith(':'+port));
  insist(found.length&&found.every(x=>x==='127.0.0.1:'+port||x==='[::1]:'+port),'nonloopback-listener');
 }
 insist(typeof e.ANON_KEY==='string'&&typeof e.SERVICE_ROLE_KEY==='string'&&e.ANON_KEY&&e.SERVICE_ROLE_KEY&&e.ANON_KEY!==e.SERVICE_ROLE_KEY,'local-role-material');
 return Object.freeze({api:api.origin,dbPort:db.port,anon:e.ANON_KEY,service:e.SERVICE_ROLE_KEY});
}
export function buildEnvironment({env,stack,origin,port,home,path}){
 approval(env);exactOrigin(origin);const checked=local(stack?.api,'http:');insist(checked.pathname==='/'&&!checked.username&&!checked.password&&typeof stack?.anon==='string'&&typeof stack?.service==='string'&&stack.anon&&stack.service&&stack.anon!==stack.service,'stack-invalid');insist(Number.isInteger(port)&&port>=1024&&port<=65535&&typeof home==='string'&&home.startsWith('/')&&typeof path==='string','build-config');
 // Construct allowlist from scratch. No inherited provider or repo credentials.
 return {PATH:path,HOME:home,CI:'1',NODE_ENV:'production',APP_URL:origin,NEXT_PUBLIC_APP_URL:origin,NEXT_PUBLIC_SUPABASE_URL:stack.api,NEXT_PUBLIC_SUPABASE_ANON_KEY:stack.anon,SUPABASE_SERVICE_ROLE_KEY:stack.service,PORT:String(port),BM_JOBS:'off',GROQ_API_KEY:'fixture-no-access-not-a-key',NEXT_TELEMETRY_DISABLED:'1',PAYSTACK_PAYMENT_PAUSED:'true'};
}
export function runtimeEnvironment({env,stack,origin,port,home,path,owner,phase='paused',signedPing=false}){
 const p=approval(env),base=buildEnvironment({env,stack,origin,port,home,path});
 const legacy=env.GITHUB_REF_NAME==='test/ghana-paystack-actual-20270102'&&env.BM_QA_LEGACY_SIGNATURE==='1'&&!env.PAYSTACK_WEBHOOK_SIGNING_SECRET;
 insist(UUID.test(owner??'')&&env.PAYSTACK_PROVIDER_MODE==='test'&&/^sk_test_[A-Za-z0-9_-]{12,}$/.test(env.PAYSTACK_SECRET_KEY??'')&&(legacy||/^whsec_[A-Za-z0-9_-]{12,}$/.test(env.PAYSTACK_WEBHOOK_SIGNING_SECRET??''))&&!env.BUILDMIND_PAYSTACK_PRODUCTION_MODE&&!env.POLAR_ACCESS_TOKEN&&!env.POLAR_SANDBOX_ACCESS_TOKEN,'test-credential-mode');
 insist(/^PLN_[A-Za-z0-9]+$/.test(env.BM_TEST_PLAN_CODE??'')&&/^[1-9][0-9]{0,9}$/.test(env.BM_TEST_AMOUNT_MINOR??'')&&Number(env.BM_TEST_AMOUNT_MINOR)<=2147483647,'test-quote');
 insist(phase==='paused'||phase==='admitted'&&signedPing===true,'ingress-not-qualified');
 return {...base,SUPABASE_SERVICE_ROLE_KEY:stack.service,PAYSTACK_PROVIDER_MODE:'test',BUILDMIND_PAYSTACK_TEST_MODE:'1',PAYSTACK_TEST_APP_ORIGIN:origin,PAYSTACK_TEST_SUPABASE_ORIGIN:stack.api,PAYSTACK_TEST_QA_USER_ID:owner,PAYSTACK_SECRET_KEY:env.PAYSTACK_SECRET_KEY,...(legacy?{}:{PAYSTACK_WEBHOOK_SIGNING_SECRET:env.PAYSTACK_WEBHOOK_SIGNING_SECRET}),PAYSTACK_BUILDER_PLAN_CODE:env.BM_TEST_PLAN_CODE,PAYSTACK_AMOUNT_BUILDER:env.BM_TEST_AMOUNT_MINOR,...(phase==='admitted'?{PAYSTACK_PAYMENT_PAUSED:'false',BUILDMIND_PAYSTACK_TEST_INGRESS_VERIFIED:'1',...(p.instrument==='momo'?{BUILDMIND_PAYSTACK_MOMO_TEST:'1',BUILDMIND_PAYSTACK_MOMO_PROCESSING:'1',BUILDMIND_PAYSTACK_MOMO_CHECKOUT:'1'}:{})}:{})};
}
const ok=(r,l)=>{insist(!r.error,l);return r.data;};
export async function createFreshOwner({stack,makeAdmin,makeOwner}){
 const u=local(stack?.api,'http:');insist(u.pathname==='/'&&!u.username&&!u.password&&stack.anon&&stack.service&&stack.anon!==stack.service,'stack-invalid');
 const admin=makeAdmin(stack.api,stack.service),jar=new Map();
 const marker=ok(await admin.from('__buildmind_ghana_qa_fixture').select('fixture').eq('id',1).single(),'marker');
 insist(marker?.fixture===MARKER,'wrong-marker');
 const list=async()=>ok(await admin.auth.admin.listUsers({page:1,perPage:2}),'auth-inventory').users;
 const empty=async()=>{for(const table of tables){const r=await admin.from(table).select('*',{count:'exact',head:true});insist(!r.error&&r.count===0,'nonempty-ledger');}};
 insist((await list()).length===0,'owner-already-exists');await empty();
 let id;
 try{
  const email='bm-qa-'+randomUUID()+'@example.invalid',password=randomBytes(32).toString('base64url')+'Aa1!';
  const created=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),'owner-create').user;
  id=created?.id;insist(UUID.test(id??'')&&created.email_confirmed_at,'owner-identity');
  ok(await admin.from('founder_context').insert({user_id:id,trial_started_at:'2000-01-01T00:00:00Z',trial_ends_at:'2000-01-01T00:00:00Z',trial_expired:true}),'spent-trial');
  ok(await admin.from('subscriptions').insert({user_id:id,plan:'free',status:'free'}),'free-owner');
  const owner=makeOwner(stack.api,stack.anon,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:xs=>{for(const {name,value,options} of xs){if(options?.maxAge===0)jar.delete(name);else jar.set(name,value);}}}});
  const signed=ok(await owner.auth.signInWithPassword({email,password}),'sign-in');
  insist(signed?.user?.id===id&&jar.size>0,'ssr-cookie');
  const confirmed=ok(await owner.auth.getUser(),'get-user');
  insist(confirmed?.user?.id===id,'ssr-identity');
  const row=ok(await owner.from('subscriptions').select('user_id,plan,status').eq('user_id',id).single(),'own-row');
  insist(row?.user_id===id&&row.plan==='free'&&row.status==='free','own-row-mismatch');
  return Object.freeze({id,email,cookies:()=>[...jar].map(([name,value])=>({name,value})),async cleanup(){jar.clear();ok(await admin.auth.admin.deleteUser(id),'owner-delete');insist((await list()).length===0,'owner-cleanup-unverified');}});
 }catch{if(id&&UUID.test(id))await admin.auth.admin.deleteUser(id);throw Error('fresh-owner-held');}
}
