import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLocalTodayState, readTodayBehavior, scopedTodayCache } from '@/lib/today/reentryCache';
const scope={ownerId:'owner-A',projectId:'project-A',stage:'Validation',day:'2027-01-01'};
const raw={action:'Draft and post 3 tweets — on WhatsApp',message:'Draft',why:'Learn what happened',time:'15 min',log_row_id:'bound-receipt'};
const cache={date:scope.day,projectId:scope.projectId,stage:scope.stage,instance:'bound-instance',generatedAt:new Date(2027,0,1,10).toISOString(),data:raw};
const valid=(v:unknown):v is typeof raw=>Boolean(v&&typeof v==='object'&&typeof (v as typeof raw).action==='string');
const before=new Date(2027,0,1,9).getTime(), after=new Date(2027,0,1,11).getTime();
afterEach(()=>vi.unstubAllGlobals());
describe('Today re-entry scope',()=>{
 it('retains exact raw action and receipt/instance for a verified same-day project',()=>{
   const result=scopedTodayCache(cache,scope,valid,{reflectionTime:before});
   expect(result).toBe(cache);expect(result?.data).toBe(raw);expect(result?.instance).toBe('bound-instance');
 });
 it.each([{ownerId:''},{projectId:'other-project'},{stage:'Launch'},{day:'2027-01-02'}])('refuses wrong scope %j',different=>{
   expect(scopedTodayCache(cache,{...scope,...different},valid)).toBeNull();
 });
 it('invalidates check-in, explicit refresh, invalid payload and newer reflection (local day)',()=>{
   for(const options of [{checkinDay:scope.day},{force:true},{reflectionTime:after}])expect(scopedTodayCache(cache,scope,valid,options)).toBeNull();
   expect(scopedTodayCache({...cache,data:null},scope,valid)).toBeNull();
   expect(scopedTodayCache({...cache,generatedAt:undefined},scope,valid,{reflectionTime:after})).toBeNull();
   expect(scopedTodayCache({...cache,generatedAt:undefined},scope,valid,{reflectionTime:before,cacheTime:after})?.instance).toBe('bound-instance');
 });
 it('does not bust from yesterday or a different timezone UTC day',()=>{
   const yesterday=new Date(2026,11,31,23,30).getTime();
   expect(scopedTodayCache(cache,scope,valid,{reflectionTime:yesterday})).toEqual(cache);
 });
 it('reads only the verified user namespace, never global or peer data',()=>{
   const map=new Map([['bm_today_action_cache_owner-A',JSON.stringify({...cache,data:{...raw,action:'unscoped'}})],['bm_u:owner-B:bm_today_action_cache_owner-A',JSON.stringify({...cache,data:{...raw,action:'peer'}})],['bm_u:owner-A:bm_today_action_cache_owner-A',JSON.stringify(cache)],['bm_u:owner-A:bm_checkin_done_date_owner-A',scope.day]]);
   const store={getItem:(key:string)=>map.get(key)??null};
   expect(readLocalTodayState(store,'owner-A')).toMatchObject({cache,checkinDay:scope.day});
   map.delete('bm_u:owner-A:bm_today_action_cache_owner-A');expect(readLocalTodayState(store,'owner-A').cache).toBeNull();
   expect(readLocalTodayState(store,'owner-B').cache).toBeNull();
 });
});
describe('authoritative read before generation',()=>{
 it('requires exact expected owner and a valid response shape',async()=>{
   const fetch=vi.fn().mockResolvedValue(Response.json({ok:true,ownerVerified:true,values:{today_action_cache:cache}}));vi.stubGlobal('fetch',fetch);
   const result=await readTodayBehavior<{today_action_cache:typeof cache}>(new AbortController().signal,scope.ownerId);
   expect(result.today_action_cache).toEqual(cache);expect(fetch.mock.calls[0][0]).toContain('expectedOwner=owner-A');
 });
 it.each([Response.json({ok:true,values:{}}),Response.json({ok:true,ownerVerified:true,values:null}),Response.json({ok:false},{status:409}),Response.json({ok:false},{status:503})])('does not interpret an unknown read as an empty cache',async response=>{
   vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response));await expect(readTodayBehavior(new AbortController().signal,scope.ownerId)).rejects.toThrow();
 });
});
