/**
 * Disposable integration proof: exact application helper and auth callback,
 * PostgREST-shaped adapter, native PostgreSQL constraints/trigger. No hosted data.
 */
import {execFileSync} from "node:child_process";
import {NextRequest} from "next/server";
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
type Row=Record<string,unknown>;
const f=vi.hoisted(()=>({user:null as Row|null,upsert:vi.fn(),writes:vi.fn(),errors:vi.fn()}));
const allowed=["id","user_id","email","is_founding_member","converted_user_id","converted_at"];
function col(k:string){if(!allowed.includes(k))throw new Error("Unexpected fixture column");return k;}
function adapter(table:string){
  if(!["subscriptions","founding_members"].includes(table))throw new Error("Unexpected fixture table");
  const predicates:string[]=[];
  let values:Row|null=null;
  const done=async(single=false)=>{
    try {
      if(!predicates.length)throw new Error("Unscoped fixture query");
      const where=predicates.join(" AND ");
      if(values){
        const set=Object.entries(values).map(([k,v])=>col(k)+"="+lit(v)).join(",");
        const counts=sql("WITH changed AS (UPDATE public."+table+" SET "+set+" WHERE "+where+" RETURNING *) SELECT count(*) FROM changed",true);
        f.writes(table,values,Number(counts));
        return {data:null,error:null};
      }
      if(!single)throw new Error("Unexpected unbounded select");
      const raw=sql("SELECT row_to_json(t)::text FROM public."+table+" t WHERE "+where,true);
      return {data:raw?JSON.parse(raw):null,error:null};
    }catch(err){return {data:null,error:{message:String(err)}};}
  };
  const q={
    select:(_fields:string)=>q,
    eq:(key:string,value:unknown)=>{predicates.push(col(key)+"="+lit(value));return q;},
    is:(key:string,value:unknown)=>{if(value!==null)throw new Error("Unexpected IS condition");predicates.push(col(key)+" IS NULL");return q;},
    not:(key:string,op:string,value:unknown)=>{if(op!=="is"||value!==true)throw new Error("Unexpected NOT condition");predicates.push(col(key)+" IS NOT TRUE");return q;},
    update:(row:Row)=>{values=row;return q;},
    maybeSingle:()=>done(true),
    then:(resolve:(v:unknown)=>void,reject:(e:unknown)=>void)=>done().then(resolve,reject),
    upsert:(row:Row,options:{onConflict:string;ignoreDuplicates:boolean})=>{
      f.upsert(row,options);
      try {
        if(table!=="subscriptions"||options.onConflict!=="user_id"||!row.user_id)throw new Error("Unscoped fixture upsert");
        const cols=Object.keys(row).map(col);
        const conflict=options.ignoreDuplicates?"DO NOTHING":"DO UPDATE SET "+cols.map(k=>k+"=excluded."+k).join(",");
        sql("INSERT INTO public.subscriptions ("+cols.join(",")+") VALUES ("+cols.map(k=>lit(row[k])).join(",")+") ON CONFLICT (user_id) "+conflict,true);
        return Promise.resolve({error:null});
      }catch(e){return Promise.resolve({error:{message:String(e)}});}
    },
  };
  return q;
}
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:adapter})}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{
  getUser:async()=>({data:{user:f.user},error:null}),
}})}));
vi.mock("@/lib/server/builderAudience",()=>({hasCanonicalBillingHistory:async()=>true}));
vi.mock("@/lib/server/trialGuard",()=>({claimTrial:vi.fn(),spentTrialRow:vi.fn()}));
vi.mock("@/lib/ownerNotify",()=>({flushOwnerEvents:async()=>{}}));
vi.mock("@/lib/server/logger",()=>({logError:(...args:unknown[])=>f.errors(...args)}));
import {markFoundingEligible} from "@/lib/billing/server";
import {GET as authCallback} from "@/app/auth/callback/route";
function subrow(id:string):Row{return JSON.parse(sql("SELECT row_to_json(s)::text FROM public.subscriptions s WHERE user_id="+lit(id)));}
function pledge():Row{return JSON.parse(sql("SELECT row_to_json(f)::text FROM public.founding_members f WHERE email="+lit(email)));}
function withoutVersion(value:Row){const {updated_at,...o}=value;return o;}
function hasTimestamp(){return sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subscriptions' AND column_name='founding_member_since')")==="t";}
function request(){return new NextRequest("https://fixture.invalid/auth/callback?next=/today");}
function seed(){
  checkDB();expect(sql("SELECT current_database()")).toBe("buildmind_bridge_fixture");
  expect(sql("SELECT count(*) FROM public.subscriptions")).toBe("0");
  sql("INSERT INTO auth.users VALUES ("+lit(member)+","+lit(email)+"),("+lit(freeUser)+",'free@example.invalid'),("+lit(other)+",'other@example.invalid')");
  // Fixture-only pledge table: reflects fields used by the repository's existing
  // callback, not a claim about hosted schema. No database migration is proposed.
  sql("CREATE TABLE public.founding_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),email text UNIQUE NOT NULL,converted_user_id uuid REFERENCES auth.users(id),converted_at timestamptz); GRANT SELECT,UPDATE ON public.founding_members TO service_role; INSERT INTO public.founding_members(email) VALUES ("+lit(email)+")");
  expect(sql("SELECT public.apply_polar_entitlement('founder-initial','founder-order','order.paid','subscription_create','2030-01-01',"+
    lit(member)+",'fixture-sub','fixture-customer','fixture-product','2030-01-01','2030-02-01',3900,'USD',false)",true)).toBe("applied");
  expect(sql("SELECT public.apply_polar_entitlement('other-initial','other-order','order.paid','subscription_create','2030-01-01',"+
    lit(other)+",'other-sub','other-customer','fixture-product','2030-01-01','2030-02-01',3900,'USD',false)",true)).toBe("applied");
}
describe.skipIf(!enabled)("founding eligibility preserves native canonical guard",()=>{
  beforeAll(seed);
  it("unverified email and a different verified owner cannot consume another pledge",async()=>{
    const before=subrow(member),foreign=subrow(other),p=pledge();
    f.user={id:other,email,email_confirmed_at:null};
    expect((await authCallback(request())).status).toBe(307);
    f.user={id:other,email:"other@example.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"};
    expect((await authCallback(request())).status).toBe(307);
    expect(subrow(member)).toEqual(before);expect(subrow(other)).toEqual(foreign);expect(pledge()).toEqual(p);
    expect(f.upsert).not.toHaveBeenCalled();expect(f.writes).not.toHaveBeenCalled();expect(f.errors).not.toHaveBeenCalled();
  });
  it("real callback tags a paid Polar owner on native schema with no legacy timestamp; concurrent sign-in and replay preserve one pledge stamp",async()=>{
    expect(hasTimestamp()).toBe(false);
    const before=subrow(member),foreign=subrow(other);
    expect(before.is_founding_member).toBe(false);
    f.user={id:member,email,email_confirmed_at:"2026-01-01T00:00:00Z"};
    const replies=await Promise.all([authCallback(request()),authCallback(request())]);
    expect(replies.map(r=>r.status)).toEqual([307,307]);
    const after=subrow(member),converted=pledge();
    expect(withoutVersion(after)).toEqual({...withoutVersion(before),is_founding_member:true});
    expect(converted.converted_user_id).toBe(member);expect(converted.converted_at).not.toBeNull();
    expect(subrow(other)).toEqual(foreign);
    expect(sql("SELECT count(*) FROM public.polar_entitlement_receipts")).toBe("2");
    const writes=f.writes.mock.calls.filter(([table,_v,count])=>table==="founding_members"&&count===1);
    expect(writes).toHaveLength(1);
    for(const [row,options] of f.upsert.mock.calls) {
      expect(row).toEqual({user_id:member,is_founding_member:true});
      expect(options).toEqual({onConflict:"user_id",ignoreDuplicates:true});
    }
    expect((await authCallback(request())).status).toBe(307);
    // Direct helper replay too: the paid row version must not churn.
    await markFoundingEligible(member,email);
    expect(subrow(member)).toEqual(after);expect(pledge()).toEqual(converted);
    expect(f.errors).not.toHaveBeenCalled();
  });
  it("new account gets the discount flag only and free defaults, no paid access/history/receipt",async()=>{
    await markFoundingEligible(freeUser,"free@example.invalid");
    const row=subrow(freeUser);
    expect(row).toMatchObject({user_id:freeUser,is_founding_member:true,plan:"free",status:"free",provider:null,
      provider_customer_id:null,provider_subscription_id:null,provider_reference:null,current_period_end:null,amount_minor:null});
    expect(sql("SELECT count(*) FROM public.polar_entitlement_receipts WHERE user_id="+lit(freeUser))).toBe("0");
    expect(sql("SELECT count(*) FROM public.paystack_paid_receipts WHERE user_id="+lit(freeUser))).toBe("0");
    await markFoundingEligible(freeUser,"free@example.invalid");expect(subrow(freeUser)).toEqual(row);
  });
  it("when an optional older timestamp exists, preserve valid original date, original email, provider and paid fields",async()=>{
    // Optional synthetic old-schema column, never created in production by this task.
    sql("ALTER TABLE public.subscriptions ADD COLUMN founding_member_since timestamptz");
    sql("UPDATE public.subscriptions SET founding_member_since='2025-11-11',customer_email='prior@example.invalid' WHERE user_id="+lit(other));
    const before=subrow(other),memberBefore=subrow(member);
    expect(before.is_founding_member).toBe(false);expect(before.founding_member_since).not.toBeNull();
    await markFoundingEligible(other,"other@example.invalid");
    const after=subrow(other);
    expect(withoutVersion(after)).toEqual({...withoutVersion(before),is_founding_member:true});
    expect(after.customer_email).toBe("prior@example.invalid");expect(after.founding_member_since).toBe(before.founding_member_since);
    await markFoundingEligible(other,"changed@example.invalid");expect(subrow(other)).toEqual(after);
    expect(subrow(member)).toEqual(memberBefore);expect(sql("SELECT count(*) FROM public.polar_entitlement_receipts")).toBe("2");
  });
});
