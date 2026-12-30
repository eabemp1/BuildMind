// Derived from existing qualified MCP fixture preload d052d246. This local
// test runner intentionally exercises the missing-provider fallback of Reflect.
// Provider requests are refused before DNS/socket creation; known fake Groq
// attempts have separate static marker, all other forbidden egress fails run.
const net=require('node:net');
const mode=process.env.BM_FOUNDER_FIXTURE_EGRESS;
if(!['staging','loopback'].includes(mode))throw Error('invalid fixture egress mode');
const staging='aivqbmgecuwrhwqstnbz.supabase.co';
const local=new Set(['localhost','127.0.0.1','::1','[::1]']);
const allowed=(host,port)=>(local.has(host)&&[38443,38444,38445].includes(Number(port)))||(mode==='staging'&&host===staging&&Number(port)===443);
const blocked=(expected=false)=>{process.stderr.write(expected?'BM_EXPECTED_FAKE_GROQ_DENIED\n':'BM_FIXTURE_EGRESS_BLOCKED\n');throw Error('fixture outbound request denied');};
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){const normalized=Array.isArray(args[0])?args[0]:args;const first=normalized[0];const opts=typeof first==='number'?{port:first,host:typeof normalized[1]==='string'?normalized[1]:'localhost'}:first;if(!opts||typeof opts!=='object'||opts.path||!allowed(opts.host??'localhost',opts.port))blocked();return connect.apply(this,args);};
const fetch=globalThis.fetch;
globalThis.fetch=function(input,init){const u=new URL(input instanceof Request?input.url:input);const port=u.port||(u.protocol==='https:'?443:80);
 if(u.origin==='https://api.groq.com'&&u.pathname==='/openai/v1/chat/completions'&&process.env.GROQ_API_KEY==='fixture-never-used')blocked(true);
 if(!['http:','https:'].includes(u.protocol)||!allowed(u.hostname,port)||(u.hostname===staging&&(u.protocol!=='https:'||!/^\/(auth|rest)\/v1\//.test(u.pathname))))blocked();
 const redirect=init?.redirect??(input instanceof Request?input.redirect:undefined);return fetch.call(this,input,{...init,redirect:redirect==='manual'?'manual':'error'});
};
