// Private release-gate driver. No network on import; no app or database mutations
// unless an authorized caller supplies a transport to the exact isolated staging app.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
export const SHA='02d3f416fa26f5916faed24c3be7be74847d1f30';
export const STAGE='https://aivqbmgecuwrhwqstnbz.supabase.co';
export const id=n=>`f1dc2026-1230-4000-9000-${String(n).padStart(12,'0')}`;
export const actors={A:{user:id(1),project:id(3),recommendation:id(5),experiment:id(7),dayOp:id(9),surveyOp:id(11),withdrawOp:id(12)},B:{user:id(2),project:id(4),recommendation:id(6),experiment:id(8),dayOp:id(10),surveyOp:id(13),withdrawOp:id(14)}};
export const action=who=>`Review the café booking workflow ${who} with one owner`;
export const stage='Validation';
export const brief=who=>({audience:`Café operators ${who}`,learn:'How bookings are currently handled'});
export const identity=(who)=>createHash('sha256').update(JSON.stringify([action(who),stage,actors[who].recommendation,actors[who].recommendation])).digest('hex');
export function guideId(who,b=brief(who)) {const a=actors[who];const v=createHash('sha256').update(JSON.stringify(['interview-starter-v1',a.user,a.project,b.audience,b.learn])).digest().subarray(0,16);v[6]=v[6]&15|128;v[8]=v[8]&63|128;const h=v.toString('hex');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');}
export const day=()=>new Date().toISOString().slice(0,10);
export const checks=[];
const query=(path,obj)=>path+'?'+new URLSearchParams(obj);
export function cache(who,date=day()) {const a=actors[who];return {date,stage,projectId:a.project,data:{action:action(who),message:'One clear next step',why:'Understand how a booking is handled',time:'15 minutes',isAI:true,log_row_id:a.recommendation,intelligence:{recommendation_id:a.recommendation}}};}
export function validateAppOrigin(origin){const u=new URL(origin);assert.equal(u.protocol,'https:');assert.ok(['127.0.0.1','localhost'].includes(u.hostname));assert.ok(u.port);assert.equal(u.pathname,'/');assert.equal(u.search,'');assert.equal(u.hash,'');assert.equal(u.username,'');assert.equal(u.password,'');return u.origin;}
export async function runJourney({call,inspect:inspectFixture,date=day(),checkpoint=()=>{}}) {
 checks.length=0; const a=actors.A,b=actors.B, guide=guideId('A'), report={};
 const routeLabels={'/today':'TODAY','/reflect':'REFLECT','/work':'WORK','/api/user/behavior-state':'BEHAVIOR_STATE','/api/work/items':'WORK_ITEM','/api/founder-context/task-complete':'CHECKIN','/api/reflections/saved':'SAVED_REFLECTION','/api/ai/reflect-action':'REFLECT_ACTION','/api/work/interview-starter':'INTERVIEW','/api/work/survey-evidence':'SURVEY'};
 const check=(name,value)=>{checkpoint('ASSERT_'+String(checks.length+1));assert.ok(value,name);checks.push(name);};
 const eq=(name,got,want)=>{checkpoint('ASSERT_'+String(checks.length+1));assert.deepEqual(got,want,name);checks.push(name);};
 const inspect=async(type,actor)=>{assert.ok(['checkin','reflection','work','evidence'].includes(type));checkpoint('INSPECT_'+type.toUpperCase()+'_'+(actor===a?'A':'B'));return inspectFixture(type,actor);};
 const req=async(who,path,method='GET',body,allowed=[200])=>{assert.ok(path.startsWith('/')&&!path.startsWith('//'));const route=routeLabels[path.split('?')[0]];assert.ok(route&&['GET','POST','PATCH','DELETE'].includes(method)&&[null,'A','B'].includes(who));checkpoint('HTTP_'+method+'_'+route+'_'+(who??'ANON'));const r=await call({who,path,method,body});checkpoint('HTTP_STATUS_'+(Number.isInteger(r.status)&&r.status>=100&&r.status<=599?r.status:'OTHER'));check(`${method} ${path.split('?')[0]} ${who??'anon'} status`,allowed.includes(r.status));return r;};
 const json=async(...args)=>(await req(...args)).json;
 const saved=(who,project=actors[who].project)=>query('/api/reflections/saved',{projectId:project,dayKey:date});
 const survey=(who,work,project=actors[who].project)=>query('/api/work/survey-evidence',{workId:work,projectId:project});
 const item=work=>query('/api/work/items',{id:work});
 const send=(who,path,body,allowed=[200])=>json(who,path,'POST',body,allowed);
 const checkin=(who)=>({projectId:actors[who].project,taskTitle:action(who),stage,outcome:'completed',log_row_id:actors[who].recommendation,recommendation_id:actors[who].recommendation,dayKey:date,operationId:actors[who].dayOp});
 // Actual signed-in route HTML plus API path. HTML alone is not a visual/browser proof.
 for(const who of ['A','B']){
   const x=actors[who];for(const route of ['/today','/reflect',query('/work',{start:'interview',project:x.project})]) {const r=await req(who,route);check('HTML route '+who+' '+route, r.contentType?.includes('text/html')&&r.text.length>1000);}
   const v=await json(who,query('/api/user/behavior-state',{keys:'active_project_id,today_action_cache'}));eq('own active project '+who,v.values.active_project_id,x.project);eq('exact saved displayed action '+who,v.values.today_action_cache.data.action,action(who));eq('displayed recommendation '+who,v.values.today_action_cache.data.log_row_id,x.recommendation);
 }
 await req(null,'/api/work/items','GET',undefined,[401]);
 await send('B','/api/founder-context/task-complete',{...checkin('A'),operationId:id(30)},[409,503]);
 const one=await send('A','/api/founder-context/task-complete',checkin('A'));eq('first completion confirmed',one.ok,true);
 const replay=await send('A','/api/founder-context/task-complete',checkin('A'));eq('exact replay',replay.replayed,true);
 eq('score receipt stable across replay',replay.xpEarned,one.xpEarned);
 const receipt=await inspect('checkin',a);eq('one receipt',receipt.length,1);eq('bound shown recommendation',receipt[0].recommendation_id,a.recommendation);eq('bound receipt identity',receipt[0].action_identity,identity('A'));eq('binding checked',receipt[0].binding_checked,true);
 const before=await json('A',saved('A'));eq('reflection handoff exact action',before.checkin.action,action('A'));eq('reflection handoff exact operation',before.checkinId,a.dayOp);
 const foreign=await json('B',saved('B',a.project));eq('foreign check-in not exposed',foreign.checkin,null);
 const reflection={outcome:'completed',note:'Reviewed the current booking steps and recorded the process.',what_tried:'Reviewed one booking workflow.',what_happened:'Recorded the steps used.',what_learned:'The order of steps varies.',confidence:4,stage,todayAction:'Incorrect stale client title',projectId:a.project,checkinId:a.dayOp,dayKey:date,idempotencyKey:'f1dc-reflect-a',signal:{kind:'none',count:0}};
 await send('B','/api/ai/reflect-action',reflection,[404]);
 const ref=await send('A','/api/ai/reflect-action',reflection);eq('reflection persisted',ref.success,true);check('reflection receipt exists',typeof ref.data?.reflectionId==='string');
 const ref2=await send('A','/api/ai/reflect-action',reflection);eq('reflection retry exact id',ref2.data?.reflectionId,ref.data.reflectionId);
 const reflectRows=await inspect('reflection',a);eq('single persisted reflection',reflectRows.length,1);eq('authoritative task not stale title',reflectRows[0].today_action,action('A'));eq('reflection row ID',reflectRows[0].id,ref.data.reflectionId);
 const reopened=await json('A',query('/api/reflections/saved',{projectId:a.project,dayKey:date,reflectionId:ref.data.reflectionId}));eq('exact reopened reflection',reopened.reflection?.id,ref.data.reflectionId);
 const hidden=await json('B',query('/api/reflections/saved',{projectId:a.project,dayKey:date,reflectionId:ref.data.reflectionId}));eq('foreign reflection hidden',hidden.reflection,null);
 const input={...brief('A'),projectId:a.project};await send('B','/api/work/interview-starter',input,[404]);
 const previewBefore=await inspect('work',a);eq('preview has no persisted Work rows',previewBefore.length,0);
 const made=await send('A','/api/work/interview-starter',input,[201]);eq('explicit save created',made.created,true);eq('deterministic guide id',made.item.id,guide);eq('right owner project',made.item.project_id,a.project);
 check('six deterministic prompts',made.item.payload.sections[0].bullets.length===6);
 const again=await send('A','/api/work/interview-starter',input);eq('same-guide replay no new row',again.created,false);eq('same guide id',again.item.id,guide);
 await req('B',item(guide),'GET',undefined,[404]);
 // Parallel distinct guide attempts: exactly one remaining free allowance.
 const cap=await Promise.all([1,2].map(n=>req('A','/api/work/interview-starter','POST',{...input,learn:`Compare workflow variation ${n}`},[201,402])));
 eq('atomic shared free cap statuses',cap.map(x=>x.status).sort(),[201,402]);eq('exactly two saved Work documents',(await inspect('work',a)).length,2);
 const snapshot=await json('A',survey('A',guide));eq('survey empty receipt',snapshot.receipt,null);check('owned running experiment selectable',snapshot.experiments.some(e=>e.id===a.experiment));await req('B',survey('B',guide,a.project),'GET',undefined,[404]);
 const observation={projectId:a.project,workId:guide,experimentId:a.experiment,revision:snapshot.revision,operationId:a.surveyOp,correctsOperation:null,observation:'problem_observed',confirmed:true,permissionConfirmed:true};
 await send('A','/api/work/survey-evidence',{...observation,permissionConfirmed:false},[400]);await send('A','/api/work/survey-evidence',{...observation,rawResponses:'DO NOT STORE'},[400]);await send('A','/api/work/survey-evidence',{...observation,experimentId:b.experiment},[404]);eq('no unconsented evidence',(await inspect('evidence',a)).length,0);
 const obs=await send('A','/api/work/survey-evidence',observation,[201]);eq('consented active category',obs.receipt.observation,'problem_observed');eq('active projection',obs.receipt.active,true);
 const obsReplay=await send('A','/api/work/survey-evidence',observation);eq('consent replay exact operation',obsReplay.receipt.operationId,a.surveyOp);
 const evidence=await inspect('evidence',a);eq('one category-only evidence row',evidence.length,1);eq('founder_report not verified',evidence[0].status,'founder_report');eq('category note',evidence[0].note,'Participant described experiencing the problem');
 check('no raw response forwarded',!JSON.stringify(evidence).includes('DO NOT STORE'));
 const withdrawn=await send('A','/api/work/survey-evidence',{...observation,operationId:a.withdrawOp,correctsOperation:a.surveyOp,observation:'withdrawn'},[201]);eq('explicit withdrawal inactive',withdrawn.receipt.active,false);eq('withdrawn projection absent',(await inspect('evidence',a)).length,0);
 // The legacy PATCH/DELETE deliberately return generic ok, including unmatched foreign ID;
 // verify no cross-owner mutation instead of expecting a false 404 contract.
 await json('B','/api/work/items','PATCH',{id:guide,note:'foreign edit denied'});eq('foreign edit had no effect',(await json('A',item(guide))).item.note??null,null);
 const edited=await json('A','/api/work/items','PATCH',{id:guide,note:'Private reviewed guide',status:'used'});eq('legit owner edit success',edited.ok,true);eq('legit note persisted',(await json('A',item(guide))).item.note,'Private reviewed guide');
 await json('B',item(guide),'DELETE');eq('foreign delete had no effect',(await json('A',item(guide))).item.id,guide);
 await json('A',item(guide),'DELETE');await req('A',item(guide),'GET',undefined,[404]);
 eq('B remains unaffected Work rows',(await inspect('work',b)).length,0);eq('B has no check-ins',(await inspect('checkin',b)).length,0);eq('B has no reflections',(await inspect('reflection',b)).length,0);eq('B has no evidence',(await inspect('evidence',b)).length,0);
 report.checks=checks.length;return report;
}
