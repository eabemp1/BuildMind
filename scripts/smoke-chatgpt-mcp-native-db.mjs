// Native PostgreSQL qualification, no production credentials or DB URL.
// PGBIN=/trusted/postgresql/bin PGSHARE=/trusted/postgresql/share node scripts/smoke-chatgpt-mcp-native-db.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID, randomBytes } from "node:crypto";
import { nativeFixture, issuerMigrations, fixtureSchema } from "./mcp-native-fixture.mjs";

const db = await nativeFixture();
const issuer = "https://fixture.invalid/api/mcp-issuer", otherIssuer = "https://peer.invalid/api/mcp-issuer";
const client = "fixture-chatgpt", link = "fixture-link";
const digest = () => randomBytes(32).toString("hex");
const future = () => new Date(Date.now() + 3600000).toISOString();
const proofExpiry = () => new Date(Date.now() + 300000).toISOString();
const statement = (name, args) => ({ sql: "SELECT public." + name + "(" + args.map((_,i) => "$" + (i+1)).join(",") + ") AS result", args });
const call = async (name, args) => {
  const q = statement(name, args);
  return (await db.queryAsService(q.sql, q.args)).rows[0].result;
};
const race = async (name, args) => db.contention(statement(name,args), statement(name,args));
const subject = id => call("mcp_issuer_subject", [id]);
const active = (family, sub, iss = issuer) => call("mcp_issuer_family_active", [iss, family, sub, client]);
const upsert = (model, hash, family, sub, opts = {}) => [
  opts.issuer ?? issuer, model, hash, "fixture encrypted payload placeholder",
  opts.uid ?? null, family, sub, opts.client ?? (family ? client : null), family ? true : null, opts.expiry ?? future(),
];
const obj = async (model, hash, family, sub, opts) => call("mcp_issuer_upsert", upsert(model,hash,family,sub,opts));
const count = async (sql,args=[]) => Number((await db.query(sql,args)).rows[0].n);
async function user(granted = true) {
  const id = randomUUID();
  await db.query("INSERT INTO auth.users VALUES($1)", [id]);
  const sub = await subject(id);
  if (granted) await db.query("INSERT INTO public.chatgpt_mcp_grants(issuer,subject,client_id,user_id,granted_at) VALUES($1,$2,$3,$4,clock_timestamp()-interval '2 seconds')", [issuer,sub,client,id]);
  return { id, sub };
}
async function familyFor(sub, models = ["AuthorizationCode","RefreshToken"]) {
  const family = digest();
  assert.equal(await obj("Grant",family,family,sub), true);
  const objects = {};
  for (const model of models) {
    objects[model] = digest();
    assert.equal(await obj(model, objects[model],family,sub),true);
  }
  return { family, ...objects };
}

try {
  await db.exec(fixtureSchema);
  await db.exec(await readFile("supabase/migrations/20260510000000_ip_rate_limits.sql","utf8"));
  // Simulate Supabase's broad default public-schema table grants before
  // applying the explicit service-only ACL migration.
  await db.exec("GRANT SELECT,INSERT,UPDATE,DELETE ON public.ip_rate_limits TO anon,authenticated;");
  assert.equal((await db.query("SELECT has_function_privilege('anon','public.rate_limit_check_and_increment(text,integer,integer)','EXECUTE') AS allowed")).rows[0].allowed,true);
  for (const f of issuerMigrations) await db.exec(await readFile("supabase/migrations/"+f,"utf8"));

  const fresh = randomUUID(); await db.query("INSERT INTO auth.users VALUES($1)",[fresh]);
  const mapped = await race("mcp_issuer_subject",[fresh]);
  assert.equal(mapped[0], mapped[1]); assert.ok(mapped[0]);
  console.log("PASS: native advisory-lock contention resolves one stable public subject");

  const u = await user(false), args=[u.id,digest(),digest(),issuer,client,link];
  assert.equal(await call("begin_chatgpt_mcp_link",[...args,proofExpiry()]),true);
  assert.equal(await call("claim_chatgpt_mcp_link",[args[0],args[1],digest(),...args.slice(3)]),false);
  assert.deepEqual(await race("claim_chatgpt_mcp_link",args),[true,false]);
  assert.equal(await call("verify_chatgpt_mcp_link",[...args,u.sub]),true);
  assert.deepEqual(await race("approve_chatgpt_mcp_link",args),[true,false]);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_grants WHERE user_id=$1 AND revoked_at IS NULL",[u.id]),1);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_link_attempts WHERE user_id=$1",[u.id]),0);
  console.log("PASS: actual native link claim and approval each have one winner; wrong browser session denied");

  const int = digest();
  assert.equal(await obj("Interaction",int,null,null,{uid:digest()}),true);
  assert.equal(await call("mcp_issuer_claim_interaction",[issuer,int,true]),false);
  assert.deepEqual(await race("mcp_issuer_claim_interaction",[issuer,int,false]),[true,false]);
  assert.deepEqual(await race("mcp_issuer_claim_interaction",[issuer,int,true]),[true,false]);
  const expired = digest();
  assert.equal(await obj("Interaction",expired,null,null,{uid:digest()}),true);
  await db.query("UPDATE public.chatgpt_mcp_issuer_objects SET expires_at=clock_timestamp()-interval '1 second' WHERE issuer=$1 AND object_hash=$2",[issuer,expired]);
  assert.equal(await call("mcp_issuer_claim_interaction",[issuer,expired,false]),false);
  console.log("PASS: native issuer approval/resume CAS blocks independent transactions, expiry fails closed");

  for (const model of ["AuthorizationCode","RefreshToken"]) {
    const f = await familyFor(u.sub);
    assert.equal(await active(f.family,u.sub),true);
    assert.deepEqual(await race("mcp_issuer_consume",[issuer,model,f[model]]),[true,false]);
    assert.equal(await active(f.family,u.sub),false);
    assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1 AND family_hash=$2",[issuer,f.family]),0);
    assert.equal(await obj("RefreshToken",digest(),f.family,u.sub),false);
    assert.equal(await obj("Grant",f.family,f.family,u.sub),false);
    assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_issuer_families WHERE issuer=$1 AND family_hash=$2 AND revoked_at IS NOT NULL",[issuer,f.family]),1);
  }
  console.log("PASS: both native code and refresh races revoke the complete family, no resurrection");

  const peer = await user(), pf = await familyFor(peer.sub);
  const target = await user(), tf = await familyFor(target.sub);
  const result = await db.contention(statement("mcp_issuer_consume",[issuer,"RefreshToken",tf.RefreshToken]), statement("revoke_chatgpt_mcp_links",[target.id]));
  assert.deepEqual(result,[true,true]); assert.equal(await active(tf.family,target.sub),false);
  assert.equal(await obj("RefreshToken",digest(),tf.family,target.sub),false);
  const target2 = await user(), tf2 = await familyFor(target2.sub);
  const result2 = await db.contention(statement("revoke_chatgpt_mcp_links",[target2.id]), statement("mcp_issuer_upsert",upsert("RefreshToken",digest(),tf2.family,target2.sub)));
  assert.deepEqual(result2,[true,false]); assert.equal(await active(tf2.family,target2.sub),false);
  assert.equal(await active(pf.family,peer.sub),true);
  const again=[target.id,digest(),digest(),issuer,client,link];
  assert.equal(await call("begin_chatgpt_mcp_link",[...again,proofExpiry()]),true);
  assert.equal(await call("claim_chatgpt_mcp_link",again),true);
  assert.equal(await call("verify_chatgpt_mcp_link",[...again,target.sub]),true);
  assert.equal(await call("approve_chatgpt_mcp_link",again),false);
  console.log("PASS: consume/disconnect and disconnect/refresh-write lock races; peer unaffected; revoked mapping cannot reconnect");

  const target3 = await user(false), link3=[target3.id,digest(),digest(),issuer,client,link];
  assert.equal(await call("begin_chatgpt_mcp_link",[...link3,proofExpiry()]),true);
  assert.equal(await call("claim_chatgpt_mcp_link",link3),true);
  assert.equal(await call("verify_chatgpt_mcp_link",[...link3,target3.sub]),true);
  assert.deepEqual(await db.contention(statement("approve_chatgpt_mcp_link",link3),statement("revoke_chatgpt_mcp_links",[target3.id])),[true,true]);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_grants WHERE user_id=$1 AND revoked_at IS NULL",[target3.id]),0);
  const target4 = await user(false), link4=[target4.id,digest(),digest(),issuer,client,link];
  assert.equal(await call("begin_chatgpt_mcp_link",[...link4,proofExpiry()]),true);
  assert.equal(await call("claim_chatgpt_mcp_link",link4),true);
  assert.equal(await call("verify_chatgpt_mcp_link",[...link4,target4.sub]),true);
  assert.deepEqual(await db.contention(statement("revoke_chatgpt_mcp_links",[target4.id]),statement("approve_chatgpt_mcp_link",link4)),[true,false]);
  console.log("PASS: native approval/disconnect races in both orders leave no live grant");

  await db.query("DELETE FROM auth.users WHERE id=$1",[peer.id]);
  assert.equal(await active(pf.family,peer.sub),false);
  for (const table of ["chatgpt_mcp_grants","chatgpt_mcp_issuer_accounts","chatgpt_mcp_issuer_families","chatgpt_mcp_issuer_objects","chatgpt_mcp_link_attempts"])
    assert.equal(await count("SELECT count(*) AS n FROM public."+table+" WHERE user_id=$1",[peer.id]),0);
  const removedFirst=await user(), r1=await familyFor(removedFirst.sub);
  const deletion = id => ({ sql:"WITH deleted AS (DELETE FROM auth.users WHERE id=$1 RETURNING id) SELECT EXISTS(SELECT 1 FROM deleted) AS result",args:[id] });
  assert.deepEqual(await db.contention(deletion(removedFirst.id),statement("mcp_issuer_upsert",upsert("RefreshToken",digest(),r1.family,removedFirst.sub)),{firstRole:"admin"}),[true,false]);
  assert.equal(await active(r1.family,removedFirst.sub),false);
  const writtenFirst=await user(), r2=await familyFor(writtenFirst.sub);
  assert.deepEqual(await db.contention(statement("mcp_issuer_upsert",upsert("RefreshToken",digest(),r2.family,writtenFirst.sub)),deletion(writtenFirst.id),{secondRole:"admin"}),[true,true]);
  assert.equal(await active(r2.family,writtenFirst.sub),false);
  console.log("PASS: native account deletion cascades and invalidates family, including both ordered delete/refresh-write races");

  const housekeeping = await user(), old = await familyFor(housekeeping.sub), recent = await familyFor(housekeeping.sub), current = await familyFor(housekeeping.sub);
  const standalone = [digest(),digest(),digest(),digest()];
  for (const id of standalone) assert.equal(await obj("Session",id,null,null),true);
  const foreign = digest(); assert.equal(await obj("Session",foreign,null,null,{issuer:otherIssuer}),true);
  await db.query("UPDATE public.chatgpt_mcp_issuer_objects SET expires_at=clock_timestamp()-interval '4 days' WHERE issuer=$1 AND (family_hash=$2 OR object_hash=ANY($3::text[]))",[issuer,old.family,standalone]);
  await db.query("UPDATE public.chatgpt_mcp_issuer_families SET expires_at=clock_timestamp()-interval '4 days',revoked_at=clock_timestamp()-interval '4 days' WHERE issuer=$1 AND family_hash=$2",[issuer,old.family]);
  await db.query("UPDATE public.chatgpt_mcp_issuer_objects SET expires_at=clock_timestamp()-interval '36 hours' WHERE issuer=$1 AND family_hash=$2",[issuer,recent.family]);
  await db.query("UPDATE public.chatgpt_mcp_issuer_families SET expires_at=clock_timestamp()-interval '36 hours',revoked_at=clock_timestamp()-interval '36 hours' WHERE issuer=$1 AND family_hash=$2",[issuer,recent.family]);
  await db.query("UPDATE public.chatgpt_mcp_issuer_objects SET expires_at=clock_timestamp()-interval '4 days' WHERE issuer=$1 AND object_hash=$2",[otherIssuer,foreign]);
  const total = () => count("SELECT (SELECT count(*) FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1)+(SELECT count(*) FROM public.chatgpt_mcp_issuer_families WHERE issuer=$1) AS n",[issuer]);
  const before=await total();
  for (const invalid of [null,0,-1,501]) assert.equal(await call("mcp_issuer_prune_expired",[issuer,invalid]),0);
  assert.equal(await call("mcp_issuer_prune_expired",[null,5]),0);
  assert.equal(await total(),before);
  let previous=before, removed=0;
  for (let i=0;i<15;i++) {
    const n=await call("mcp_issuer_prune_expired",[issuer,2]);
    assert.ok(n>=0&&n<=2); const after=await total();
    assert.equal(previous-after,n,"prune budget includes both families and objects; no hidden cascade");
    previous=after; removed+=n; if(n===0) break;
  }
  assert.ok(removed>=8);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_issuer_families WHERE issuer=$1 AND family_hash=$2",[issuer,old.family]),0);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_issuer_families WHERE issuer=$1 AND family_hash=$2",[issuer,recent.family]),1);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1 AND object_hash=$2",[otherIssuer,foreign]),1);
  assert.equal(await active(current.family,housekeeping.sub),true);
  const locked=digest(), free=digest();
  for(const id of [locked,free]) assert.equal(await obj("Session",id,null,null),true);
  await db.query("UPDATE public.chatgpt_mcp_issuer_objects SET expires_at=clock_timestamp()-interval '5 days' WHERE issuer=$1 AND object_hash=$2",[issuer,locked]);
  await db.query("UPDATE public.chatgpt_mcp_issuer_objects SET expires_at=clock_timestamp()-interval '4 days' WHERE issuer=$1 AND object_hash=$2",[issuer,free]);
  const skipped=await db.whileHeld({sql:"SELECT 1 FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1 AND object_hash=$2 FOR UPDATE",args:[issuer,locked]},statement("mcp_issuer_prune_expired",[issuer,1]));
  assert.equal(skipped,1);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1 AND object_hash=$2",[issuer,locked]),1);
  assert.equal(await count("SELECT count(*) AS n FROM public.chatgpt_mcp_issuer_objects WHERE issuer=$1 AND object_hash=$2",[issuer,free]),0);
  assert.equal(await call("mcp_issuer_prune_expired",[issuer,1]),1);
  console.log("PASS: bounded native expiry cleanup rejects NULL/out-of-range, skips locked rows, preserves recent tombstones/active/other issuer");

  for (const role of ["anon","authenticated"]) {
    const denied = async (sql,args=[]) => assert.rejects(db.queryAsRole(role,sql,args), e=>e?.code==="42501");
    await denied("SELECT public.rate_limit_check_and_increment($1,60,1)",["mcp-issuer:global"]);
    await denied("SELECT * FROM public.ip_rate_limits");
    await denied("DELETE FROM public.ip_rate_limits");
    await denied("SELECT public.mcp_issuer_prune_expired($1,1)",[issuer]);
    await denied("SELECT public.mcp_issuer_claim_interaction($1,$2,false)",[issuer,int]);
    await denied("SELECT * FROM public.chatgpt_mcp_issuer_objects");
  }
  console.log("PASS: actual anon/authenticated roles cannot claim/prune/read issuer or manipulate shared limiter");
  const capKey="mcp-fixture:capacity-"+digest();
  const t0=performance.now();
  const outcomes=await Promise.all(Array.from({length:50},()=>call("rate_limit_check_and_increment",[capKey,3600,30])));
  assert.equal(outcomes.filter(x=>x>0).length,30);
  assert.equal(outcomes.filter(x=>x===-1).length,20);
  assert.deepEqual(outcomes.filter(x=>x>0).sort((a,b)=>a-b),Array.from({length:30},(_,i)=>i+1));
  console.log("PASS: native distributed limiter admits 30/50 concurrent requests exactly; local batch ms:",Math.round(performance.now()-t0));

  assert.ok(db.backendCount()>=3);
  console.log("PASS: real independent PostgreSQL backend count:",db.backendCount(),"; multiple lock waits observed by pg_blocking_pids");
} finally { await db.close(); }
