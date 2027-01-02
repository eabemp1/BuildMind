// Private, test-only loopback process lifecycle. Never access merchant or production.
import {spawn} from 'node:child_process';
import {connect} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
const portListening=port=>new Promise(resolve=>{
 const socket=connect({host:'127.0.0.1',port});
 socket.once('connect',()=>{socket.destroy();resolve(true)});
 socket.once('error',()=>{socket.destroy();resolve(false)});
 socket.setTimeout(500,()=>{socket.destroy();resolve(true)});
});
const waitFor=async(fn,ms)=>{const until=Date.now()+ms;do{if(await fn())return true;await delay(100)}while(Date.now()<until);return false};
export function loopbackLifecycle({port,spawnProcess=spawn,probe=portListening,ready,signalGroup=(pid,signal)=>process.kill(-pid,signal),stopMs=5000,readyMs=60000}) {
 if(!Number.isInteger(port)||port<1024||port>65535||typeof ready!=='function')throw Error('runtime-config');
 let child=null;
 async function stop(){
  if(!child)return;
  const tracked=child;
  if(tracked.pid){
   const send=signal=>{try{signalGroup(tracked.pid,signal)}catch(e){if(e?.code!=='ESRCH')throw Error('runtime-stop-signal')}};
   send('SIGTERM');
   if(!await waitFor(async()=>tracked.closed&&!(await probe(port)),stopMs)){
    send('SIGKILL');
    if(!await waitFor(async()=>tracked.closed&&!(await probe(port)),stopMs))throw Error('runtime-stop-timeout');
   }
  }else if(!await waitFor(()=>tracked.closed,stopMs))throw Error('runtime-stop-timeout');
  child=null;
 }
 async function start(command,args,env){
  await stop();
  if(await probe(port))throw Error('runtime-port-occupied');
  const c=spawnProcess(command,args,{env,stdio:'ignore',detached:true});
  const tracked={pid:c.pid,closed:false,failed:false};child=tracked;
  c.once('error',()=>{tracked.failed=true;tracked.closed=true});
  c.once('close',()=>{tracked.closed=true});
  try{
   const good=await waitFor(async()=>{
    if(tracked.failed)throw Error('runtime-spawn-failed');
    if(tracked.closed)throw Error('runtime-exited');
    return await ready()===true;
   },readyMs);
   if(!good)throw Error('runtime-ready-timeout');
   if(tracked.closed)throw Error('runtime-exited');
  }catch(e){await stop();throw e;}
 }
 return {start,stop};
}
