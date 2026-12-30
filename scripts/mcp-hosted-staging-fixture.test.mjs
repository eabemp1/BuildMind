import{test}from"node:test";
import assert from"node:assert/strict";
import{randomBytes,randomUUID}from"node:crypto";
import{spawnSync}from"node:child_process";
import{mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync}from"node:fs";
import{tmpdir}from"node:os";
import{join}from"node:path";
import{fileURLToPath}from"node:url";
import{SignJWT}from"jose";
import{STAGING_URL,STAGING_ISSUER,stagingIdentity,validateStagingEnvironment,createHostedFixture,HOSTED_PREFLIGHT_CODES,hostedPreflightCode}from"./mcp-hosted-staging-fixture.mjs";
const env={BM_HOSTED_STAGING_APPROVED:"aivqbmgecuwrhwqstnbz",GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:"eabemp1/BuildMind",GITHUB_REF:"refs/heads/test/mcp-hosted-staging-http-20261230-final",GITHUB_EVENT_NAME:"push",GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:"999999999",NEXT_PUBLIC_SUPABASE_URL:STAGING_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY:"sb_publishable_fixture-not-real",BM_STAGING_TEMP_SECRET:"sb_secret_fixture-not-real"};
test("exact staging, deterministic recovery IDs, modern keys and branch first-attempt gates",()=>{
  const a=validateStagingEnvironment(env);assert.deepEqual(a,stagingIdentity("999999999","1"));assert.notEqual(a.users[0],a.users[1]);
  for(const changes of [{NEXT_PUBLIC_SUPABASE_URL:"https://production.invalid"},{NEXT_PUBLIC_SUPABASE_URL:STAGING_URL+"/"},{BM_STAGING_TEMP_SECRET:"eyJ.legacy.jwt"},{NEXT_PUBLIC_SUPABASE_ANON_KEY:"legacy"},{GITHUB_RUN_ATTEMPT:"2"},{GITHUB_REF:"refs/heads/main"},{GITHUB_REPOSITORY:"fork/BuildMind"},{GITHUB_EVENT_NAME:"pull_request_target"},{GITHUB_ACTIONS:"false"},{GITHUB_RUN_ID:"../bad"},{OPENAI_API_KEY:"never"},{GROQ_API_KEY:"never"},{GITHUB_TOKEN:"never"},{SUPABASE_SERVICE_ROLE_KEY:"never"},{BM_HOSTED_STAGING_APPROVED:"no"}])assert.throws(()=>validateStagingEnvironment({...env,...changes}));
});
test("pre-init codes distinguish absent from malformed credentials without retaining any input",()=>{
  for(const [changes,code] of [
    [{BM_STAGING_TEMP_SECRET:undefined},"MISSING_STAGING_SECRET"],
    [{BM_STAGING_TEMP_SECRET:""},"MISSING_STAGING_SECRET"],
    [{BM_STAGING_TEMP_SECRET:"not-a-real-key-sensitive-test-marker"},"INVALID_STAGING_SECRET_FORMAT"],
    [{NEXT_PUBLIC_SUPABASE_ANON_KEY:""},"MISSING_STAGING_PUBLISHABLE_KEY"],
    [{NEXT_PUBLIC_SUPABASE_ANON_KEY:"legacy-dummy"},"INVALID_STAGING_PUBLISHABLE_KEY_FORMAT"],
    [{GITHUB_REF:"refs/heads/main"},"HOSTED_CONTEXT_MISMATCH"],
    [{NEXT_PUBLIC_SUPABASE_URL:"https://wrong.invalid"},"HOSTED_STAGING_URL_MISMATCH"],
    [{OPENAI_API_KEY:"never"},"UNEXPECTED_INHERITED_CREDENTIAL"],
    [{GITHUB_RUN_ID:"not-numeric"},"HOSTED_RUN_ID_INVALID"],
  ])assert.throws(()=>validateStagingEnvironment({...env,...changes}),e=>hostedPreflightCode(e)===code&&e.message===code&&!e.message.includes("test-marker"));
  assert.equal(hostedPreflightCode(Error("never echo upstream text")),"HOSTED_PREINIT_UNKNOWN");
});
test("workflow early shell-only credential-context check has fixed output and no vars fallback",()=>{
  const yaml=readFileSync(new URL("../.github/workflows/mcp-hosted-staging-http.yml",import.meta.url),"utf8");
  const begin=yaml.indexOf("      - name: Early protected credential-context check"),end=yaml.indexOf("      - name: Install locked dependencies");
  assert.ok(begin>yaml.indexOf("      - name: Verify exact reviewed source")&&end>begin);
  const block=yaml.slice(begin,end),run=block.split("        run: |\n")[1].split("\n").filter(Boolean).map(l=>l.slice(10)).join("\n");
  assert.ok(block.includes("${{ secrets.BM_STAGING_TEMP_SECRET }}"));
  assert.ok(!yaml.includes("${{ vars.BM_STAGING_TEMP_SECRET }}"));
  assert.ok(HOSTED_PREFLIGHT_CODES.every(code=>yaml.includes('"'+code+'"')));
  for(const [value,status,text] of [["",1,"MISSING_STAGING_SECRET"],["legacy-dummy-private-marker",1,"INVALID_STAGING_SECRET_FORMAT"],["sb_secret_dummy_private_marker",0,"PASS: protected staging secret context is nonempty"]]){
    const r=spawnSync("bash",["-c",run],{encoding:"utf8",env:{PATH:process.env.PATH,BM_STAGING_TEMP_SECRET:value}});
    assert.equal(r.status,status);assert.ok(r.stdout.includes(text));assert.equal(r.stderr,"");
    if(value)assert.ok(!r.stdout.includes(value));
  }
});
test("actual --hosted entry returns static preflight codes before any network",()=>{
  const cwd=mkdtempSync(join(tmpdir(),"mcp-preinit-test-")),script=fileURLToPath(new URL("./smoke-chatgpt-mcp-issuer-next.mjs",import.meta.url));
  function fail(changes,code){
    const r=spawnSync(process.execPath,[script,"--hosted"],{encoding:"utf8",cwd,env:{PATH:process.env.PATH,HOME:process.env.HOME,...env,...changes},timeout:15000});
    assert.equal(r.status,1);
    assert.equal(r.stderr.trim(),"FAIL: hosted staging preflight: "+code);
    assert.equal(r.stdout,"");
  }
  try{
    fail({BM_STAGING_TEMP_SECRET:""},"MISSING_STAGING_SECRET");
    fail({BM_STAGING_TEMP_SECRET:"legacy-dummy-marker"},"INVALID_STAGING_SECRET_FORMAT");
    fail({},"HOSTED_BUILD_FILES_UNAVAILABLE");
    const entry=join(cwd,".next/server/pages/api/mcp-issuer");
    mkdirSync(entry,{recursive:true});mkdirSync(join(cwd,".next/server/chunks"),{recursive:true});
    writeFileSync(join(entry,"[...path].js"),"wrong synthetic build sentinel");
    fail({},"HOSTED_BUILD_PUBLIC_CONFIG_MISMATCH");
    writeFileSync(join(cwd,".env.local"),"DUMMY=not-real");
    fail({},"HOSTED_ENV_FILE_PRESENT");
  }finally{rmSync(cwd,{recursive:true,force:true});}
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

test("fixed fixture sentinel is required at production startup, inherited provider keys stay rejected",()=>{
  const root=fileURLToPath(new URL("../",import.meta.url));
  const script='import("./lib/env.ts").then(m=>{m.validateEnv();console.log("PASS")}).catch(e=>{console.error(String(e.message).includes("GROQ_API_KEY")?"MISSING_REQUIRED_GROQ_ENV":"UNKNOWN");process.exitCode=1})';
  const runtime={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"production",NEXT_PUBLIC_SUPABASE_URL:"https://localhost:38443",NEXT_PUBLIC_SUPABASE_ANON_KEY:"sb_publishable_dummy-not-real",SUPABASE_SERVICE_ROLE_KEY:"sb_secret_dummy-not-real"};
  const bad=spawnSync(process.execPath,["--experimental-strip-types","--input-type=module","-e",script],{cwd:root,encoding:"utf8",env:runtime});
  assert.equal(bad.status,1);assert.match(bad.stderr,/MISSING_REQUIRED_GROQ_ENV/);
  const good=spawnSync(process.execPath,["--experimental-strip-types","--input-type=module","-e",script],{cwd:root,encoding:"utf8",env:{...runtime,GROQ_API_KEY:"fixture-never-used"}});
  assert.equal(good.status,0);assert.equal(good.stdout.trim(),"PASS");
  assert.throws(()=>validateStagingEnvironment({...env,GROQ_API_KEY:"fixture-never-used"}));
});
test("test preload refuses both fetch and raw sockets to external endpoints before connection",()=>{
  const preload=fileURLToPath(new URL("./mcp-hosted-staging-egress.cjs",import.meta.url));
  // No network traffic: forbidden.test is rejected synchronously before DNS or socket connect.
  const script='const net=require("node:net");for(const f of [()=>fetch("https://api.groq.com/openai/v1/chat/completions"),()=>net.connect({host:"forbidden.test",port:443}),()=>net.connect({host:"aivqbmgecuwrhwqstnbz.supabase.co",port:443})]){try{f();process.exitCode=1}catch(e){if(e.message!=="fixture outbound request denied")process.exitCode=2}}';
  const r=spawnSync(process.execPath,["--require",preload,"-e",script],{encoding:"utf8",env:{PATH:process.env.PATH,BM_MCP_FIXTURE_EGRESS:"loopback"}});
  assert.equal(r.status,0);assert.equal(r.stderr.trim().split("\n").join(","),Array(3).fill("BM_FIXTURE_EGRESS_BLOCKED").join(","));
});
test("staging egress guard allows exact Auth/REST and local transport, preserves manual redirects, refuses other paths",()=>{
  const preload=fileURLToPath(new URL("./mcp-hosted-staging-egress.cjs",import.meta.url));
  // Stub the underlying transport BEFORE requiring the guard, so neither
  // named staging endpoints nor any other endpoint performs an actual call.
  const script='const net=require("node:net");let calls=0;const accepted=[];global.fetch=(input,init)=>{calls++;accepted.push(init.redirect);return Promise.resolve({ok:true})};net.Socket.prototype.connect=function(){calls++;return this};require(process.argv[1]);(async()=>{await fetch("https://aivqbmgecuwrhwqstnbz.supabase.co/auth/v1/token",{redirect:"manual"});await fetch("https://aivqbmgecuwrhwqstnbz.supabase.co/rest/v1/projects");net.connect({host:"aivqbmgecuwrhwqstnbz.supabase.co",port:443});net.connect({host:"localhost",port:38445});for(const f of [()=>fetch("https://aivqbmgecuwrhwqstnbz.supabase.co/functions/v1/job"),()=>fetch("https://api.groq.com/openai/v1/chat/completions"),()=>net.connect({host:"aivqbmgecuwrhwqstnbz.supabase.co",port:80})]){try{f();process.exitCode=1}catch(e){if(e.message!=="fixture outbound request denied")process.exitCode=2}}if(calls!==4||accepted.join(",")!=="manual,error")process.exitCode=3})()';
  const r=spawnSync(process.execPath,["-e",script,preload],{encoding:"utf8",env:{PATH:process.env.PATH,BM_MCP_FIXTURE_EGRESS:"staging"}});
  assert.equal(r.status,0);assert.equal(r.stderr.trim().split("\n").join(","),Array(3).fill("BM_FIXTURE_EGRESS_BLOCKED").join(","));
});
