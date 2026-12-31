// Credential-free production server proof. Uses no hosted DB; flags fail before
// Auth/admin storage. Only dummy URLs and an invalid startup sentinel.
import assert from 'node:assert/strict';import {actors} from './journey.mjs';import {appTransport} from './transport.mjs';import {startApp} from './server.mjs';
let app;
try{app=await startApp({dbUrl:'https://localhost:38443',publicKey:'fixture-public',serviceKey:'fixture-service',actors,enabled:false});
 const call=appTransport({origin:app.origin,ca:app.ca,cookies:{A:'fixture-no-auth',B:'fixture-no-auth'}});
 const r=await call({who:null,path:'/api/work/interview-starter',method:'POST',body:{projectId:actors.A.project,audience:'Café operators',learn:'Booking workflow'}});assert.equal(r.status,404);assert.equal(r.json.ok,false);
 const s=await call({who:null,path:`/api/work/survey-evidence?projectId=${actors.A.project}&workId=${actors.A.recommendation}`});assert.equal(s.status,404);assert.equal(s.json.code,'disabled');
 const pilot=await call({who:null,path:`/api/recovery-pilot?projectId=${actors.A.project}`});assert.ok([200,404].includes(pilot.status));if(pilot.status===200)assert.equal(pilot.json.enabled,false);
 assert.equal((await call({who:null,path:'/api/mcp'})).status,404);assert.equal((await call({who:null,path:'/api/mcp-issuer/jwks'})).status,404);assert.equal(app.verifyEgress(),0);console.log('PASS exact built Next local HTTPS default-off interview, private survey observation, recovery skip pilot and MCP; no provider network');
}catch{console.error('FAIL exact local default-off production route proof');process.exitCode=1;}finally{await app?.shutdown();}
