import test from "node:test";
import assert from "node:assert/strict";
import {constants,createHash,generateKeyPairSync,privateDecrypt} from "node:crypto";
import {qualifyHandoffPublicKey,sealCheckoutUrl} from "./ghana-actual-handoff.mjs";
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:3072});
const pem=Buffer.from(publicKey.export({format:"pem",type:"spki"})),hash=createHash("sha256").update(pem).digest("hex");
test("one-use synthetic RSA-3072 handoff can encrypt maximal exact provider URL; rejects all other destinations",()=>{
 const key=qualifyHandoffPublicKey(pem,hash),url="https://checkout.paystack.com/"+"a".repeat(200);
 const cipher=sealCheckoutUrl(key,url);assert.ok(!cipher.includes(Buffer.from(url)));
 assert.equal(privateDecrypt({key:privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256"},cipher).toString(),url);
 assert.throws(()=>sealCheckoutUrl(key,"https://checkout.paystack.com.evil.invalid/fixture"));
});
test("old/missing hash, private PEM and undersized public key fail before checkout",()=>{
 assert.throws(()=>qualifyHandoffPublicKey(pem,"0".repeat(64)));assert.throws(()=>qualifyHandoffPublicKey(pem,""));
 const privatePem=Buffer.from(privateKey.export({format:"pem",type:"pkcs8"}));assert.throws(()=>qualifyHandoffPublicKey(privatePem,createHash("sha256").update(privatePem).digest("hex")));
 const short=Buffer.from(generateKeyPairSync("rsa",{modulusLength:2048}).publicKey.export({format:"pem",type:"spki"}));
 assert.throws(()=>qualifyHandoffPublicKey(short,createHash("sha256").update(short).digest("hex")));
});
