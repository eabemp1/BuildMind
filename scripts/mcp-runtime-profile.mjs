// Linux local resource proxy: app process group only, never host-wide cgroups.
// This is NOT an actual Hostless container limit or production load benchmark.
import { readFileSync } from "node:fs";

function status(pid) {
  try {
    const text=readFileSync("/proc/"+pid+"/status","utf8");
    const number=key=>Number(new RegExp("^"+key+":\\s+(\\d+)","m").exec(text)?.[1]??0);
    return {rss:number("VmRSS"),hwm:number("VmHWM")};
  } catch { return null; }
}
function children(pid) {
  try { return readFileSync(`/proc/${pid}/task/${pid}/children`,"utf8").trim().split(/\s+/).map(Number).filter(Boolean); }
  catch { return []; }
}
function groupRSS(pid) {
  const seen=new Set(), list=[pid];
  let rss=0;
  while(list.length) {
    const id=list.pop();if(seen.has(id))continue;seen.add(id);
    rss+=status(id)?.rss??0;list.push(...children(id));
  }
  return rss;
}
const mib=kb=>Math.round(kb/1024*10)/10;
export function profileSpawn(mode,env,args) {
  if(!mode) return {command:process.execPath,args,env,detached:false};
  if(mode==="baseline") return {command:process.execPath,args,env,detached:true};
  if(mode!=="low") throw Error("Unknown runtime profile");
  const allowed=/^Cpus_allowed_list:\s*(\d+)/m.exec(readFileSync("/proc/self/status","utf8"))?.[1];
  if(!allowed) throw Error("Linux CPU affinity unavailable");
  return {
    command:"taskset",args:["-c",allowed,process.execPath,...args],
    env:{...env,NODE_OPTIONS:"--max-old-space-size=320"},detached:true,cpu:allowed,
  };
}
export function observeRuntime(child,mode,label,cpu) {
  if(!mode) return null;
  let samples=0,peak=0,hwm=0,timer,running=true,stopped=false,last=performance.now(),runMs=0,stopMs=0,throttleError=false;
  const sample=()=>{const rss=groupRSS(child.pid);if(rss>0){samples++;peak=Math.max(peak,rss);hwm=Math.max(hwm,status(child.pid)?.hwm??0);}};
  const tally=()=>{const now=performance.now();if(stopped)stopMs+=now-last;else runMs+=now-last;last=now;};
  function signal(sig) {try{process.kill(-child.pid,sig);return true;}catch{if(child.exitCode===null)throttleError=true;return false;}}
  function phase() {
    if(!running||child.exitCode!==null) return;
    tally();
    const target=!stopped;
    if(signal(target?"SIGSTOP":"SIGCONT")) stopped=target;
    timer=setTimeout(phase,stopped?70:30);
  }
  const sampler=setInterval(sample,100);
  if(mode==="low") timer=setTimeout(phase,30);
  sample();
  return {
    finish(){
      running=false; clearInterval(sampler); clearTimeout(timer); sample(); tally();
      if(stopped)signal("SIGCONT");
      return {label,mode,cpuAffinity:cpu??"unrestricted",oldSpaceMiB:mode==="low"?320:null,
        rssSampleCount:samples,sampledPeakProcessTreeRSSMiB:mib(peak),rootHighWaterRSSMiB:mib(hwm),
        approximateRunFraction:mode==="low"?Math.round(1000*runMs/Math.max(1,runMs+stopMs))/1000:null,
        throttleProxyError:throttleError,sharedPlanMemoryNominalMiB:512,
        memoryObservation:peak/1024>512?"sample exceeded nominal shared pool":"sample below nominal shared pool; not a container fit guarantee"};
    }
  };
}
export function latencySummary(samples) {
  const categories={};
  for(const [name,ms] of samples) (categories[name]??=[]).push(ms);
  const round=x=>Math.round(x*10)/10;
  return Object.fromEntries(Object.entries(categories).map(([name,values])=>{
    values.sort((a,b)=>a-b);
    const quantile=p=>round(values[Math.max(0,Math.ceil(values.length*p)-1)]);
    return [name,{count:values.length,p50ms:quantile(.5),p95ms:quantile(.95),maxMs:round(values.at(-1))}];
  }));
}
