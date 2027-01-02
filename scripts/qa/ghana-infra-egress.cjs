// No real provider transport in synthetic paused runtime, including redirects.
const real=global.fetch;
const local=new Set([process.env.NEXT_PUBLIC_SUPABASE_URL,"http://127.0.0.1:"+process.env.PORT]);
global.fetch=(input,init)=>{const u=new URL(typeof input==="string"||input instanceof URL?input:input.url);
 if(!local.has(u.origin)||u.hostname!=="127.0.0.1"||u.protocol!=="http:"||u.username||u.password)throw Error("infra-no-network");
 return real(input,{...init,redirect:"error"});
};
