// Test-only child-process preload; never use in production application setup.
// Refuse provider/network calls even if the fixed noncredential Groq sentinel
// causes a code path to attempt generation. Real stage traffic is scoped to
// the explicitly authorized Supabase host; local mode permits loopback only.
const net = require("node:net");
const mode = process.env.BM_MCP_FIXTURE_EGRESS;
if (mode !== "staging" && mode !== "loopback") throw Error("invalid fixture egress mode");
const staging = "aivqbmgecuwrhwqstnbz.supabase.co";
const local = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const blocked = () => {
  process.stderr.write("BM_FIXTURE_EGRESS_BLOCKED\n");
  throw Error("fixture outbound request denied");
};
const allowed = (host, port) =>
  (local.has(host) && [38443, 38444, 38445].includes(Number(port))) ||
  (mode === "staging" && host === staging && Number(port) === 443);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const normalized = Array.isArray(args[0]) ? args[0] : args;
  const first = normalized[0];
  const options = typeof first === "number" ? {port:first,host:typeof normalized[1]==="string"?normalized[1]:"localhost"} : first;
  if (!options || typeof options !== "object" || options.path || !allowed(options.host ?? "localhost",options.port)) blocked();
  return connect.apply(this,args);
};
const fetch = globalThis.fetch;
globalThis.fetch = function (input,init) {
  const u = new URL(input instanceof Request ? input.url : input);
  const port = u.port || (u.protocol==="https:" ? 443 : 80);
  if (!["http:","https:"].includes(u.protocol) || !allowed(u.hostname,port) ||
      (u.hostname===staging && (u.protocol!=="https:" || !/^\/(auth|rest)\/v1\//.test(u.pathname)))) blocked();
  const redirect=init?.redirect ?? (input instanceof Request ? input.redirect : undefined);
  return fetch.call(this,input,{...init,redirect:redirect==="manual"?"manual":"error"});
};
