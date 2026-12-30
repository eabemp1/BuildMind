import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {approvedShaMatches} from './approved-sha.mjs';
const sha='f06492e51998662f5e98342c68136dc5740174c3';
test('exact source gate accepts only surrounding ASCII whitespace',()=>{
  for(const v of [sha,sha+' ','\t'+sha+'\r\n','  '+sha+'  ']) assert.equal(approvedShaMatches(v,sha),true);
  for(const v of [undefined,'',sha+'x',sha.toUpperCase(),sha+'\u00a0','\u200b'+sha,sha.slice(0,20)+' '+sha.slice(20),'b'.repeat(40),sha+'\0']) assert.equal(approvedShaMatches(v,sha),false);
  for(const v of [sha+' ',sha+'\n',sha.toUpperCase(),'b'.repeat(40)]) assert.equal(approvedShaMatches(sha,v),false);
});
test('the actual pre-install workflow CLI succeeds on copied trailing ASCII space and fails closed on mismatch',()=>{
  const f=fileURLToPath(new URL('./approved-sha.mjs',import.meta.url));
  for(const [v,want] of [[sha+' ',0],[sha,0],[sha+'\u00a0',1],['b'.repeat(40),1],[sha.slice(0,20)+' '+sha.slice(20),1]]) {
    const p=spawnSync(process.execPath,[f],{env:{BM_APPROVED_TEST_SHA:v,GITHUB_SHA:sha},encoding:'utf8'});
    assert.equal(p.status,want);assert.equal((p.stdout+p.stderr).includes(sha),false);
  }
});
