// Fixture runtime only. Never preload in real production. No external fetch.
"use strict";
const origins=new Set([process.env.APP_URL,process.env.NEXT_PUBLIC_SUPABASE_URL]);
for(const raw of origins){
 const u=new URL(raw);
 if(u.protocol!=="http:"||u.hostname!=="127.0.0.1"||!u.port||u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw Error("Fixture local origins required");
}
const fetchLocal=globalThis.fetch.bind(globalThis);
globalThis.fetch=function(input,init){
 const u=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url,process.env.APP_URL);
 if(!origins.has(u.origin))return Promise.reject(Error("External fetch denied by local fixture guard"));
 return fetchLocal(input,init);
};
