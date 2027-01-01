import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {loopbackLifecycle} from './ghana-runtime-lifecycle.mjs';
const reserve=async()=>{const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));return server;};
const launch=({port,mode,ignore=false})=>[process.execPath,['-e',`const http=require('node:http'); ${ignore?"process.on('SIGTERM',()=>{});":""} const s=http.createServer((q,r)=>r.end(${JSON.stringify(mode)}));s.listen(${port},'127.0.0.1');`],{PATH:process.env.PATH}];
test('real loopback process replacement waits for termination and serves only the admitted instance',async()=>{
 const reserved=await reserve(),port=reserved.address().port;await new Promise(r=>reserved.close(r));
 let mode='paused';
 const life=loopbackLifecycle({port,stopMs:450,readyMs:6000,ready:async()=>{try{return await (await fetch('http://127.0.0.1:'+port,{signal:AbortSignal.timeout(500)})).text()===mode}catch{return false}}});
 try{
  await life.start(...launch({port,mode,ignore:true}));
  assert.equal(await(await fetch('http://127.0.0.1:'+port)).text(),'paused');
  mode='admitted';
  await life.start(...launch({port,mode}));
  assert.equal(await(await fetch('http://127.0.0.1:'+port)).text(),'admitted');
 }finally{await life.stop()}
 await assert.rejects(fetch('http://127.0.0.1:'+port));
});
test('occupied port never spawns a process',async()=>{
 const reserved=await reserve(),port=reserved.address().port;let spawned=false;
 const life=loopbackLifecycle({port,ready:()=>true,spawnProcess:()=>{spawned=true;throw Error('wrong')}});
 try{await assert.rejects(life.start(process.execPath,[],{}),/runtime-port-occupied/);assert.equal(spawned,false)}finally{await new Promise(r=>reserved.close(r))}
});
test('fast child failure gets a bounded sanitized classification',async()=>{
 const reserved=await reserve(),port=reserved.address().port;await new Promise(r=>reserved.close(r));
 const life=loopbackLifecycle({port,ready:()=>false,readyMs:4000});
 await assert.rejects(life.start(process.execPath,['-e','process.exit(7)'],{}),/runtime-exited/);
 await life.stop();
});
