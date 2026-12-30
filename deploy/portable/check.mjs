// Verify an isolated preview with no cookies, credentials or mutations.
const target=process.argv[2];
if(!target) throw Error('Pass a preview origin');
const url=new URL(target);
if(url.username || url.password || url.pathname!=='/' || url.search || url.hash ||
   (url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname))))
  throw Error('Use an HTTPS origin or local HTTP');
for(const path of ['/','/api/health','/ocr/worker.min.js']){
  try{
    const res=await fetch(new URL(path,url),{redirect:'manual',signal:AbortSignal.timeout(20000)});
    if(path==='/api/health'){
      const body=await res.json();
      const state=['ok','degraded','misconfigured'].includes(body.status)?body.status:'unknown';
      console.log(path,res.status,state);
      if(!res.ok||state!=='ok'||body.configured!==true||body.healthy!==true)process.exitCode=1;
    }else{
      const type=res.headers.get('content-type')||'';
      const correct=path==='/'?type.includes('text/html'):/javascript/.test(type);
      const good=res.status===200 && correct;
      console.log(path,res.status,good?'ok':'review');
      if(!good)process.exitCode=1;
      await res.body?.cancel();
    }
  } catch {console.log(path,'check failed');process.exitCode=1;}
}
