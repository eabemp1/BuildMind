// Run with NODE_PATH pointing to a local pg installation and PGHOST/PGPORT
// pointing ONLY to a fresh disposable PostgreSQL instance.
// Refuses remote hosts and nonempty application schemas.
const { Client }=require("pg"),assert=require("node:assert/strict"),fs=require("node:fs");
const path=require("node:path");
const host=process.env.PGHOST;
if(!host||(!host.startsWith("/tmp/")&&host!=="127.0.0.1"))throw Error("Disposable loopback PostgreSQL required");
const conf={host,port:Number(process.env.PGPORT),user:process.env.PGUSER||"qa_owner",database:"postgres"};
const mk=()=>new Client(conf);
const ids=n=>"aaaaaaaa-0000-4000-8000-"+n.toString().padStart(12,"0");
const U=ids(1),V=ids(2),P=ids(3),Q=ids(4);
const sql=(c,s,p=[])=>c.query(s,p);
const res=(c,u,p,k,i,t,b=false)=>sql(c,"select reserve_work_document($1,$2,$3,$4,$5,$6) status",[u,p,k,i,t,b]).then(r=>r.rows[0].status);
const fin=(c,u,p,k,i,t)=>sql(c,"select finish_work_document($1,$2,$3,$4,$5,'Guide','{}'::jsonb,'{}'::jsonb) result",[u,p,k,i,t]).then(r=>r.rows[0].result);
const release=(c,u,t)=>sql(c,"select release_work_document($1,$2) released",[u,t]).then(r=>r.rows[0].released);
const eq=(name,a,b)=>{assert.deepEqual(a,b);console.log("PASS",name);};
(async()=>{
 const a=mk(),b=mk(),q=mk();await Promise.all([a.connect(),b.connect(),q.connect()]);
 try{
  eq("disposable schema empty",(await sql(q,"select to_regclass('public.work_items') t")).rows[0].t,null);
  await sql(q,"create role anon; create role authenticated; create role service_role bypassrls; create role acl_public_probe; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to authenticated,anon,service_role; create table projects(id uuid primary key,user_id uuid)");
  for(const f of ["20261101010000_work_items.sql","20261101020000_conversation_people.sql","20261101030000_conversation_insights_free_access.sql","20261230123000_work_document_reservations.sql"])await sql(q,fs.readFileSync(path.join(__dirname,"../supabase/migrations",f),"utf8"));
  await sql(q,"insert into auth.users values($1),($2)",[U,V]);await sql(q,"insert into projects values($1,$2),($3,$4)",[P,U,Q,V]);
  await sql(q,"insert into work_items(user_id,project_id,kind,title) values($1,$2,'faq','Existing')",[U,P]);
  // Model actual hosted broad table and column grants before applying the narrow ACL.
  await sql(q,"grant all on work_items,conversation_people to anon,authenticated,public; grant insert(title),update(title) on work_items to authenticated,public; grant insert(name),update(name) on conversation_people to authenticated,public");
  await sql(q,fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261230130000_work_tracker_owner_write_acl.sql"),"utf8"));
  await sql(q,"insert into work_items(user_id,project_id,kind,title) values($1,$2,'faq','Foreign saved')",[V,Q]);
  await sql(q,"insert into conversation_people(user_id,project_id,name) values($1,$2,'Mine'),($3,$4,'Foreign')",[U,P,V,Q]);
  for(const [table,field,ownerValue] of [["work_items","title","Existing"],["conversation_people","name","Mine"]]){
    await sql(q,"set role authenticated");await sql(q,"select set_config('request.jwt.claim.sub',$1,false)",[U]);
    eq(table+" owner SELECT only",(await sql(q,`select ${field} from ${table}`)).rows.map(r=>r[field]),[ownerValue]);await sql(q,"reset role");
    for(const role of ["authenticated","anon","acl_public_probe"]){
      await sql(q,`set role ${role}`);
      for(const action of [`insert into ${table}(${field}) values('bypass')`,`update ${table} set ${field}='bypass'`,`delete from ${table}`,`truncate ${table}`]){
        try{await sql(q,action);throw Error("direct mutation permitted");}catch(e){eq(`${table} ${role} direct ${action.split(' ')[0]} denied`,e.code,"42501");}
      }await sql(q,"reset role");
    }
    await sql(q,"set role service_role");
    const ins=table==='work_items'?`insert into work_items(user_id,project_id,kind,title) values('${U}','${P}','whatsapp_message','Service fixture') returning id`:`insert into conversation_people(user_id,project_id,name) values('${U}','${P}','Service fixture') returning id`;
    const created=(await sql(q,ins)).rows[0].id;
    eq(table+" service scoped edit",(await sql(q,`update ${table} set ${field}='Edited' where id=$1 and user_id=$2 returning id`,[created,U])).rows[0].id,created);
    eq(table+" service scoped delete",(await sql(q,`delete from ${table} where id=$1 and user_id=$2 returning id`,[created,U])).rows[0].id,created);
    await sql(q,"reset role");
  }
  eq("foreign project denied",await res(q,U,Q,"survey",ids(10),ids(11)),"not_found");
  eq("variants not counted nor admitted",await res(q,U,P,"whatsapp_message",ids(10),ids(11)),"invalid");
  await sql(a,"begin");eq("last slot reserved",await res(a,U,P,"survey",ids(10),ids(11)),"reserved");
  let done=false;const competing=res(b,U,P,"faq",ids(12),ids(13)).then(v=>{done=true;return v;});
  const deadline=Date.now()+5000;let waited=false;
  while(Date.now()<deadline){const r=await sql(q,"select count(*)::int n from pg_stat_activity where wait_event_type='Lock' and query like 'select reserve_work_document%'");if(r.rows[0].n){waited=true;break;}if(done)break;await new Promise(r=>setTimeout(r,20));}
  eq("independent writer actually waits",waited,true);await sql(a,"commit");eq("different kind denied at final slot",await competing,"limit");
  eq("same admitted token replay",await res(q,U,P,"survey",ids(10),ids(11)),"reserved");
  eq("same-guide competing request busy",await res(q,U,P,"survey",ids(10),ids(14)),"busy");
  eq("foreign release denied",await release(q,V,ids(11)),false);
  eq("release frees slot",await release(q,U,ids(11)),true);
  eq("released receipt cannot finalize",(await fin(q,U,P,"survey",ids(10),ids(11))).status,"expired");
  eq("new attempt can claim freed slot",await res(q,U,P,"survey",ids(10),ids(15)),"reserved");
  await sql(q,"update work_document_reservations set expires_at=now()-interval '1 second' where token=$1",[ids(15)]);
  eq("expired finalize held",(await fin(q,U,P,"survey",ids(10),ids(15))).status,"expired");
  eq("retry after expiry",await res(q,U,P,"survey",ids(10),ids(16)),"reserved");
  await sql(a,"begin");eq("transactional finalization",(await fin(a,U,P,"survey",ids(10),ids(16))).status,"saved");await sql(a,"rollback");
  eq("finalization rollback restores pending",(await sql(q,"select state from work_document_reservations where token=$1",[ids(16)])).rows[0].state,"pending");
  eq("retry finalize",(await fin(q,U,P,"survey",ids(10),ids(16))).status,"saved");
  eq("exact receipt replay",(await fin(q,U,P,"survey",ids(10),ids(16))).status,"replayed");
  eq("changed payload cannot replay",(await sql(q,"select finish_work_document($1,$2,'survey',$3,$4,'Different','{}','{}') result",[U,P,ids(10),ids(16)])).rows[0].result.status,"conflict");
  eq("release cannot undo saved row",await release(q,U,ids(16)),false);
  eq("same guide exists despite cap",await res(q,U,P,"survey",ids(10),ids(17)),"existing");
  eq("free capped",await res(q,U,P,"faq",ids(18),ids(19)),"limit");
  await sql(q,"set role authenticated");try{await sql(q,"insert into work_items(user_id,project_id,kind,title) values($1,$2,'survey','Cap bypass')",[U,P]);throw Error("cap bypass permitted");}catch(e){eq("direct counted document insert denied at cap",e.code,"42501");}finally{await sql(q,"reset role");}
  eq("builder unblocked",await res(q,U,P,"faq",ids(18),ids(19),true),"reserved");
  eq("builder finalizes",(await fin(q,U,P,"faq",ids(18),ids(19))).status,"saved");
  eq("other owner unaffected",await res(q,V,Q,"survey",ids(20),ids(21)),"reserved");
  await sql(q,"update work_document_reservations set month_start=month_start-interval '1 month' where token=$1",[ids(21)]);
  eq("month rollover holds finalize",(await fin(q,V,Q,"survey",ids(20),ids(21))).status,"expired");
  await sql(q,"set role authenticated");try{await res(q,U,P,"faq",ids(22),ids(23));throw Error("authenticated allowed");}catch(e){eq("authenticated RPC denied",e.code,"42501");}finally{await sql(q,"reset role");}
  await sql(q,"set role service_role");eq("service role can reserve through restricted RPC",await res(q,V,Q,"survey",ids(24),ids(25)),"reserved");eq("service can release",await release(q,V,ids(25)),true);await sql(q,"reset role");
  eq("three saved docs after authorized builder",(await sql(q,"select count(*)::int n from work_items where user_id=$1",[U])).rows[0].n,3);
 }finally{await Promise.all([a.end(),b.end(),q.end()]);}
})().catch(e=>{console.error(e);process.exitCode=1});
