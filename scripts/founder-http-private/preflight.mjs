// Private test-only stage preflight. Static labels and bounded owner-scoped
// GET counts; no response bodies, IDs, tokens, URLs or credentials are logged.
// Catalog checked Dec 30: legacy ai_usage and ai_usage_daily absent;
// ai_usage_by_month and ai_usage_by_day present and required. Do not broadly
// tolerate absent-table errors on any required fixture table.
export const cleanupTables=Object.freeze(['experiment_evidence','experiment_events','reflections','action_logs','user_behavior_state','work_items','customer_experiments','reflexion_learning_log','founder_context','ai_usage_by_month','ai_usage_by_day','projects']);
export const checkTables=Object.freeze(['activity_log','weekly_goals','founder_memory','project_stage_evidence','today_checkin_receipts','survey_observation_receipts','recovery_mission_receipts','recovery_skip_pilot_enrollments','recovery_skip_pilot_receipts','subscriptions','integrations']);
export const stageInapplicableLegacyTables=Object.freeze(['ai_usage','ai_usage_daily','feed_events','score_history','today_quality_events']);
const tables=new Set([...cleanupTables,...checkTables]);
const errorCodes=new Set(['PGRST205','PGRST204','PGRST301','PGRST302','PGRST003','42P01','42703','42501','user_not_found','invalid_jwt','bad_jwt','unexpected_failure','not_admin']);
const statusCodes=new Set([0,400,401,403,404,405,406,408,409,422,429,500,502,503,504]);
export function safeRemoteClass(r){const status=r?.error?.status??r?.status;const code=r?.error?.code;return `status_${statusCodes.has(status)?status:'other'}_code_${errorCodes.has(code)?code:'other'}`;}
const failed=label=>{throw new Error(label)};
export const absent=r=>r.error?.status===404||r.error?.code==='user_not_found';
export async function exactOwnerCount(db,t,ids,checkpoint=()=>{}){
 if(!tables.has(t))failed('UNREVIEWED_TABLE');
 checkpoint('COUNT_'+t);
 // HEAD responses may hide PostgREST JSON error codes, and some gateways omit
 // the Content-Range count header. A GET limited to one exact-fake-owner ID
 // retains status/code and total count without reading any real owner row.
 const r=await db.from(t).select('user_id',{count:'exact'}).in('user_id',ids).limit(1);
 if(r.error)failed('COUNT_REMOTE_'+t+'_'+safeRemoteClass(r));
 if(!Number.isInteger(r.count)||r.count<0)failed('COUNT_UNAVAILABLE_'+t);
 if(!Array.isArray(r.data)||r.data.length!==Math.min(r.count,1)||r.data.some(x=>!ids.includes(x.user_id)))failed('COUNT_SHAPE_'+t);
 return r.count;
}
export async function runReadOnlyPreflight(db,actors,checkpoint=()=>{}){
 const owners=[actors.A.user,actors.B.user];
 for(const who of ['A','B']){
  checkpoint('AUTH_ABSENCE_'+who);const r=await db.auth.admin.getUserById(actors[who].user);
  if(!absent(r))failed(r.error?'AUTH_REMOTE_'+who+'_'+safeRemoteClass(r):'AUTH_COLLISION_'+who);
 }
 for(const t of tables){if(await exactOwnerCount(db,t,owners,checkpoint)!==0)failed('ROW_COLLISION_'+t);}
 checkpoint('PREFLIGHT_READS_COMPLETE');
}
// Only errors intentionally emitted by this module qualify for static log output.
// Every other error remains a fixed unknown label; no raw error.message or stack.
export function redactPreflightFailure(e){
 const name=String(e?.message??'');
 if(name==='UNREVIEWED_TABLE'||/^AUTH_COLLISION_[AB]$/.test(name))return name;
 for(const t of tables)if([`COUNT_UNAVAILABLE_${t}`,`COUNT_SHAPE_${t}`,`ROW_COLLISION_${t}`].includes(name))return name;
 for(const prefix of ['AUTH_REMOTE_A','AUTH_REMOTE_B',...Array.from(tables,t=>'COUNT_REMOTE_'+t)])for(const st of [...statusCodes,'other'])for(const co of [...errorCodes,'other'])if(name===`${prefix}_status_${st}_code_${co}`)return name;
 return 'PREFLIGHT_UNKNOWN';
}
