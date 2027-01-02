import test from "node:test";
import assert from "node:assert/strict";
import {ingressPreflight,assertInfraJob,BRANCH,fixtureEnv} from "./ghana-infra-preflight.mjs";
test("synthetic job scope rejects credential/actual merchant environments",()=>{
 const e={BM_QA_INFRA_ONLY:"1",GITHUB_REPOSITORY:"eabemp1/BuildMind",GITHUB_REF_NAME:BRANCH,GITHUB_EVENT_NAME:"push",GITHUB_RUN_ATTEMPT:"1"};
 assert.doesNotThrow(()=>assertInfraJob(e));assert.throws(()=>assertInfraJob({...e,PAYSTACK_TEST_KEY:"not-real"}));
 assert.throws(()=>assertInfraJob({...e,BM_PAYSTACK_TEST_APPROVED:"1"}));assert.throws(()=>assertInfraJob({...e,GITHUB_REF_NAME:"test/ghana-paystack-actual-20270101"}));
 assert.equal(fixtureEnv().PAYSTACK_SECRET_KEY,undefined);
});
test("real loopback restricted proxy+single synthetic HMAC ping and all deny probes; cleanup",async()=>{
 let closed=false;
 const r=await ingressPreflight({makeTunnel:async()=>({origin:"https://qa-fixture.trycloudflare.com",close:async()=>{closed=true}})});
 assert.equal(r.success,true,JSON.stringify(r));assert.ok(closed);assert.deepEqual(r.cleanup,{tunnelClosed:true,proxyClosed:true,upstreamClosed:true});
 assert.deepEqual(r.milestones,["local-listener","proxy-start","tunnel-start","origin-bind","https-liveness","deny-probes","signed-ping"]);
});
test("startup failure exact bounded phase and all listeners closed",async()=>{
 const r=await ingressPreflight({makeTunnel:async()=>{throw Error("cloudflared-checksum-mismatch")}});
 assert.equal(r.success,false);assert.equal(r.phase,"tunnel-start");assert.equal(r.reason,"cloudflared-checksum-mismatch");assert.ok(Object.values(r.cleanup).every(Boolean));
});
test("origin binding failure never opens a route; cleanup",async()=>{
 const r=await ingressPreflight({makeTunnel:async()=>({origin:"https://qa.trycloudflare.com.untrusted.invalid",close:async()=>{}})});
 assert.equal(r.success,false);assert.equal(r.phase,"origin-bind");assert.ok(Object.values(r.cleanup).every(Boolean));
});
