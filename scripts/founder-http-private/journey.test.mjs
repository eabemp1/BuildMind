import test from 'node:test';
import assert from 'node:assert/strict';
import {actors,action,brief,cache,day,guideId,identity,id,runJourney,validateAppOrigin} from './journey.mjs';
function fixture({badBinding=false,leak=false,badCap=false}={}) {
 const db={A:{checkin:[],reflection:[],work:[],evidence:[]},B:{checkin:[],reflection:[],work:[],evidence:[]}}; let obs=null;
 const answer=(status,json)=>({status,json,contentType:'application/json',text:JSON.stringify(json)});
 const inspect=async(type,actor)=>structuredClone(db[actor.user===actors.A.user?'A':'B'][type]);
 const call=async({who,path,method,body})=>{
  const url=new URL(path,'https://127.0.0.1:38445'),p=url.pathname,q=url.searchParams, me=actors[who], own=db[who];
  if(!who)return answer(401,{});
  if(['/today','/reflect','/work'].includes(p))return {status:200,contentType:'text/html',text:'<html>'+'.'.repeat(1100)+'</html>'};
  if(p==='/api/user/behavior-state')return answer(200,{values:{active_project_id:me.project,today_action_cache:cache(who)}});
  if(p==='/api/founder-context/task-complete'){
   if(body.projectId!==me.project)return answer(409,{ok:false});
   const replayed=own.checkin.length>0;
   if(!replayed)own.checkin.push({operation_id:me.dayOp,recommendation_id:badBinding?id(99):me.recommendation,action_identity:identity(who),binding_checked:true,task_title:action(who)});
   return answer(200,{ok:true,replayed,xpEarned:10});
  }
  if(p==='/api/reflections/saved'){
   if(q.get('projectId')!==me.project)return answer(200,{reflection:leak?db.A.reflection[0]??null:null,checkin:null});
   const r=own.reflection[0];if(r)return answer(200,{reflection:r});
   return answer(200,{reflection:null,checkin:own.checkin[0]?{action:action(who),outcome:'completed'}:null,checkinId:own.checkin[0]?.operation_id});
  }
  if(p==='/api/ai/reflect-action'){
   if(body.projectId!==me.project)return answer(404,{});
   if(!own.reflection.length)own.reflection.push({id:id(45),today_action:action(who)});
   return answer(200,{success:true,data:{reflectionId:own.reflection[0].id}});
  }
  if(p==='/api/work/interview-starter'){
   if(body.projectId!==me.project)return answer(404,{});
   const identity=guideId(who,{audience:body.audience,learn:body.learn});
   const existing=own.work.find(x=>x.id===identity);if(existing)return answer(200,{created:false,item:existing});
   if(own.work.length>=2&&!badCap)return answer(402,{});
   const item={id:identity,project_id:me.project,payload:{sections:[{bullets:[1,2,3,4,5,6]}]},note:null};own.work.push(item);return answer(201,{created:true,item});
  }
  if(p==='/api/work/items'){
   const item=own.work.find(x=>x.id===(body?.id??q.get('id')));
   if(method==='GET')return item?answer(200,{item}):answer(404,{});
   if(method==='PATCH'&&item)item.note=body.note;
   if(method==='DELETE'&&item)own.work=own.work.filter(x=>x!==item);
   return answer(200,{ok:true});
  }
  if(p==='/api/work/survey-evidence'){
   if(method==='GET'){if(q.get('projectId')!==me.project)return answer(404,{});return answer(200,{receipt:obs,experiments:[{id:me.experiment}],revision:'a'.repeat(64)});}
   if(!body.permissionConfirmed||body.rawResponses)return answer(400,{});
   if(body.experimentId!==me.experiment)return answer(404,{});
   if(obs?.operationId===body.operationId)return answer(200,{receipt:obs});
   obs={operationId:body.operationId,observation:body.observation,active:body.observation!=='withdrawn'};
   own.evidence=obs.active?[{status:'founder_report',note:'Participant described experiencing the problem'}]:[];
   return answer(201,{receipt:obs});
  }
  throw Error('unhandled mock route');
 };
 return {call,inspect};
}
test('contract driver performs complete mock journey',async()=>{const r=await runJourney(fixture());assert.ok(r.checks>=60);console.log('Mock-only journey assertions:',r.checks);});
test('wrong bound recommendation fails closed',async()=>assert.rejects(runJourney(fixture({badBinding:true})),/bound shown recommendation/));
test('foreign reflection leak fails closed',async()=>assert.rejects(runJourney(fixture({leak:true})),/foreign reflection hidden/));
test('two parallel successes violate cap',async()=>assert.rejects(runJourney(fixture({badCap:true})),/atomic shared free cap statuses/));
test('allow exact loopback HTTPS only',()=>{assert.equal(validateAppOrigin('https://127.0.0.1:38445'),'https://127.0.0.1:38445');for(const u of ['https://buildmind.live','http://127.0.0.1:38445','https://127.0.0.1:38445/evil','https://127.0.0.1:38445/?x=y','https://user@127.0.0.1:38445'])assert.throws(()=>validateAppOrigin(u));});

test('journey checkpoints expose only static route/actor/status labels and assertion ordinals',async()=>{const labels=[];await runJourney({...fixture(),checkpoint:x=>labels.push(x)});assert.ok(labels.length>100);assert.ok(labels.includes('HTTP_GET_TODAY_A'));assert.ok(labels.includes('INSPECT_CHECKIN_A'));assert.ok(labels.every(x=>/^[A-Z0-9_]+$/.test(x)));assert.ok(labels.every(x=>!x.includes('F1DC')&&!x.includes('FIXTURE')));});
