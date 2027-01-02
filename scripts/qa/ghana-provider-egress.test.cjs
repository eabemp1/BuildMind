const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const guard=path.join(__dirname,'ghana-provider-egress.cjs');
const fixture=`
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const scenario=process.argv[1],guard=process.argv[2],home=process.env.HOME;
const key='sk_test_fakefixtureonly00000000000000';
process.env.PAYSTACK_SECRET_KEY=key;process.env.PAYSTACK_BUILDER_PLAN_CODE='PLN_fixture';process.env.PAYSTACK_TEST_QA_USER_ID='11111111-1111-4111-8111-111111111111';process.env.PAYSTACK_TEST_APP_ORIGIN='https://fixture.trycloudflare.com';
process.env.NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54321';process.env.PORT='3017';
let calls=0;
const ref='bm-momo-11111111-1111-1111-1111-111111111111';
const fakeEmail='bm-qa-11111111-1111-1111-1111-111111111111@example.invalid';
global.fetch=async (u,opt)=>{calls++; if(scenario==='transport')throw Error('secret should never escape');
 if(scenario==='email')return Response.json({status:false,message:'Invalid email '+fakeEmail},{status:400});
 if(scenario==='success')return Response.json({status:true,data:{reference:ref,authorization_url:'https://checkout.paystack.com/fixture_only'}});
 if(scenario==='large')return new Response('x'.repeat(70000),{status:502});
 throw Error('mock should not be called');
};
require(guard);
const body={currency:'GHS',amount:200,channels:['mobile_money'],reference:ref,email:fakeEmail,callback_url:process.env.PAYSTACK_TEST_APP_ORIGIN+'/upgrade',metadata:{user_id:process.env.PAYSTACK_TEST_QA_USER_ID,plan:'builder',payment_kind:'builder_calendar_month_momo',buildmind_commitment_reference:ref}};
const req=(b=body,authorization='Bearer '+key,url='https://api.paystack.co/transaction/initialize')=>fetch(url,{method:'POST',headers:{Authorization:authorization},body:JSON.stringify(b)});
(async()=>{
 if(scenario==='plan-deny'){await assert.rejects(fetch('https://api.paystack.co/plan/PLN_other',{headers:{Authorization:'Bearer '+key}}));assert.equal(calls,0);}
 else if(scenario==='owner-deny'){await assert.rejects(req({...body,metadata:{...body.metadata,user_id:'other'}}));assert.equal(calls,0);}
 else if(scenario==='verify-deny'){await assert.rejects(fetch('https://api.paystack.co/transaction/verify/'+ref,{headers:{Authorization:'Bearer '+key}}));assert.equal(calls,0);}
 else if(scenario==='denied'){await assert.rejects(req({...body,amount:201}));assert.equal(calls,0);}
 else if(scenario==='auth'){await assert.rejects(req(body,'Bearer sk_live_fake'));assert.equal(calls,0);}
 else if(scenario==='host'){await assert.rejects(req(body,'Bearer '+key,'https://private.invalid/transaction/initialize'));assert.equal(calls,0);}
 else if(scenario==='transport'){await assert.rejects(req(),/test-network-transport-error/);assert.equal(calls,1);}
 else {const res=await req();assert.equal(calls,1);
  if(scenario==='success'){assert.equal((await res.json()).data.reference,ref);await assert.rejects(req(),/test-network-init-repeat/);assert.equal(calls,1);}
  else if(scenario==='email'){assert.equal((await res.json()).status,false);}
  else if(scenario==='large'){assert.equal((await res.text()).length,70000);}
 }
 const f=path.join(home,'momo-init-diagnostic.json');const raw=fs.existsSync(f)?fs.readFileSync(f,'utf8'):null;
 if(raw){assert.ok(!raw.includes(key));assert.ok(!raw.includes(fakeEmail));assert.ok(!raw.includes(ref));assert.ok(!raw.includes('https://checkout.paystack.com'));assert.ok(!raw.includes('secret should never escape'));}
 process.stdout.write(JSON.stringify({calls,diagnostic:raw?JSON.parse(raw):null}));
})().catch(e=>{console.error(e);process.exitCode=1});
`;
function scenario(name){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bm-egress-offline-'));const home=path.join(dir,'home');fs.mkdirSync(home);try{const r=spawnSync(process.execPath,['-e',fixture,name,guard],{env:{...process.env,HOME:home},encoding:'utf8',timeout:5000});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);}finally{fs.rmSync(dir,{recursive:true,force:true})}}
test('one successful mock initialize; second refused, original intact',()=>{const r=scenario('success');assert.equal(r.calls,1);assert.equal(r.diagnostic.phase,'provider-response');assert.equal(r.diagnostic.referenceMatches,true);assert.equal(r.diagnostic.hostedUrlShape,true);});
test('mock invalid email classified without raw email',()=>{const r=scenario('email');assert.equal(r.diagnostic.httpStatus,400);assert.equal(r.diagnostic.category,'email-validation');});
test('guard rejects unapproved amount before mock network',()=>{const r=scenario('denied');assert.equal(r.calls,0);assert.equal(r.diagnostic.phase,'body-denied');});
test('guard rejects live authorization before mock network',()=>{assert.equal(scenario('auth').calls,0)});
test('guard rejects unknown host before mock network',()=>{assert.equal(scenario('host').calls,0)});
test('transport failure emits only static phase',()=>{assert.deepEqual(scenario('transport').diagnostic,{phase:'provider-transport-error'})});
test('oversized mock response remains available; diagnostic bounded',()=>{const r=scenario('large');assert.equal(r.diagnostic.httpStatus,502);assert.equal(r.diagnostic.category,'absent')});

test('unapproved plan lookup is refused before transport',()=>assert.equal(scenario('plan-deny').calls,0));

test('wrong owner metadata denied before transport',()=>assert.equal(scenario('owner-deny').calls,0));
test('verification before exact committed initialization denied',()=>assert.equal(scenario('verify-deny').calls,0));
