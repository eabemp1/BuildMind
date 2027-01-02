import {constants,createHash,createPublicKey,publicEncrypt} from "node:crypto";
const hosted=/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]{5,200}$/;
export function qualifyHandoffPublicKey(pem,expected){
 if(!Buffer.isBuffer(pem)||pem.length<100||pem.length>8192||typeof expected!=="string"||!(/^[a-f0-9]{64}$/.test(expected))||createHash("sha256").update(pem).digest("hex")!==expected)throw Error("handoff-key");
 if(!pem.toString("utf8").startsWith("-----BEGIN PUBLIC KEY-----\n")||pem.toString("utf8").includes("PRIVATE KEY"))throw Error("handoff-key");
 try{const key=createPublicKey(pem);if(key.asymmetricKeyType!=="rsa"||!((key.asymmetricKeyDetails?.modulusLength??0)>=3072))throw Error("handoff-key");return key}catch{throw Error("handoff-key")}
}
export function sealCheckoutUrl(publicKey,url){
 if(typeof url!=="string"||!hosted.test(url))throw Error("handoff-url");
 try{return publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256"},Buffer.from(url))}catch{throw Error("handoff-key")}
}
