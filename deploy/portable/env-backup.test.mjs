import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { CURRENT, collect, seal, unseal, dotenv } from './env-backup.mjs';
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072,
  publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
test('42 distinct current names, never exports unrelated env',()=>{
  assert.equal(CURRENT.length,42); assert.equal(new Set(CURRENT).size,42);
  const env=Object.fromEntries(CURRENT.map(n=>[n,'fixture_'+n]));
  env.PATH='DO_NOT_COPY'; env.POLAR_SERVER='sandbox';
  const {variables,missing}=collect(env,[],true);
  assert.equal(missing.length,0); assert.equal(Object.keys(variables).length,43);
  assert.equal(variables.PATH,undefined);
  const encoded=seal(variables,publicKey);
  assert.ok(!encoded.includes('fixture_'));
  assert.deepEqual(unseal(encoded,privateKey),variables);
});
test('exact JSON preserves special characters and dotenv refuses unsafe encoding',()=>{
  const v={INTEGRATIONS_KEY:'dummy $value\n#special"\\'};
  assert.deepEqual(unseal(seal(v,publicKey),privateKey),v);
  assert.throws(()=>dotenv(v),/INTEGRATIONS_KEY/);
  assert.equal(dotenv({OPENAI_FIRST:'off',URL:'https://example.test/a?x=1&y=2'}),'OPENAI_FIRST=off\nURL=https://example.test/a?x=1&y=2\n');
});
test('tamper detection and wrong key',()=>{
  const token=seal({OPENAI_FIRST:'off'},publicKey);
  const p=token.split('.'); p[3]=(p[3][0]==='A'?'B':'A')+p[3].slice(1);
  assert.throws(()=>unseal(p.join('.'),privateKey));
  const other=generateKeyPairSync('rsa',{modulusLength:3072});
  assert.throws(()=>unseal(token,other.privateKey));
});
test('missing current and invalid extras fail closed',()=>{
  assert.throws(()=>collect({OPENAI_FIRST:'off'},[],true),/Missing current/);
  assert.throws(()=>collect({OPENAI_FIRST:'off'},['../PATH']),/Invalid extra/);
});
