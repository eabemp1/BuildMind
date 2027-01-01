import assert from "node:assert/strict";
import test from "node:test";
import { makeSchemaSql,validateTarget,BILLING_MIGRATIONS,FIXTURE_MARKER } from "./ghana-local-schema.mjs";
test("real Auth prerequisite, curated eight billing migrations, no cron/remote/auth fixture",()=>{
 const sql=makeSchemaSql();
 assert.equal(BILLING_MIGRATIONS.length,8);
 assert.match(sql,/to_regclass\('auth\.sessions'\)/);
 assert.match(sql,/EXISTS\(SELECT 1 FROM auth\.users\)/);
 assert.match(sql,/CREATE TABLE public\.paystack_momo_receipts/);
 assert.match(sql,/rate_limit_check_and_increment/);
 assert.match(sql,/CREATE TABLE public\.__buildmind_ghana_qa_fixture/);
 assert.doesNotMatch(sql,/\bcron\.schedule\s*\(|\bnet\.http|\bCREATE\s+SCHEMA\s+auth|\bCREATE\s+TABLE\s+auth\.users|\bCREATE\s+ROLE\b/i);
 assert.equal(sql.split("\n").filter(x=>x.trim()==="BEGIN;").length,1);
 assert.equal(sql.split("\n").filter(x=>x.trim()==="COMMIT;").length,1);
});
test("unknown, remote, indirect or unacknowledged target fails closed before psql",()=>{
 const base={BM_QA_ALLOW_LOCAL_SCHEMA:FIXTURE_MARKER,PGHOST:"127.0.0.1",PGPORT:"54322",PGDATABASE:"postgres",PGUSER:"postgres",PGPASSWORD:"fictional_local_fixture",BM_QA_PSQL:"/usr/bin/false"};
 for(const x of [{PGHOST:"db.supabase.co"},{PGHOST:"localhost"},{PGDATABASE:"live"},{PGPORT:"0"},{PGSERVICE:"prod"},{DATABASE_URL:"postgresql://other.invalid"},{PGOPTIONS:"-c search_path=evil"},{BM_QA_ALLOW_LOCAL_SCHEMA:""},{PGPASSWORD:""}])assert.throws(()=>validateTarget({...base,...x}));
});
