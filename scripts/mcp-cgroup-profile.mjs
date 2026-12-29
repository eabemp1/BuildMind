// Qualification branch only. Test the actual portable Node supervisor/container,
// under real Docker cgroup limits; database/TLS fixture stays on host loopback.
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import { writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
const image="buildmind-mcp-qualification:fixture";
function docker(args,timeout=20000) {
  const r=spawnSync("docker",args,{encoding:"utf8",timeout,maxBuffer:1024*1024});
  if(r.status!==0) throw Error("Docker fixture command failed: "+args[0]);
  return r.stdout.trim();
}
export function inspectFixtureImage(){
  const program="const fs=require('node:fs'); const root='.next/server/'; const entry=root+'pages/api/mcp-issuer/[...path].js'; const paths=[entry,...fs.readdirSync(root+'chunks').filter(n=>n.endsWith('.js')).map(n=>root+'chunks/'+n)]; if(!paths.some(p=>{const s=fs.readFileSync(p,'utf8');return s.includes('https://localhost:38443')&&s.includes('fixture-public')}))process.exit(1)";
  docker(["run","--rm","--network","none","--entrypoint","node",image,"-e",program],60000);
}
export async function startContainer(env,dir,certPath,label){
  const name="bm-mcp-fixture-"+label.replace(/[^a-z0-9_-]/g,"");
  const secretFile=join(dir,label+".env");
  const runtime={...env,PORT:"38444",NEXT_PUBLIC_APP_URL:"https://localhost:38445",APP_URL:"https://localhost:38445",
    CRON_SECRET:"fixture-only-cron-secret-never-used-0001",BM_JOBS:"off",BM_QUALIFICATION_LOOPBACK_ONLY:"1",
    OPENAI_FIRST:"off",NODE_EXTRA_CA_CERTS:"/tmp/bm-fixture-cert.pem"};
  delete runtime.PATH;delete runtime.HOME;
  for(const v of Object.values(runtime))assert.ok(typeof v==="string"&&!/[\r\n]/.test(v));
  await writeFile(secretFile,Object.entries(runtime).map(([k,v])=>k+"="+v).join("\n")+"\n",{mode:0o600});
  let created=false;
  try{
    docker(["create","--name",name,"--network","host","--cpus=0.3","--memory=512m","--memory-swap=512m","--restart=no",
      "--cap-drop=ALL","--security-opt=no-new-privileges","--env-file",secretFile,"--mount","type=bind,src="+certPath+",dst=/tmp/bm-fixture-cert.pem,readonly",image]);
    created=true;
    const limits=JSON.parse(docker(["inspect","--format",'{"nanoCPUs":{{.HostConfig.NanoCpus}},"memoryBytes":{{.HostConfig.Memory}},"memorySwapBytes":{{.HostConfig.MemorySwap}}}',name]));
    assert.deepEqual(limits,{nanoCPUs:300000000,memoryBytes:536870912,memorySwapBytes:536870912});
    const child=spawn("docker",["start","-a",name],{stdio:["ignore","pipe","pipe"]});
    let startup=null;
    function metrics(){
      try{
        const raw=docker(["exec",name,"sh","-c",'for f in cpu.max cpu.stat memory.max memory.swap.max memory.current memory.peak memory.events; do printf "%s=" "$f"; tr "\\n" ";" < "/sys/fs/cgroup/$f"; printf "\\n"; done']);
        const data=Object.fromEntries(raw.split("\n").map(line=>{const i=line.indexOf("=");return [line.slice(0,i),line.slice(i+1)]}));
        const [quota,period]=data["cpu.max"].split(";")[0].split(" ").map(Number);
        assert.equal(quota/period,.3);assert.equal(Number(data["memory.max"].split(";")[0]),536870912);
        assert.equal(Number(data["memory.swap.max"].split(";")[0]),0);
        return data;
      }catch(e){return {metricError:e.name==="AssertionError"?"cgroup limit mismatch":"cgroup unavailable (possibly exited)"};}
    }
    function sampleStartup(){startup=metrics();assert.ok(!startup.metricError,startup.metricError);return startup;}
    async function finish(){
      const beforeStop=metrics();
      const state=()=>JSON.parse(docker(["inspect","--format",'{"running":{{.State.Running}},"oomKilled":{{.State.OOMKilled}},"exitCode":{{.State.ExitCode}},"restartCount":{{.RestartCount}}}',name]));
      let pre=state();
      if(pre.running)docker(["stop","--time","10",name],30000);
      const final=state();
      docker(["rm","-f",name]);
      if(child.exitCode===null)await new Promise(resolve=>child.once("exit",resolve));
      const record={label,limits,startup,beforeStop,preStop:pre,final,mode:"true_docker_cgroup"};
      console.log("CGROUP_PROFILE "+JSON.stringify(record));
      return record;
    }
    return {child,sampleStartup,finish};
  }catch(error){if(created)try{docker(["rm","-f",name])}catch{};throw error}
  finally{await rm(secretFile,{force:true})}
}
