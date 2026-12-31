import {afterEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "@/app/api/billing/polar/ingress-check/route";
const app="https://buildmind.live";
const url=app+"/api/billing/polar/ingress-check";
const on=()=>{vi.stubEnv("APP_URL",app);vi.stubEnv("BUILDMIND_POLAR_INGRESS_PROBE","1");vi.stubEnv("PORT","8000");};
afterEach(()=>vi.unstubAllEnvs());
describe("bounded default-off ingress diagnostic",()=>{
 it("is absent unless pinned to the canonical production app and explicitly enabled",async()=>{
  vi.stubEnv("APP_URL",app);vi.stubEnv("BUILDMIND_POLAR_INGRESS_PROBE","");expect((await GET(new Request(url))).status).toBe(404);
  vi.stubEnv("BUILDMIND_POLAR_INGRESS_PROBE","1");vi.stubEnv("APP_URL","https://staging.example.invalid");expect((await GET(new Request(url))).status).toBe(404);
 });
 it("identifies genuine canonical requests without changing admission",async()=>{
  on();const response=await POST(new Request(url,{method:"POST",headers:{host:"buildmind.live",origin:app}}));
  expect(response.headers.get("Cache-Control")).toBe("no-store");expect(await response.json()).toMatchObject({originAccepted:true,checkoutMode:true,shape:{urlProtocol:"https",urlHost:"canonical",host:"canonical",forwardedHost:"absent",origin:"canonical"}});
 });
 it("categorizes unknown forwarded values but never echoes attacker-provided content",async()=>{
  on();const raw="very-sensitive.test.invalid";const response=await POST(new Request("http://buildmind-preview.internal:8000/api/billing/polar/ingress-check",{method:"POST",headers:{host:raw,"x-forwarded-host":raw,"x-forwarded-proto":"https,http",origin:"https://"+raw,"authorization":"Bearer dummy-private-test"}}));
  const body=await response.text();expect(body).not.toContain(raw);expect(body).not.toContain("dummy-private-test");expect(JSON.parse(body)).toMatchObject({originAccepted:false,checkoutMode:true,shape:{urlProtocol:"http",urlHost:"hostless-private-with-port",host:"other",forwardedHost:"other",forwardedProto:"multiple",urlPort:"runtime",origin:"other"}});
 });
});
