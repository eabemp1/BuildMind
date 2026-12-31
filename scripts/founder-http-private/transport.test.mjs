import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {actors,STAGE} from './journey.mjs';import {inspectionTransport,loginFixture} from './transport.mjs';
test('catalog inspector requests only explicitly named fixture and selected fields',async()=>{let called=0;const inspect=inspectionTransport({stage:STAGE,serviceKey:'invalid-dummy',fetcher:async(url,init)=>{called++;assert.equal(url.origin,STAGE);assert.equal(url.pathname,'/rest/v1/today_checkin_receipts');assert.equal(url.searchParams.get('user_id'),'eq.'+actors.A.user);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');return {ok:true,json:async()=>[]};}});await inspect('checkin',actors.A);assert.equal(called,1);await assert.rejects(inspect('checkin',{...actors.A}),/Fixture owner only/);await assert.rejects(inspect('auth.users',actors.A));assert.throws(()=>inspectionTransport({stage:'https://buildmind.live',serviceKey:'invalid-dummy'}));});
test('login verifies exact fixture identity, cookies and signed claims',async()=>{const fake=(url,key,opts)=>{assert.equal(url,STAGE);return {auth:{signInWithPassword:async()=>{opts.cookies.setAll([{name:'sb-test',value:'base64-fixture'}]);return {data:{user:{id:actors.A.user},session:{}}};},getUser:async()=>({data:{user:{id:actors.A.user}}}),getClaims:async()=>({data:{claims:{sub:actors.A.user,session_id:'dummy'}}})}};};const params={stage:STAGE,anonKey:'fixture-public',password:'not-a-secret',email:'founder-qa-000000000001@fixture.invalid',expectedId:actors.A.user,createServerClient:fake};assert.equal(await loginFixture(params),'sb-test=base64-fixture');await assert.rejects(loginFixture({...params,email:'someone@example.com'}));});
test('egress preload rejects expected fake model and arbitrary host without network',()=>{const r=spawnSync(process.execPath,['-r',new URL('./provider-egress.cjs',import.meta.url).pathname,'-e',`for(const url of ['https://api.groq.com/openai/v1/chat/completions','https://example.invalid/']){try{fetch(url);throw Error('not denied')}catch(e){if(e.message!=='fixture outbound request denied')throw e}}`],{env:{PATH:process.env.PATH,BM_FOUNDER_FIXTURE_EGRESS:'loopback',GROQ_API_KEY:'fixture-never-used'},encoding:'utf8'});assert.equal(r.status,0);assert.match(r.stderr,/BM_EXPECTED_FAKE_GROQ_DENIED/);assert.match(r.stderr,/BM_FIXTURE_EGRESS_BLOCKED/);});

test('returned fixture SSR client can cross the prior Auth-only guard for precisely scoped REST probes',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 const seen=[];
 const fake=(url,key,opts)=>{
  const db=createClient(url,key,{global:opts.global,auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  return {from:db.from.bind(db),auth:{signInWithPassword:async()=>{opts.cookies.setAll([{name:'sb-test',value:'base64-fixture'}]);return {data:{user:{id:actors.A.user},session:{}}};},getUser:async()=>({data:{user:{id:actors.A.user}}}),getClaims:async()=>({data:{claims:{sub:actors.A.user,session_id:'dummy'}}})}};
 };
 const params={stage:STAGE,anonKey:'fixture-public',password:'not-a-secret',email:'founder-qa-000000000001@fixture.invalid',expectedId:actors.A.user,createServerClient:fake,includeClient:true,fetcher:async(input,init)=>{
  const u=new URL(input);seen.push([u.pathname,init.method]);assert.equal(u.origin,STAGE);
  if(u.pathname==='/rest/v1/projects')return new Response(JSON.stringify([{id:actors.A.project}]),{status:200});
  return new Response(JSON.stringify({code:'42501',message:'permission denied'}),{status:403});
 }};
 const {client}=await loginFixture(params);
 const p=await client.from('projects').select('id').in('id',[actors.A.project,actors.B.project]);assert.equal(p.error,null);assert.equal(p.data[0].id,actors.A.project);
 const row={id:'f1dc2026-1230-4000-9000-000000000090',user_id:actors.A.user,project_id:actors.A.project,kind:'survey',title:'Denied fixture direct write',payload:{}};
 const d=await client.from('work_items').insert(row);assert.equal(d.error?.code,'42501');
 for(const result of [await client.from('projects').select('id').in('id',[actors.A.project]),await client.from('projects').select('*').in('id',[actors.A.project,actors.B.project]),await client.from('work_items').insert({...row,user_id:actors.B.user}),await client.from('work_items').insert({...row,title:'other'}),await client.from('founder_context').select('user_id')])assert.ok(result.error);
 assert.deepEqual(seen,[['/rest/v1/projects','GET'],['/rest/v1/work_items','POST']]);
 // Auth-only mode never allows REST, even for the review fixture.
 let captured;
 await loginFixture({...params,includeClient:false,createServerClient:(url,key,opts)=>{captured=opts.global.fetch;return fake(url,key,opts);}});
 await assert.rejects(captured(STAGE+'/rest/v1/projects?select=id&id=in.('+actors.A.project+','+actors.B.project+')',{method:'GET'}),/Fixture transport scope denied/);
});

test('locked real SSR client emits fixture cookies then uses only scoped Auth and two REST paths',async()=>{
 const {createServerClient}=await import('@supabase/ssr');
 const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const expiry=Math.floor(Date.now()/1000)+3600;
 const syntheticUser={id:actors.A.user,email:'founder-qa-000000000001@fixture.invalid',aud:'authenticated',role:'authenticated',created_at:'2026-12-31T00:00:00.000Z',app_metadata:{buildmind_staging_fixture:'bm-founder-http-f1dc2026-1230'},user_metadata:{}};
 const token=enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:actors.A.user,session_id:actors.A.dayOp,aud:'authenticated',role:'authenticated',exp:expiry,iat:expiry-3600})+'.'+Buffer.from('mock-signature-not-real').toString('base64url');
 const fakeSession={access_token:token,refresh_token:'fixture-mock-refresh',token_type:'bearer',expires_in:3600,expires_at:expiry,user:syntheticUser};
 const paths=[];
 const res=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{'content-type':'application/json'}});
 const auth=await loginFixture({stage:STAGE,anonKey:'fixture-public',password:'not-a-secret',email:syntheticUser.email,expectedId:actors.A.user,createServerClient,includeClient:true,fetcher:async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,STAGE);paths.push(u.pathname);
  if(u.pathname==='/auth/v1/token')return res(fakeSession);
  if(u.pathname==='/auth/v1/user')return res(syntheticUser);
  if(u.pathname==='/rest/v1/projects'){assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+token);return res([{id:actors.A.project}]);}
  if(u.pathname==='/rest/v1/work_items')return res({code:'42501',message:'permission denied'},403);
  throw Error('unexpected mock endpoint');
 }});
 assert.ok(auth.cookie.includes('sb-aivqbmgecuwrhwqstnbz-auth-token'));assert.equal(auth.sessionId,actors.A.dayOp);
 const projects=await auth.client.from('projects').select('id').in('id',[actors.A.project,actors.B.project]);assert.equal(projects.error,null);assert.deepEqual(projects.data,[{id:actors.A.project}]);
 const denied=await auth.client.from('work_items').insert({id:'f1dc2026-1230-4000-9000-000000000090',user_id:actors.A.user,project_id:actors.A.project,kind:'survey',title:'Denied fixture direct write',payload:{}});assert.equal(denied.error.code,'42501');
 assert.ok(paths.includes('/auth/v1/token')&&paths.includes('/auth/v1/user'));assert.deepEqual(paths.filter(p=>p.startsWith('/rest/')),['/rest/v1/projects','/rest/v1/work_items']);
});
