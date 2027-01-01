// Credential-free fixture only; no external fetch can reach the merchant.
// Only the exact local Supabase or app and two synthetically answered API
// shapes are allowed. Fake checkout URL is never opened or submitted.
const initial=global.fetch;const allowed=new Set([process.env.NEXT_PUBLIC_SUPABASE_URL,'http://127.0.0.1:'+process.env.PORT]);
const fixture='sk_test_offlinefixtureonly000000000';
global.fetch=async function(input,init){
 const u=new URL(typeof input==='string'||input instanceof URL?input:input.url),method=(init?.method??input?.method??'GET').toUpperCase();
 if(allowed.has(u.origin))return initial(input,init);
 if(u.origin!=='https://api.paystack.co'||u.username||u.password||u.search||u.hash||process.env.PAYSTACK_SECRET_KEY!==fixture||new Headers(init?.headers).get('Authorization')!=='Bearer '+fixture)throw Error('offline-egress-denied');
 if(method==='GET'&&u.pathname==='/plan/PLN_qfvtr25djo7sobv')return Response.json({status:true,data:{domain:'test',plan_code:'PLN_qfvtr25djo7sobv',interval:'monthly',currency:'GHS',amount:200}});
 if(method==='POST'&&u.pathname==='/transaction/initialize'){
  const b=JSON.parse(init.body);if(b.currency!=='GHS'||b.amount!==200||b.channels?.length!==1||b.channels[0]!=='mobile_money'||b.plan!==undefined||!/^bm-momo-[0-9a-f-]{36}$/.test(b.reference)||!/^bm-qa-[0-9a-f-]{36}@example.invalid$/.test(b.email))throw Error('offline-body-denied');
  return Response.json({status:true,data:{reference:b.reference,authorization_url:'https://checkout.paystack.com/offline_fixture_only'}});
 }
 throw Error('offline-egress-denied');
};
