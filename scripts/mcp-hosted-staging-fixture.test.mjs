import{test}from"node:test";
import assert from"node:assert/strict";
import{randomBytes,randomUUID}from"node:crypto";
import{SignJWT}from"jose";
import{STAGING_URL,STAGING_ISSUER,stagingIdentity,validateStagingEnvironment,createHostedFixture}from"./mcp-hosted-staging-fixture.mjs";
const env={BM_HOSTED_STAGING_APPROVED:"aivqbmgecuwrhwqstnbz",GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:"eabemp1/BuildMind",GITHUB_REF:"refs/heads/test/mcp-hosted-staging-http-20261230",GITHUB_EVENT_NAME:"push",GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:"999999999",NEXT_PUBLIC_SUPABASE_URL:STAGING_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY:"sb_publishable_fixture-not-real",BM_STAGING_TEMP_SECRET:"sb_secret_fixture-not-real"};
test("exact staging, deterministic recovery IDs, modern keys and branch first-attempt gates",()=>{
  const a=validateStagingEnvironment(env);assert.deepEqual(a,stagingIdentity("999999999","1"));assert.notEqual(a.users[0],a.users[1]);
  for(const changes of [{NEXT_PUBLIC_SUPABASE_URL:"https://production.invalid"},{NEXT_PUBLIC_SUPABASE_URL:STAGING_URL+"/"},{BM_STAGING_TEMP_SECRET:"eyJ.legacy.jwt"},{NEXT_PUBLIC_SUPABASE_ANON_KEY:"legacy"},{GITHUB_RUN_ATTEMPT:"2"},{GITHUB_REF:"refs/heads/main"},{GITHUB_REPOSITORY:"fork/BuildMind"},{GITHUB_EVENT_NAME:"pull_request_target"},{GITHUB_ACTIONS:"false"},{GITHUB_RUN_ID:"../bad"},{OPENAI_API_KEY:"never"},{GROQ_API_KEY:"never"},{GITHUB_TOKEN:"never"},{SUPABASE_SERVICE_ROLE_KEY:"never"},{BM_HOSTED_STAGING_APPROVED:"no"}])assert.throws(()=>validateStagingEnvironment({...env,...changes}));
});
function mock({collision=false,lose=false,ignoreId=false}={}){
  const users=new Map(),tokens=new Map(),tables=new Map(),writes=[],hmac=randomBytes(32);
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
  const cnt=n=>new Response(null,{status:200,headers:{"content-range":n?`0-${n-1}/${n}`:"*/0"}});
  const matches=(row,q)=>[...q].every(([k,v])=>["select","order","limit"].includes(k)||k.includes(".")?true:v.startsWith("eq.")?String(row[k])===v.slice(3):v.startsWith("in.(")?v.slice(4,-1).split(",").includes(String(row[k])):v.startsWith("gte.")?Number(row[k])>=Number(v.slice(4)):true);
  async function fetchMock(input,init){
    const req=new Request(input,init),url=new URL(req.url),p=url.pathname,m=req.method;
    assert.equal(url.origin,STAGING_URL);assert.equal(req.redirect,"error");
    const service=req.headers.get("apikey")===env.BM_STAGING_TEMP_SECRET,user=tokens.get(req.headers.get("authorization")?.replace(/^Bearer /,""));
    if(p==="/auth/v1/admin/users"&&m==="POST"){
      assert.ok(service);writes.push("auth-create");const f=await req.json();assert.ok(f.email_confirm&&f.email.endsWith("@fixture.invalid"));
      const u={id:ignoreId?randomUUID():f.id,email:f.email,role:"authenticated",aud:"authenticated",created_at:new Date().toISOString(),is_anonymous:false,app_metadata:f.app_metadata,user_metadata:{}};
      users.set(u.id,{u,password:f.password});if(lose)throw Error("simulated response loss");return json(u);
    }
    if(p==="/auth/v1/token"&&m==="POST"){
      assert.ok(!service);const f=await req.json(),u=[...users.values()].find(x=>x.u.email===f.email&&x.password===f.password);assert.ok(u);
      const t=await new SignJWT({session_id:randomUUID(),role:"authenticated",is_anonymous:false}).setProtectedHeader({alg:"HS256",typ:"JWT"}).setIssuer(STAGING_URL+"/auth/v1").setAudience("authenticated").setSubject(u.u.id).setIssuedAt().setExpirationTime("1h").sign(hmac);
      tokens.set(t,u.u);return json({access_token:t,refresh_token:randomBytes(24).toString("hex"),token_type:"bearer",expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:u.u});
    }
    if(p==="/auth/v1/user"&&m==="GET")return user?json(user):json({code:"bad_jwt",msg:"denied"},401);
    if(p.startsWith("/auth/v1/admin/users/")){
      assert.ok(service);const id=p.split("/").at(-1);
      if(m==="GET")return users.has(id)?json(users.get(id).u):json({code:"user_not_found",msg:"not found"},404);
      if(m==="DELETE"){writes.push("auth-delete");users.delete(id);return json({});}
    }
    assert.ok(p.startsWith("/rest/v1/"));const table=p.split("/").at(-1),rows=tables.get(table)??[];
    if(m==="HEAD"){assert.ok(service);return cnt(collision&&table==="ip_rate_limits"?1:rows.filter(r=>matches(r,url.searchParams)).length);}
    if(m==="POST"){assert.ok(service);writes.push("insert:"+table);const r=await req.json();tables.set(table,[...rows,...(Array.isArray(r)?r:[r])]);return new Response(null,{status:201});}
    if(m==="DELETE"){assert.ok(service&&[...url.searchParams].some(([k])=>k!=="select"));writes.push("delete:"+table);tables.set(table,rows.filter(r=>!matches(r,url.searchParams)));return new Response(null,{status:204});}
    if(m==="GET"){if(!service&&table==="chatgpt_mcp_grants")return json({code:"42501",message:"denied"},403);return json(rows.filter(r=>matches(r,url.searchParams)&&(service||r.user_id===user?.id)));}
    throw Error("unexpected mock operation");
  }
  return{fetchMock,users,tables,writes};
}
async function using(options,fn){const old=globalThis.fetch,m=mock(options);globalThis.fetch=m.fetchMock;try{await fn(m);}finally{globalThis.fetch=old;}}
test("actual SDK/SSR with mocked transport: two-owner and distinct session cookies, exact cleanup",()=>using({},async m=>{
  const tracked=[],f=createHostedFixture(env,v=>{tracked.push(v);return v;}),r=await f.setup();
  assert.notEqual(r.A,r.B);assert.notEqual(r.cookies.A,r.cookies.switched);assert.equal(m.users.size,2);assert.equal(m.tables.get("projects").length,2);
  assert.ok(tracked.includes(env.BM_STAGING_TEMP_SECRET));assert.ok(tracked.some(v=>v.startsWith("sb-")&&v.includes("auth-token")));
  f.markRuntimeStarted();m.tables.set("ip_rate_limits",[{key:"mcp-issuer:global",window_start:Math.floor(Date.now()/60000)*60},{key:"unrelated",window_start:0}]);m.tables.set("chatgpt_mcp_issuer_objects",[{issuer:STAGING_ISSUER},{issuer:"https://other.invalid"}]);
  await f.cleanup();assert.equal(m.users.size,0);assert.equal(m.tables.get("projects").length,0);assert.deepEqual(m.tables.get("ip_rate_limits"),[{key:"unrelated",window_start:0}]);assert.deepEqual(m.tables.get("chatgpt_mcp_issuer_objects"),[{issuer:"https://other.invalid"}]);
}));
test("fixed global limiter collision aborts without writes",()=>using({collision:true},async m=>{const f=createHostedFixture(env,x=>x);await assert.rejects(f.setup(),/global issuer limiter/);await f.cleanup();assert.deepEqual(m.writes,[]);}));
test("lost create response is exact-ID recoverable",()=>using({lose:true},async m=>{const f=createHostedFixture(env,x=>x);await assert.rejects(f.setup(),/synthetic Auth create unconfirmed/);await f.cleanup();assert.equal(m.users.size,0);assert.ok(m.writes.includes("auth-delete"));assert.ok(!m.writes.includes("delete:chatgpt_mcp_issuer_objects"));}));
test("unexpected Auth ID aborts; only exact returned marker-confirmed fixture recovered",()=>using({ignoreId:true},async m=>{const f=createHostedFixture(env,x=>x);await assert.rejects(f.setup(),/unexpected synthetic Auth identity/);await f.cleanup();assert.equal(m.users.size,0);assert.ok(!m.writes.includes("insert:projects"));}));
