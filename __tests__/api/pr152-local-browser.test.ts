import {expect,it,vi} from "vitest";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {chromium} from "playwright";
const h=vi.hoisted(()=>({db:null as any, uid:"00000000-0000-4000-8000-000000000001", count:0, model:0, errors:[] as string[]}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>h.db}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:h.uid}},error:null})}})}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>({userId:h.uid,plan:"free"})}));
vi.mock("@/app/api/ai/_utils",()=>({hasAdminEnv:()=>true,enforceAndTrackAIUsage:async()=>{h.count++},groqJSON:async()=>{h.model++;return {witnessed:"You drafted one question."}}}));
vi.mock("@/lib/founderMemory",()=>({generateFounderInsight:async()=>null,deduplicateTags:(x:string[])=>x}));
vi.mock("@/lib/testMode",()=>({loadTestMode:async()=>false,markTestRun:(s:string)=>s}));
vi.mock("@/lib/server/logger",()=>({logError:(s:string)=>{h.errors.push(s)}}));
vi.mock("@/lib/server/milestoneSync",()=>({syncMilestoneForTask:async()=>null}));
vi.mock("@/lib/server/stageTransition",()=>({evaluateAndCacheStageTransition:async()=>null}));
vi.mock("@/lib/founderCognition",()=>({invalidateCognitionCache:()=>null}));
vi.mock("@/lib/server/activityLog",()=>({recordActivity:async()=>null}));
vi.mock("@/lib/learning",()=>({recordActionOutcome:async()=>false,markIgnoredAfter24h:async()=>null}));
vi.mock("@/lib/today/swapStore",()=>({resolveSwap:async()=>null}));
vi.mock("@/lib/learningLoop",()=>({getFounderIntelligenceAccuracy:async()=>null,compareFounderIntelligenceOutcome:async()=>null}));
vi.mock("@/lib/ai-providers",()=>({callModelJSON:async()=>null}));
import {POST as task} from "@/app/api/founder-context/task-complete/route";
import {GET as saved} from "@/app/api/reflections/saved/route";
import {POST as reflect} from "@/app/api/ai/reflect-action/route";

const allowed=new Set(["projects","reflections","founder_context","founder_memory","user_behavior_state","action_logs","reflexion_learning_log","today_checkin_receipts"]);
const ident=(s:string)=>{if(!/^[a-z][a-z_0-9]*$/i.test(s))throw Error("Unexpected fixture identifier");return '"'+s+'"';};
function adapter(db:any) {
  return {from:(table:string)=>{
    let mode="read", cols="*", input:any, conflict:string, cap=100, order="";
    const filters:Array<[string,string,unknown]>=[];
    const q:any={};
    q.select=(s="*")=>{cols=s;return q};
    q.limit=(n:number)=>{cap=n;return q};
    q.order=(s:string,o:any)=>{order+=(order?", ":" ORDER BY ")+ident(s)+(o?.ascending===false?" DESC":"");return q};
    for(const [m,op] of [["eq","="],["gte",">="],["lt","<"],["is","IS"]])q[m]=(c:string,v:unknown)=>{filters.push([c,op,v]);return q};
    q.not=(c:string,op:string,v:unknown)=>{if(op!=="is"||v!==null)throw Error("unsupported filter"); filters.push([c,"IS NOT",null]);return q};
    q.insert=(v:any)=>{mode="insert";input=v;return q};
    q.upsert=(v:any,o:any)=>{mode="upsert";input=v;conflict=o.onConflict;return q};
    q.update=(v:any)=>{mode="update";input=v;return q};
    q.maybeSingle=()=>exec(true);q.then=(a:any,b:any)=>exec(false).then(a,b);
    async function exec(single:boolean){
      if(!allowed.has(table))return {data:single?null:[],error:null};
      const selection=cols==="*"?"*":cols.split(",").map(s=>ident(s.trim())).join(",");
      const values:unknown[]=[];
      const param=(v:unknown)=>"$"+values.push(v!==null&&typeof v==="object"&&!Array.isArray(v)?JSON.stringify(v):v);
      const where=()=>filters.length?" WHERE "+filters.map(([c,op,v])=>ident(c)+" "+op+" "+(op.startsWith("IS")?"NULL":param(v))).join(" AND "):"";
      let res:any[]=[];
      try {
        if(mode==="read") res=(await db.query("SELECT "+selection+" FROM "+ident(table)+where()+order+" LIMIT "+Number(cap),values)).rows;
        else if(mode==="update") {
          const changes=Object.entries(input).map(([k,v])=>ident(k)+"="+param(v)).join(",");
          res=(await db.query("UPDATE "+ident(table)+" SET "+changes+where()+" RETURNING "+selection,values)).rows;
        } else for(const row of Array.isArray(input)?input:[input]) {
          const keys=Object.keys(row).filter(k=>row[k]!==undefined);
          const flags=mode==="upsert"?" ON CONFLICT ("+conflict.split(",").map(ident).join(",")+") DO UPDATE SET "+keys.map(k=>ident(k)+"=EXCLUDED."+ident(k)).join(","):"";
          const s="INSERT INTO "+ident(table)+" ("+keys.map(ident).join(",")+") VALUES ("+keys.map(k=>param(row[k])).join(",")+")"+flags+" RETURNING "+selection;
          res.push(...(await db.query(s,values.splice(0))).rows);
        }
        return {data:single?res[0]??null:res,error:null};
      } catch(e:any) {return {data:null,error:{code:e.code,message:e.message}}}
    }
    return q;
  },rpc:(name:string,args:any)=>{
    if(!["complete_task_atomic","complete_today_checkin_once","complete_today_checkin_with_handoff","complete_today_checkin_with_binding","update_streak_atomic","update_momentum_atomic"].includes(name))throw Error("Unexpected fixture RPC");
    const go=async()=>{try {const p=Object.values(args);const {rows}=await db.query("SELECT * FROM public."+ident(name)+"("+p.map((_,i)=>"$"+(i+1)).join(",")+")",p);
      return {data:name.startsWith("complete_")?rows[0]:rows[0][name],error:null};} catch(e:any) {return {data:null,error:{code:e.code,message:e.message}}}};
    return {single:go,then:(a:any,b:any)=>go().then(a,b)};
  }};
}

it.runIf(Boolean(process.env.PGLITE_PATH && process.env.PARITY_SQL && process.env.WEEKLY_PARITY_SQL && (process.env.FIXTURE_CHROME || process.env.FIXTURE_NODE_ONLY)))("exercises exact PR handlers over Chromium transport and real disposable PostgreSQL",async()=>{
  const {PGlite}=createRequire(import.meta.url)(process.env.PGLITE_PATH!);
  const db=new PGlite();
  const pid="00000000-0000-4000-8000-000000000099";
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT null::uuid $$;
    GRANT USAGE ON SCHEMA auth TO service_role;
    CREATE TABLE founder_context(user_id uuid PRIMARY KEY REFERENCES auth.users(id),trial_ends_at timestamptz);
    CREATE TABLE projects(id uuid PRIMARY KEY,user_id uuid,momentum_score smallint DEFAULT 50,streak integer DEFAULT 0,
    execution_score numeric DEFAULT 20, name text DEFAULT 'Fixture project',title text,description text,target_users text,problem text,startup_stage text DEFAULT 'Idea');
    CREATE TABLE reflections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,project_id uuid,task_id uuid,
    outcome text,note text,what_tried text,what_happened text,what_learned text,blocker text,blocker_category text,confidence integer,today_action text,created_at timestamptz);
    CREATE TABLE user_behavior_state(user_id uuid,key text,value jsonb,updated_at timestamptz,PRIMARY KEY(user_id,key));
    CREATE TABLE action_logs(user_id uuid,project_id uuid,stage text,action_shown text,outcome text,created_at timestamptz);
    CREATE TABLE reflexion_learning_log(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recommendation_shown_at timestamptz, evidence_match_score numeric,user_id uuid,project_id uuid,stage text,action_shown text,action_type text,outcome text,
      outcome_recorded_at timestamptz,session_id text,evidence_produced text,outcome_quality text,lifecycle_events jsonb);
    GRANT SELECT,INSERT ON action_logs,reflexion_learning_log TO service_role;
    ALTER TABLE founder_context ENABLE ROW LEVEL SECURITY; ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE ON founder_context,projects,reflections,user_behavior_state TO service_role;
    INSERT INTO auth.users VALUES ('${h.uid}');
    INSERT INTO projects(id,user_id) VALUES ('${pid}','${h.uid}'), ('00000000-0000-4000-8000-000000000098','${h.uid}');
  `);
  await db.exec(await readFile(process.env.PARITY_SQL!,"utf8"));
  await db.exec(await readFile(process.env.WEEKLY_PARITY_SQL!,"utf8"));
  await db.exec(`INSERT INTO weekly_goals(user_id,project_id,week_start,goal_text,tasks_done,current_score,target_tasks,target_score,status)
    VALUES ('${h.uid}','${pid}','2026-12-07','Sunday week fixture',0,20,1,21,'active'),
      ('${h.uid}','${pid}','2026-12-14','Monday week fixture',0,20,5,70,'active')`);
  await db.exec(await readFile("supabase/migrations/20261207000000_reflection_day_key.sql","utf8"));
  await db.exec(await readFile("supabase/migrations/20261210000000_today_checkin_receipts.sql","utf8"));
  await db.exec(await readFile("supabase/migrations/20261211160000_today_reflection_handoff.sql","utf8"));
  await db.exec(await readFile("supabase/migrations/20261229000100_today_checkin_binding.sql","utf8"));
  await db.exec("SET ROLE service_role");h.db=adapter(db);
  const s=createServer(async(req,res)=>{
    if(req.method==="GET"){
      if(req.url?.startsWith("/saved?")) {
        const out=await saved(new Request("http://localhost"+req.url));
        res.writeHead(out.status,{"Content-Type":"application/json"});res.end(await out.text());return;
      }
      res.setHeader("Content-Type","text/html");res.end("<title>Offline transport fixture</title>");return;
    }
    try {const bits:Uint8Array[]=[]; for await(const b of req)bits.push(b);
      const r=new Request("http://localhost"+req.url,{method:"POST",headers:{"content-type":"application/json"},body:Buffer.concat(bits)});
      const out=await(req.url==="/task"?task(r):reflect(r));res.writeHead(out.status,{"Content-Type":"application/json"});res.end(await out.text());
    } catch(e:any){res.writeHead(500,{"Content-Type":"application/json"});res.end(JSON.stringify({error:e.message}));}
  });
  await new Promise<void>((resolve,reject)=>{s.once("error",reject);s.listen(0,"127.0.0.1",resolve)});
  let browser;
  try {
    const beforeMidnight=new Date("2026-12-14T04:59:58Z"), afterMidnight=new Date("2026-12-14T05:00:02Z");
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(beforeMidnight);
    const nodeOnly=process.env.FIXTURE_NODE_ONLY==="1";
    const url="http://127.0.0.1:"+(s.address() as any).port;
    let page;
    if(!nodeOnly) {
      browser=await chromium.launch({executablePath:process.env.FIXTURE_CHROME,headless:true,args:["--no-sandbox","--disable-gpu"]});
      page=await browser.newPage({timezoneId:"America/New_York"});
      await page.clock.setFixedTime(beforeMidnight);
      await page.goto(url+"/");
    }
    const call=async(path:string,body:any)=>{
      if(page) return page.evaluate(async ({path,body})=>{try{const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};}catch{return {lost:true};}},{path,body});
      const r=await fetch(url+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      return {status:r.status,data:await r.json()};
    };
    const day=async()=>page ? page.evaluate(()=>new Date().toLocaleDateString("en-CA")) : new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"});
    const dayKey=await day();expect(dayKey).toBe("2026-12-13");
    const check={projectId:pid,stage:"Idea",taskTitle:"Draft two tutor interview questions",outcome:"partial",dayKey,operationId:"00000000-0000-4000-8000-000000000111"};
    let first: any;
    if(page) {
      await page.route("**/task",async r=>{const response=await r.fetch();first={status:response.status(),data:await response.json()};await r.abort("failed");},{times:1});
      expect(await call("/task",check)).toEqual({lost:true});
    } else first=await call("/task",check);
    expect(first.status,JSON.stringify(first)).toBe(200);
    expect(first.data.executionScore).toBe(21);
    const scores=async()=>(await db.query("SELECT xp,streak,momentum_score,tasks_completed_total FROM founder_context")).rows[0];
    expect((await scores()).tasks_completed_total).toBe(1);
    const reopenCheckin=async(project:string,day:string)=>{
      const path="/saved?projectId="+project+"&dayKey="+day;
      return page? page.evaluate(async p=>(await fetch(p)).json(),path):(await fetch(url+path)).json();
    };
    expect(await reopenCheckin(pid,dayKey)).toEqual({success:true,reflection:null,checkin:{action:check.taskTitle,outcome:"partial"}});
    expect(await reopenCheckin("00000000-0000-4000-8000-000000000098",dayKey)).toEqual({success:true,reflection:null,checkin:null});
    expect(await reopenCheckin(pid,"2026-12-14")).toEqual({success:true,reflection:null,checkin:null});
    const body={outcome:"partial",projectId:pid,stage:"Idea",todayAction:check.taskTitle,confidence:4,streak:1,note:"I drafted one of the two questions.",dayKey,idempotencyKey:"fixture-stable-request"};
    let receipt:string;
    if(page) {
      await page.route("**/reflect",async r=>{const x=await r.fetch();const j=await x.json();receipt=j.data?.reflectionId;await r.abort("failed");},{times:1});
      expect(await call("/reflect",body)).toEqual({lost:true});
    } else {
      const committed=await call("/reflect",body);
      expect(committed.status,JSON.stringify(committed)).toBe(200);
      receipt=committed.data?.data?.reflectionId; // deliberately not delivered to the retrying fixture
    }
    const rows=async()=>(await db.query("SELECT id,day_key,outcome,today_action FROM reflections")).rows;
    expect(receipt!).toBeTruthy();
    expect(await rows()).toEqual([{id:receipt!,day_key:dayKey,today_action:check.taskTitle,outcome:"partial"}]);
    const savedScore=await scores();
    expect(h.count).toBe(1);expect(h.model).toBe(1);
    vi.setSystemTime(afterMidnight);await page?.clock.setFixedTime(afterMidnight);expect(await day()).toBe("2026-12-14");
    const retry=await call("/reflect",body);expect(retry.data?.data?.reflectionId).toBe(receipt!);
    expect(await rows()).toHaveLength(1);expect(await scores()).toEqual(savedScore);
    const qs=(day:string)=>"/saved?projectId="+pid+"&dayKey="+day+"&reflectionId="+receipt;
    const read=async(path:string)=>page? page.evaluate(async path=>(await fetch(path)).json(),path):(await fetch(url+path)).json();
    expect((await read(qs(dayKey))).reflection).toMatchObject({id:receipt!,day_key:dayKey,outcome:"partial",today_action:check.taskTitle});
    expect((await read(qs("2026-12-14"))).reflection).toBeNull();
    expect(h.count).toBe(1);expect(h.model).toBe(1);
    expect(h.errors.filter(x=>/streak|momentum|reflection-insert/.test(x))).toEqual([]);
    const goalRows=async()=>(await db.query("SELECT week_start::text,tasks_done,current_score::integer,status FROM weekly_goals ORDER BY week_start")).rows;
    const beforeConfirmGoals=await goalRows();
    expect(beforeConfirmGoals).toEqual([
      {week_start:"2026-12-07",tasks_done:1,current_score:21,status:"surpassed"},
      {week_start:"2026-12-14",tasks_done:0,current_score:20,status:"active"},
    ]);
    // Today's current task is different after midnight: confirming uses the separately stored original body.
    const replacement={...check,taskTitle:"New Monday task",dayKey:"2026-12-14"};
    expect((await call("/task",{...replacement,confirmOnly:true})).status).toBe(404);
    expect((await call("/task",{...check,confirmOnly:true})).data).toEqual({ok:true,lastCheckinDate:dayKey});
    expect(await scores()).toEqual(savedScore);
    expect(await goalRows()).toEqual(beforeConfirmGoals);
    const sameCheck=await call("/task",check);expect(sameCheck.status).toBe(200);
    const replay=await scores();
    console.info("Partly done accepted; lost reflection response replay preserved original day, row, score and usage: PASS.");
    console.info("Separate keyed Today check-in retry preserved task total",savedScore.tasks_completed_total,"→",replay.tasks_completed_total,"and XP",savedScore.xp,"→",replay.xp);
    expect(replay).toEqual(savedScore);
    expect(sameCheck.data).toMatchObject({replayed:true,xp:first.data.xp,tasksCompletedTotal:1,lastCheckinDate:dayKey});
    expect((await call("/task",{...check,dayKey:"2026-12-14"})).status).toBe(409);
    expect((await call("/task",{...check,outcome:"completed"})).status).toBe(409);
    expect((await call("/task",{...check,taskTitle:"Other task"})).status).toBe(409);
    expect((await call("/task",{...check,projectId:"00000000-0000-4000-8000-000000000098"})).status).toBe(409);
    const execution=async()=>(await db.query("SELECT execution_score::integer AS score FROM projects WHERE id=$1",[pid])).rows[0].score;
    expect(await execution()).toBe(21);
    const effectCounts=async()=>(await db.query("SELECT (SELECT count(*)::int FROM action_logs) AS action_logs,(SELECT count(*)::int FROM reflexion_learning_log) AS learning_logs,(SELECT tasks_accepted_this_week FROM founder_context) AS weekly")).rows[0];
    expect(await effectCounts()).toEqual({action_logs:1,learning_logs:1,weekly:1});
    const superseding=await call("/reflect",{...body,idempotencyKey:"fixture-fresh-reflection",note:"Actually, I tested the first question too."});
    const supersedingId=superseding.data?.data?.reflectionId;
    expect(supersedingId).toBeTruthy();
    expect(supersedingId).not.toBe(receipt!);
    expect((await read("/saved?projectId="+pid+"&dayKey="+dayKey+"&reflectionId="+supersedingId)).reflection.id).toBe(supersedingId);
    expect((await read(qs(dayKey))).reflection.id).toBe(receipt!);
    const scoresBeforeBlocked = await scores();
    const blocked={...check,dayKey:"2026-12-14",outcome:"blocked",operationId:"00000000-0000-4000-8000-000000000112"};
    expect((await call("/task",blocked)).status).toBe(200);
    expect((await call("/task",blocked)).data).toMatchObject({replayed:true,executionScore:16});
    expect(await execution()).toBe(16);
    expect((await goalRows())[1]).toMatchObject({tasks_done:0,current_score:16});
    expect(await effectCounts()).toEqual({action_logs:2,learning_logs:2,weekly:1});
    expect(await scores()).toEqual(scoresBeforeBlocked);
  } finally {
    vi.useRealTimers();await browser?.close();await new Promise<void>(ok=>s.close(()=>ok()));await db.close();
  }
},45000);
