// Isolated migration proof. Run with PGLITE_PATH=/path/to/@electric-sql/pglite node scripts/smoke-today-checkin-binding.cjs.
// The existing score RPC is a fixture; this tests the actual binding migration and replay boundary, not scoring or hosted ingress.
const { PGlite } = require(process.env.PGLITE_PATH);
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
 const db = new PGlite();
 const A='aaaaaaaa-0000-4000-8000-000000000000', B='bbbbbbbb-0000-4000-8000-000000000000';
 const P='aaaaaaaa-1111-4111-8111-111111111111', Q='bbbbbbbb-1111-4111-8111-111111111111';
 const R='aaaaaaaa-2222-4222-8222-222222222222', S='bbbbbbbb-2222-4222-8222-222222222222';
 const op=n=>`aaaaaaaa-3333-4333-8333-${String(n).padStart(12,'0')}`;
 const day='2026-12-28', title='Same action';
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE TABLE today_checkin_receipts(user_id uuid,operation_id uuid,project_id uuid,day_key date,outcome text,action_identity text,task_title text,PRIMARY KEY(user_id,operation_id));
 CREATE TABLE user_behavior_state(user_id uuid,key text,value jsonb, PRIMARY KEY(user_id,key));
 CREATE TABLE reflexion_learning_log(id uuid PRIMARY KEY,user_id uuid,project_id uuid,action_shown text,recommendation_shown_at timestamptz,evidence_match_score numeric);
 GRANT SELECT,INSERT,UPDATE ON today_checkin_receipts,user_behavior_state,reflexion_learning_log TO service_role;
 CREATE FUNCTION complete_today_checkin_with_handoff(p_user_id uuid,p_operation_id uuid,p_project_id uuid,p_day_key date,p_outcome text,p_action_identity text,p_signal numeric,p_days integer,p_stage text,p_task_title text)
 RETURNS TABLE(replayed boolean,receipt jsonb) LANGUAGE plpgsql AS $$ DECLARE cnt integer; old today_checkin_receipts%ROWTYPE; BEGIN
 INSERT INTO today_checkin_receipts VALUES(p_user_id,p_operation_id,p_project_id,p_day_key,p_outcome,p_action_identity,p_task_title) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS cnt=ROW_COUNT;
 IF cnt=0 THEN SELECT * INTO old FROM today_checkin_receipts WHERE user_id=p_user_id AND operation_id=p_operation_id;
 IF old.project_id<>p_project_id OR old.action_identity<>p_action_identity THEN RAISE EXCEPTION 'mismatched receipt' USING ERRCODE='22023'; END IF; END IF;
 RETURN QUERY SELECT cnt=0,'{}'::jsonb; END $$;
 GRANT EXECUTE ON FUNCTION complete_today_checkin_with_handoff(uuid,uuid,uuid,date,text,text,numeric,integer,text,text) TO service_role;`);
 await db.exec(fs.readFileSync('supabase/migrations/20261229000100_today_checkin_binding.sql','utf8'));
 const cache=async (id,project=P)=>db.query('INSERT INTO user_behavior_state VALUES($1,\'today_action_cache\',$2) ON CONFLICT(user_id,key) DO UPDATE SET value=EXCLUDED.value',[A,JSON.stringify({projectId:project,date:day,data:{action:title,log_row_id:id,intelligence:{recommendation_id:id}}})]);
 await db.query('INSERT INTO reflexion_learning_log VALUES($1,$2,$3,$4,now(),NULL),($5,$6,$7,$4,now(),NULL)',[R,A,P,title,S,B,Q]);
 const call=async (n,id=R,identity='hash-'+n)=> (await db.query('SELECT * FROM complete_today_checkin_with_binding($1,$2,$3,$4,$5,$6,0,1,$7,$8,$9,$10)',[A,op(n),P,day,'blocked',identity,'MVP',title,id,'MVP'])).rows[0];
 await db.exec('SET ROLE service_role');
 await cache(R);assert.equal((await call(1)).bound_recommendation_id,R);
 await cache(S);assert.equal((await call(1)).bound_recommendation_id,R);assert.equal((await call(1)).replayed,true);
 assert.equal((await call(2,S)).bound_recommendation_id,null); // cache matches title but foreign owner/project
 await cache(R,Q);assert.equal((await call(3)).bound_recommendation_id,null); // wrong project cache
 await cache(R);assert.equal((await call(3)).bound_recommendation_id,null); // never backfill checked-unbound
 await db.query('UPDATE reflexion_learning_log SET evidence_match_score=1 WHERE id=$1',[R]);assert.equal((await call(4)).bound_recommendation_id,null);
 await db.query('UPDATE reflexion_learning_log SET evidence_match_score=NULL WHERE id=$1',[R]);
 await db.query('INSERT INTO today_checkin_receipts(user_id,operation_id,project_id,day_key,outcome,action_identity,task_title) VALUES($1,$2,$3,$4,$5,$6,$7)',[A,op(5),P,day,'blocked','hash-5',title]);
 assert.equal((await call(5)).bound_recommendation_id,null); // legacy replay must not backfill
 const rows=(await db.query('SELECT operation_id,binding_checked,recommendation_id,action_stage FROM today_checkin_receipts ORDER BY operation_id')).rows;
 assert.deepEqual(rows.map(x=>[x.binding_checked,x.recommendation_id,x.action_stage]),[[true,R,'MVP'],[true,null,null],[true,null,null],[true,null,null],[false,null,null]]);
 await assert.rejects(()=>call(1,S,'new-hash'),/mismatched receipt/);
 await db.exec(`RESET ROLE; CREATE FUNCTION reject_binding() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.binding_checked THEN RAISE EXCEPTION 'binding write failed'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_binding BEFORE UPDATE ON today_checkin_receipts FOR EACH ROW EXECUTE FUNCTION reject_binding(); SET ROLE service_role;`);
 await assert.rejects(()=>call(6),/binding write failed/);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM today_checkin_receipts WHERE operation_id=$1',[op(6)])).rows[0].n,0);
 await db.exec('RESET ROLE; SET ROLE authenticated');await assert.rejects(()=>call(6),/permission denied/);
 await db.close(); console.log('PASS: local migration binding, exact replay, foreign row, cache project, unbound replay, scored row, legacy replay, mismatched identity, rollback, role denial.');
})().catch(e=>{console.error(e);process.exit(1)});
