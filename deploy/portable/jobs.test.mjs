import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compile,due,scheduler,manifest,settings} from './jobs.mjs';

const audit='/api/cron/audit-today';
const env={BM_JOBS:'run',BM_SINGLE_SCHEDULER:'confirmed',CRON_SECRET:'x'.repeat(40),BM_JOB_PATHS:audit};
const t = new Date('2026-12-29T03:00:11Z');
test('all 20 rows map to 19 existing GET handlers referencing CRON_SECRET',()=>{
  assert.equal(manifest.length,20);
  assert.equal(new Set(manifest.map(r=>r.path)).size,19);
  for(const {path} of manifest){
    const src=readFileSync(new URL('../../app'+path+'/route.ts',import.meta.url),'utf8');
    assert.match(src,/export async function GET/);
    assert.match(src,/CRON_SECRET/);
  }
});
test('minute sweep matches each UTC row independently for a full week',()=>{
  const slots=compile(manifest);
  let total=0;
  for(let i=0;i<7*1440;i++){
    const d=new Date(Date.UTC(2026,11,27,0,i));
    const expected=manifest.filter(({schedule})=>{
      const [m,h,,,day]=schedule.split(' ');
      return +m===d.getUTCMinutes() && +h===d.getUTCHours() &&
        (day==='*'||day.split(',').includes(String(d.getUTCDay())));
    }).map(r=>r.path);
    assert.deepEqual(due(slots,d),expected);
    total+=expected.length;
  }
  assert.equal(total,108);
});
test('unsupported schedules, overlaps and remote targets fail closed',()=>{
  for (const schedule of ['60 1 * * *','0 24 * * *','0 1 * * 7','* * * * *','0 2 1 * *']) {
    assert.throws(()=>compile([{path:audit,schedule}]));
  }
  assert.throws(()=>compile([...manifest,manifest[0]]));
  for(const path of ['//other','/api/../other','https://other','/api/%2f/private','/api/a?next=secret']){
    assert.throws(()=>compile([{path,schedule:'0 1 * * *'}]));
  }
});
test('active clock requires a secret, single owner and explicit safe subset',()=>{
  for(const invalid of [{BM_JOBS:'all'},{BM_JOB_PATHS:''},{BM_JOB_PATHS:'/api/billing/reconcile'},
    {BM_JOB_PATHS:'/api/cron/missing'},{CRON_SECRET:'short'},{BM_SINGLE_SCHEDULER:''}])
    assert.throws(()=>settings({...env,...invalid}));
});
test('default clock and observation are side effect free',async()=>{
  const logs=[]; let hits=0;
  for (const options of [{},{BM_JOBS:'observe'}])
    await scheduler(options,()=>hits++,m=>logs.push(m))(t);
  assert.equal(hits,0);
  assert.equal(logs.length,2);
});
test('only permitted local calls, no redirect, deduped within a minute',async()=>{
  const calls=[]; const log=[];
  const tick=scheduler({...env,PORT:'3010'},async(url,options)=>{
    calls.push([url,options]);
    return Response.json({ok:true});
  },line=>log.push(line));
  await Promise.all([tick(t),tick(t)]);
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],'http://127.0.0.1:3010'+audit);
  assert.equal(calls[0][1].headers.Authorization,'Bearer '+env.CRON_SECRET);
  assert.equal(calls[0][1].redirect,'error');
  assert.match(log.join(' '),/accepted 200/);
});
test('provider details never appear in failure logs and no blind retry occurs',async()=>{
  for (const outcome of [()=>Response.json({error:env.CRON_SECRET},{status:500}),
    ()=>Response.json({success:false}),()=>new Response('login'),()=>{throw Error(env.CRON_SECRET)}]){
    let hits=0; const log=[];
    const tick=scheduler(env,()=>{hits++;return outcome()},m=>log.push(m));
    await tick(t);await tick(t);
    assert.equal(hits,1);
    assert.doesNotMatch(log.join(' '),/accepted|xxxx/);
    assert.match(log.join(' '),/check-result|request failed/);
  }
});
