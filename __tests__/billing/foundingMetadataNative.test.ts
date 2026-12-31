/**
 * Disposable integration proof: actual owner-scoped helper, PostgREST-shaped
 * merge-duplicate adapter, native PostgreSQL constraints/trigger. No hosted data.
 */
import {execFileSync} from "node:child_process";
import {beforeAll,describe,expect,it,vi} from "vitest";
const enabled=process.env.BM_NATIVE_BRIDGE_FIXTURE==="1";
const member="00000000-0000-4000-8000-000000000401";
const freeUser="00000000-0000-4000-8000-000000000402";
const other="00000000-0000-4000-8000-000000000403";
const email="founder@example.invalid";
function checkDB(){
  if(!enabled||process.env.PGHOST!=="127.0.0.1"||process.env.PGPORT!=="5432"||
      process.env.PGDATABASE!=="buildmind_bridge_fixture"||process.env.PGUSER!=="fixture"||
      process.env.PGPASSWORD!=="fixture_only") throw new Error("Disposable fixture only");
}
function sql(q:string,asService=false):string{
  checkDB();
  return execFileSync("psql",["-XqAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose","-c",
    (asService?"SET ROLE service_role; ":"")+q],{encoding:"utf8",timeout:5000}).trim();
}
function lit(value:unknown):string{
  if(value===null)return "NULL";
  if(typeof value==="boolean")return value?"TRUE":"FALSE";
  if(typeof value==="string"&&!value.includes("\\")&&!value.includes("\0"))return "'"+value.replace(/'/g,"''")+"'";
  throw new Error("Unexpected synthetic fixture literal");
}
const f=vi.hoisted(()=>({upsert:vi.fn()}));
type Row=Record<string,unknown>;
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:(table:string)=>{
  if(table!=="subscriptions")throw new Error("Unexpected fixture table");
  return {upsert:(row:Row,options:{onConflict:string;ignoreDuplicates:boolean})=>{
    f.upsert(row,options);
    try {
      if(options.onConflict!=="user_id"||!row.user_id) throw new Error("Unscoped fixture operation");
      const cols=Object.keys(row);
      if(cols.some(k=>!["user_id","is_founding_member","customer_email","founding_member_since","updated_at"].includes(k)))throw new Error("Unexpected fixture columns");
      const query="INSERT INTO public.subscriptions ("+cols.join(",")+") VALUES ("+cols.map(k=>lit(row[k])).join(",")+") ON CONFLICT (user_id) "+
        (options.ignoreDuplicates?"DO NOTHING":"DO UPDATE SET "+cols.map(k=>k+"=excluded."+k).join(","));
      sql(query,true);
      return Promise.resolve({error:null});
    }catch(e){return Promise.resolve({error:{message:String(e)}});}
  }};
}})}));
import {markFoundingEligible} from "@/lib/billing/server";
function row(id:string):Row{
  return JSON.parse(sql("SELECT row_to_json(s)::text FROM public.subscriptions s WHERE user_id="+lit(id)));
}
function stable(value:Row){const {updated_at,...o}=value;return o;}
function hasTimestamp(){return sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subscriptions' AND column_name='founding_member_since')")==="t";}
function seed(){
  checkDB();expect(sql("SELECT current_database()")).toBe("buildmind_bridge_fixture");
  expect(sql("SELECT count(*) FROM public.subscriptions")).toBe("0");
  sql("INSERT INTO auth.users VALUES ("+lit(member)+","+lit(email)+"),("+lit(freeUser)+",'free@example.invalid'),("+lit(other)+",'other@example.invalid')");
  expect(sql("SELECT public.apply_polar_entitlement('founder-initial','founder-order','order.paid','subscription_create','2030-01-01',"+
    lit(member)+",'fixture-sub','fixture-customer','fixture-product','2030-01-01','2030-02-01',3900,'USD',false)",true)).toBe("applied");
  expect(sql("SELECT public.apply_polar_entitlement('other-initial','other-order','order.paid','subscription_create','2030-01-01',"+
    lit(other)+",'other-sub','other-customer','fixture-product','2030-01-01','2030-02-01',3900,'USD',false)",true)).toBe("applied");
}

describe.skipIf(!enabled)("legacy founding helper regressions against exact native migration set",()=>{
  beforeAll(seed);
  it("native committed schema has no founding_member_since; the actual legacy helper references it and fails",async()=>{
    expect(hasTimestamp()).toBe(false);
    const before=row(member);
    await expect(markFoundingEligible(member,email)).rejects.toThrow(/42703|founding_member_since/);
    expect(row(member)).toEqual(before);expect(before.is_founding_member).toBe(false);
  });
  it("with a fixture-only optional old timestamp column the actual legacy upsert still fails the guard (42501)",async()=>{
    // This optional column models a possible manually created older schema;
    // we do not claim that this column exists in production.
    sql("ALTER TABLE public.subscriptions ADD COLUMN founding_member_since timestamptz");
    const before=row(member),foreign=row(other);
    await expect(markFoundingEligible(member,email)).rejects.toThrow(/42501|canonical projector/);
    expect(row(member)).toEqual(before);expect(row(other)).toEqual(foreign);
    expect(sql("SELECT count(*) FROM public.polar_entitlement_receipts")).toBe("2");
  });
});