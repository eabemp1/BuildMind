import {afterEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "@/app/api/billing/polar/ingress-check/route";
import {portablePolarLiveRequestAllowed} from "@/lib/billing/polarLive";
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

describe("observed Hostless secure internal listener",()=>{
 const path="/api/billing/polar/ingress-check";
 const headers={host:"buildmind.live","x-forwarded-host":"buildmind.live","x-forwarded-proto":"https",origin:app};
 const request=(url="https://localhost:8000"+path,h:Record<string,string>=headers)=>new Request(url,{headers:h});
 it("accepts the exact observed shape only in probe or explicitly qualified mode",async()=>{
  on();vi.stubEnv("BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","");
  expect(portablePolarLiveRequestAllowed(request(),true)).toBe(false);
  expect(await (await POST(request())).json()).toMatchObject({originAccepted:true,shape:{urlProtocol:"https",urlHost:"loopback-with-port",urlPort:"runtime",host:"canonical",forwardedHost:"canonical",forwardedProto:"https",origin:"canonical"}});
  vi.stubEnv("BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","1");
  expect(portablePolarLiveRequestAllowed(request(),true)).toBe(true);
  const {origin:_,...serverHeaders}=headers;
  expect(portablePolarLiveRequestAllowed(request(undefined,serverHeaders),false)).toBe(true);
  expect(portablePolarLiveRequestAllowed(request(undefined,serverHeaders),true)).toBe(false);
 });
 it.each([
  ["https://localhost:8001"+path,headers],
  ["https://localhost"+path,headers],
  ["https://buildmind-preview.internal:8000"+path,headers],
  ["https://buildmind-preview.hostless.app:8000"+path,headers],
  ["https://example.invalid:8000"+path,headers],
  ["https://localhost:8000"+path,{...headers,host:"buildmind-preview.hostless.app"}],
  ["https://localhost:8000"+path,{...headers,"x-forwarded-host":"example.invalid"}],
  ["https://localhost:8000"+path,{...headers,"x-forwarded-host":"buildmind.live,example.invalid"}],
  ["https://localhost:8000"+path,{...headers,"x-forwarded-proto":"http"}],
  ["https://localhost:8000"+path,{...headers,"x-forwarded-proto":"https,http"}],
  ["https://localhost:8000"+path,{...headers,origin:"https://example.invalid"}],
 ] as [string,Record<string,string>][])("rejects untrusted host, origin, port or proxy shape %#",(u,h)=>{
  on();vi.stubEnv("BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","1");
  expect(portablePolarLiveRequestAllowed(request(u,h),true)).toBe(false);
 });
 it("rejects missing forwarded host, wrong/missing runtime port, even when qualified",()=>{
  on();vi.stubEnv("BUILDMIND_POLAR_HOSTLESS_INGRESS_VERIFIED","1");
  const {"x-forwarded-host":_,...missing}=headers;
  expect(portablePolarLiveRequestAllowed(request(undefined,missing),true)).toBe(false);
  vi.stubEnv("PORT","");expect(portablePolarLiveRequestAllowed(request(),true)).toBe(false);
  vi.stubEnv("PORT","3000");expect(portablePolarLiveRequestAllowed(request(),true)).toBe(false);
 });
});
