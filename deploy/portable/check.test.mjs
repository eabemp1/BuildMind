import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const run=promisify(execFile);
test('preview checker rejects degraded HTTP 200 and redirected assets',async(t)=>{
  let ok=false, redirect=false;
  const server=createServer((req,res)=>{
    if(req.url==='/api/health'){
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({status:ok?'ok':'degraded',configured:true,healthy:ok}));
    }
    if(redirect && req.url!=='/')res.writeHead(302,{Location:'/'});
    else res.setHeader('Content-Type',req.url==='/'?'text/html':'application/javascript');
    res.end('test');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const check=()=>run(process.execPath,[fileURLToPath(new URL('./check.mjs',import.meta.url)),'http://127.0.0.1:'+server.address().port]);
  await assert.rejects(check(),e=>e.code===1 && e.stdout.includes('degraded'));
  ok=true;
  assert.match((await check()).stdout,/health 200 ok/);
  redirect=true;
  await assert.rejects(check(),e=>e.code===1 && e.stdout.includes('302 review'));
});
