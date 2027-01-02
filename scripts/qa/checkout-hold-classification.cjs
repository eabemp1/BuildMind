// QA diagnostic only: never log raw provider payload, message, reference, URL, email, or key.
function classifyProviderInit(httpStatus,payload,expectedReference){
 const status=Number.isInteger(httpStatus)&&httpStatus>=100&&httpStatus<=599?httpStatus:null;
 const p=payload&&typeof payload==='object'?payload:{};
 const msg=typeof p.message==='string'?p.message.slice(0,512).toLowerCase():'';
 const category=/email|e-mail/.test(msg)?'email-validation':/metadata/.test(msg)?'metadata-validation':/channel|mobile money|mobile_money/.test(msg)?'channel-unavailable':/amount|minimum|currency/.test(msg)?'amount-or-currency':/callback|redirect/.test(msg)?'callback-validation':/reference|duplicate/.test(msg)?'reference-rejected':/authenticat|authoriz|api key|permission/.test(msg)?'authorization':msg?'other':'absent';
 const data=p.data&&typeof p.data==='object'?p.data:{};
 return Object.freeze({httpStatus:status,providerStatus:typeof p.status==='boolean'?p.status:null,category,referenceMatches:typeof expectedReference==='string'&&data.reference===expectedReference,hostedUrlShape:typeof data.authorization_url==='string'&&/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]{5,200}$/.test(data.authorization_url)});
}
function classifyAppHold(httpStatus,body,ownedRows){
 const d=body&&typeof body==='object'?body:{};
 const count=Array.isArray(ownedRows)?ownedRows.length:null;
 const bound=count===1&&typeof ownedRows[0].hosted_url==='string'&&ownedRows[0].hosted_url.length>0;
 const ownedRef=typeof d.reference==='string'&&/^bm-momo-[0-9a-f-]{36}$/.test(d.reference);
 return Object.freeze({httpStatus,hold:d.hold===true,ownedReferencePresent:ownedRef,ownedCommitmentCount:count,ownedCommitmentBound:bound,classification:httpStatus!==409?'not-conflict':ownedRef&&count===1&&!bound?'reserved-unbound':!ownedRef&&count===0?'pre-reservation-conflict':'hold-requires-review'});
}
module.exports={classifyProviderInit,classifyAppHold};
