// Local QA only. Never add this initializer to the application migration chain.
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve,isAbsolute } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

export const BILLING_MIGRATIONS=["20260520000002_subscriptions_table","20261218000100_polar_entitlement_projection","20261229011000_polar_terminal_revocation_order","20261230101500_paystack_receipt_integrity","20261231162000_joint_checkout_admission","20261231174000_polar_committed_first_order","20261231182000_polar_refund_receipts","20270101001000_paystack_momo_manual_period"];
const src=(name)=>readFileSync(new URL("../../supabase/migrations/"+name+".sql",import.meta.url),"utf8");
function unwrap(sql){
 const s=sql.trim();
 const first=/^BEGIN;\s*/.test(s),last=/\s*COMMIT;$/.test(s);
 if(first!==last)throw Error("Migration transaction wrapper mismatch");
 return first?s.replace(/^BEGIN;\s*/,"").replace(/\s*COMMIT;$/,""):s;
}
function sliceExact(sql,start,end){
 const a=sql.indexOf(start),b=end?sql.indexOf(end,a+start.length):sql.length;
 if(a<0||b<a)throw Error("Fixture extraction marker not found");
 return sql.slice(a,b);
}
export const FIXTURE_MARKER="ghana-paystack-local-auth-v1";
export const GUARD=`
DO $qa_guard$
DECLARE active_jobs boolean;
BEGIN
  IF inet_server_addr() IS NULL OR host(inet_server_addr()) NOT IN ('127.0.0.1','::1')
     OR current_database()<>'postgres' OR session_user<>'postgres' OR pg_is_in_recovery() THEN
    RAISE EXCEPTION 'QA requires fresh local writable loopback postgres';
  END IF;
  IF to_regclass('auth.users') IS NULL OR to_regclass('auth.identities') IS NULL
     OR to_regclass('auth.sessions') IS NULL OR to_regprocedure('auth.uid()') IS NULL
     OR NOT EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='auth' AND table_name='users' AND column_name='email_confirmed_at')
     OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))<>3 THEN
    RAISE EXCEPTION 'Real local Supabase Auth schema required; do not create fake auth tables';
  END IF;
  IF EXISTS(SELECT 1 FROM auth.users) OR to_regclass('public.__buildmind_ghana_qa_fixture') IS NOT NULL
     OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND (c.relname IN ('subscriptions','founder_context','projects','ip_rate_limits','trial_claims')
         OR c.relname LIKE 'paystack_%' OR c.relname LIKE 'polar_%')) THEN
    RAISE EXCEPTION 'QA initializer refuses any non-fresh BuildMind/Auth database';
  END IF;
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'select exists(select 1 from cron.job where active)' INTO active_jobs;
    IF active_jobs THEN RAISE EXCEPTION 'QA requires no active scheduled jobs'; END IF;
  END IF;
END
$qa_guard$;
`;
export const VALIDATE=`
DO $qa_validate$
DECLARE entry record; t text; names text[] := ARRAY['reserve_paystack_checkout','reserve_paystack_momo','reserve_polar_checkout','apply_paystack_paid','apply_paystack_momo_event','apply_paystack_adjustment','claim_paystack_reconcile_batch','rate_limit_check_and_increment'];
BEGIN
  FOREACH t IN ARRAY names LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=t) THEN RAISE EXCEPTION 'missing billing RPC %',t; END IF;
  END LOOP;
  FOR entry IN SELECT proc.oid,proc.proname FROM pg_proc proc JOIN pg_namespace n ON n.oid=proc.pronamespace WHERE n.nspname='public' AND proc.proname=ANY(names) LOOP
    IF has_function_privilege('anon',entry.oid,'EXECUTE') OR has_function_privilege('authenticated',entry.oid,'EXECUTE') OR NOT has_function_privilege('service_role',entry.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'unsafe RPC ACL %',entry.proname;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['paystack_checkout_commitments','paystack_paid_receipts','paystack_momo_commitments','paystack_momo_receipts','paystack_momo_adjustments','polar_checkout_commitments','polar_entitlement_receipts','polar_refund_receipts','__buildmind_ghana_qa_fixture'] LOOP
    IF to_regclass('public.'||t) IS NULL OR has_table_privilege('anon','public.'||t,'SELECT') OR has_table_privilege('authenticated','public.'||t,'SELECT') THEN
      RAISE EXCEPTION 'missing or exposed private ledger %',t;
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.subscriptions) OR EXISTS(SELECT 1 FROM public.paystack_paid_receipts) OR EXISTS(SELECT 1 FROM public.paystack_momo_receipts) THEN RAISE EXCEPTION 'QA database was not empty after initialization'; END IF;
END
$qa_validate$;
`;
export function makeSchemaSql(){
 const rates=src("20260510000000_ip_rate_limits");
 // Exclude only the explicitly delimited local cron cleanup block. The
 // actual table and limiter RPC are copied from the canonical migration.
 const ratesNoCron=sliceExact(rates,"CREATE TABLE IF NOT EXISTS ip_rate_limits","-- Auto-purge")+
   sliceExact(rates,"CREATE OR REPLACE FUNCTION rate_limit_check_and_increment");
 const founder=sliceExact(src("20260426000000_founder_context_and_momentum"),"CREATE TABLE IF NOT EXISTS founder_context","-- ── 2. morning_briefings");
 const trialClaims=sliceExact(src("20261014040000_ai_budget_trial_claims"),"CREATE TABLE IF NOT EXISTS trial_claims");
 const sql=[
  "BEGIN;\nSET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s'; SET LOCAL search_path=public,pg_catalog;",
  GUARD,
  founder,src("20260514000001_free_trial"),trialClaims,
  ratesNoCron,src("20261229005000_mcp_shared_rate_limit_service_role"),
  ...BILLING_MIGRATIONS.map(n=>unwrap(src(n))),
  // Fixture-only ACL: no founder trial mutation through browser, and private
  // marker visible only to local service role. Existing canonical RLS retained.
  `REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON public.founder_context,public.subscriptions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.founder_context,public.subscriptions TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.founder_context,public.subscriptions,public.trial_claims TO service_role;
REVOKE ALL ON public.trial_claims FROM PUBLIC,anon,authenticated;
CREATE TABLE public.__buildmind_ghana_qa_fixture(id int PRIMARY KEY CHECK(id=1),fixture text NOT NULL CHECK(fixture='${FIXTURE_MARKER}'));
ALTER TABLE public.__buildmind_ghana_qa_fixture ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.__buildmind_ghana_qa_fixture FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.__buildmind_ghana_qa_fixture TO service_role;
INSERT INTO public.__buildmind_ghana_qa_fixture VALUES (1,'${FIXTURE_MARKER}');
`,
  VALIDATE,"COMMIT;"
 ].join("\n");
 if(/\bcron\.schedule\s*\(|\bnet\.http|\bhttp_post\s*\(|\bCREATE\s+SCHEMA\s+auth\b|\bCREATE\s+TABLE\s+auth\.users\b|\bCREATE\s+ROLE\b/i.test(sql))throw Error("Disallowed stage SQL detected");
 return sql;
}
export function validateTarget(e){
 if(e.BM_QA_ALLOW_LOCAL_SCHEMA!==FIXTURE_MARKER)throw Error("Missing explicit disposable-only acknowledgement");
 if(e.PGHOST!=="127.0.0.1"||e.PGDATABASE!=="postgres"||e.PGUSER!=="postgres"||
    !/^\d{1,5}$/.test(e.PGPORT??"")||Number(e.PGPORT)<1024||Number(e.PGPORT)>65535||
    !e.PGPASSWORD||e.PGSERVICE||e.PGSERVICEFILE||e.PGOPTIONS||e.DATABASE_URL)
    throw Error("Requires exact loopback local PostgreSQL parameters; indirect connection options denied");
 if(!e.BM_QA_PSQL||!isAbsolute(e.BM_QA_PSQL)||!statSync(e.BM_QA_PSQL).isFile())throw Error("Absolute local psql binary required");
 return {bin:e.BM_QA_PSQL,env:{PATH:e.PATH??"/usr/bin:/bin",HOME:e.HOME??"/tmp",PGHOST:"127.0.0.1",PGPORT:e.PGPORT,PGDATABASE:"postgres",PGUSER:"postgres",PGPASSWORD:e.PGPASSWORD,PGSSLMODE:"disable",PGCONNECT_TIMEOUT:"5"}};
}
function main(){
 const args=process.argv.slice(2),sql=makeSchemaSql();
 if(args.length===1&&args[0]==="--check"){console.log("Curated local-only SQL SHA256 "+createHash("sha256").update(sql).digest("hex"));console.log("Billing migrations: "+BILLING_MIGRATIONS.join(", "));return;}
 if(args.length!==1||args[0]!=="--apply")throw Error("Use --check (offline) or explicitly authorized --apply (fresh loopback only)");
 const target=validateTarget(process.env);
 // Suppress raw SQL/errors and connection credentials; failures must be
 // inspected locally without logging secrets or running on another target.
 const r=spawnSync(target.bin,["-X","--set=ON_ERROR_STOP=1","--set=VERBOSITY=terse","--quiet"],{input:sql,env:target.env,encoding:"utf8",maxBuffer:1024*1024});
 if(r.status!==0){const detail=String(r.stderr??"").split("\n").find(v=>/^ERROR:/.test(v));if(detail&&!/postgresql:\/\/|eyJ|sb_secret|sk_(live|test)_|password/i.test(detail))console.error("Local SQL error: "+detail.slice(0,200));throw Error("Local schema initialization failed; no success claimed");}
 console.log("Fresh real local Auth billing schema and ACL validation passed");
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{main()}catch(e){console.error("QA schema blocked: "+e.message);process.exitCode=1;}}
