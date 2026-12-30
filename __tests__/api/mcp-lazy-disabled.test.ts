import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loaded=vi.hoisted(()=>({mcp:0,link:0,issuer:0,linkPost:vi.fn(async()=>new Response("disconnected",{status:200}))}));
vi.mock("@/lib/server/mcp/http",()=>{loaded.mcp++;return {handleMcpPost:vi.fn(async()=>new Response("enabled",{status:200}))};});
vi.mock("@/lib/server/mcp/linkHttp",()=>{loaded.link++;return {handleLinkPost:loaded.linkPost,handleLinkCallback:vi.fn(async()=>new Response(null,{status:200}))};});
vi.mock("@/lib/server/mcp/issuer/nextRuntime",()=>{loaded.issuer++;return {getNextIssuerHandler:()=>undefined};});
import { POST as mcpPost, GET as mcpGet } from "@/app/api/mcp/route";
import { POST as connect } from "@/app/api/mcp/connect/route";
import { GET as callback } from "@/app/api/mcp/connect/callback/route";
import issuer from "@/pages/api/mcp-issuer/[...path]";

const req=new Request("https://fixture.invalid/api/mcp",{method:"POST",body:"{}",headers:{"Content-Type":"application/json"}});
describe("default-off lazy route gates",()=>{
  beforeEach(()=>{
    for(const name of ["BUILDMIND_MCP_ENABLED","BUILDMIND_MCP_GRANT_LIFECYCLE_VERIFIED","BUILDMIND_MCP_FIRST_PARTY_ISSUER_ENABLED","BUILDMIND_MCP_ACCOUNT_LINK_ENABLED","BUILDMIND_MCP_RESOURCE","SUPABASE_SERVICE_ROLE_KEY"])
      vi.stubEnv(name,"");
  });
  afterEach(()=>vi.unstubAllEnvs());
  it("keeps disabled protocol, identity and issuer modules unloaded, same response contracts",async()=>{
    const r=await mcpPost(req);
    expect(r.status).toBe(404);expect(await r.json()).toEqual({error:"Not found."});
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mcpGet(req).status).toBe(404);
    for(const r of [await connect(req),await callback(req)]) {
      expect(r.status).toBe(404);expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    }
    const res:any={setHeader:vi.fn(),status:vi.fn().mockReturnThis(),end:vi.fn()};
    await issuer({} as any,res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(loaded).toMatchObject({mcp:0,link:0,issuer:0});
  });
  it("still loads the disconnect path with an existing configured resource while the issuer is disabled",async()=>{
    vi.stubEnv("BUILDMIND_MCP_RESOURCE","https://fixture.invalid/api/mcp");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","fixture");
    expect((await connect(req)).status).toBe(200);
    expect(loaded.linkPost).toHaveBeenCalledWith(req,"https://fixture.invalid");
  });
});
