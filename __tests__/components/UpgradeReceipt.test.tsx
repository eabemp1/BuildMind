// @vitest-environment jsdom
import React,{act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
const m=vi.hoisted(()=>({replace:vi.fn(),fetch:vi.fn(), plan:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({replace:m.replace})}));
vi.mock("@/lib/usePlan",()=>({usePlan:m.plan}));
vi.mock("@/components/Price",()=>({Price:()=>"$39",RegionalNote:()=>null}));
import UpgradePage from "@/app/upgrade/page";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
let root:Root,host:HTMLDivElement;
async function render(query=""){window.history.replaceState({},"","/upgrade"+query);await act(async()=>root.render(<UpgradePage/>));}
function button(label:RegExp){const b=[...host.querySelectorAll("button")].find(b=>label.test(b.textContent??""));expect(b).toBeDefined();return b!;}
beforeEach(()=>{vi.clearAllMocks();m.plan.mockReturnValue({plan:"free",isLoading:false,trialActive:false,trialDaysRemaining:0});vi.stubGlobal("React",React);vi.stubGlobal("fetch",m.fetch);host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();window.history.replaceState({},"","/");vi.unstubAllGlobals();});
describe("upgrade page protects payment handoff",()=>{
  it("shows the exact committed GHS charge before redirecting",async()=>{
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({url:"https://checkout.paystack.com/fixture",currency:"GHS",amount_minor:44500,recurring:true}),{status:200}));
    await render();await act(async()=>host.querySelector("input[type=checkbox]")!.dispatchEvent(new MouseEvent("click",{bubbles:true})));
    await act(async()=>button(/Upgrade to Builder/).click());expect(host.textContent).toContain("GHS 445.00");
    expect(button(/Continue to Paystack/)).toBeDefined();expect(m.fetch).toHaveBeenCalledOnce();expect(window.location.pathname).toBe("/upgrade");
    expect(m.fetch.mock.calls[0][0]).toBe("/api/billing/checkout");
  });
  it("callback verifies only original reference and never offers new checkout while unconfirmed",async()=>{
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ok:false,error:"Do not pay again; contact support."}),{status:503}));
    await render("?reference=prior-ref&trxref=prior-ref");
    expect(m.fetch).toHaveBeenCalledOnce();expect(m.fetch.mock.calls[0][0]).toBe("/api/billing/paystack/verify");
    expect(JSON.parse(m.fetch.mock.calls[0][1].body)).toEqual({reference:"prior-ref"});
    expect(host.textContent).toContain("Do not pay again");expect(button(/Verify previous payment/)).toBeDefined();
    expect([...host.querySelectorAll("button")].some(b=>b.textContent?.includes("Upgrade to Builder"))).toBe(false);
  });
  it("mismatched callback references are held without provider or checkout",async()=>{
    await render("?reference=one&trxref=two");expect(m.fetch).not.toHaveBeenCalled();expect(button(/Payment held/).disabled).toBe(true);
  });
  it("successful live receipt redirects to overview without locally granting access",async()=>{
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ok:true,plan:"builder"}),{status:200}));
    await render("?reference=prior-ref");expect(m.replace).toHaveBeenCalledWith("/overview");
  });
  it("shadow test receipt does not open paid overview",async()=>{
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ok:true,plan:"free",test:true}),{status:200}));
    await render("?reference=test-ref");expect(m.replace).not.toHaveBeenCalled();expect(button(/Verify previous payment/)).toBeDefined();
  });
  it("shows fixed USD quote before redirecting to exact live Polar origin",async()=>{
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({url:"https://polar.sh/checkout/fixture",currency:"USD",amount_minor:3900}),{status:200}));
    await render();await act(async()=>button(/Upgrade to Builder/).click());expect(host.textContent).toContain("USD 39.00");expect(button(/Continue to Polar/)).toBeDefined();expect(window.location.pathname).toBe("/upgrade");
  });
  it("rejects a returned unqualified live or mismatching URL",async()=>{
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({url:"https://sandbox.polar.sh/checkout/fixture",currency:"USD",amount_minor:3900}),{status:200}));
    await render();await act(async()=>button(/Upgrade to Builder/).click());expect(button(/Payment held/).disabled).toBe(true);
  });
  it("Polar return checks authenticated canonical receipt without starting another checkout",async()=>{
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({authenticated:true,plan:"builder",basePlan:"free"}),{status:200}));
    await render("?checkout_id=00000000-0000-4000-8000-000000000099");expect(m.fetch.mock.calls[0][0]).toBe("/api/billing/status");expect(m.replace).not.toHaveBeenCalled();expect(button(/Check payment status/)).toBeDefined();expect(host.textContent).toContain("Do not pay again");
  });
});

describe("Mobile Money choice and truthful handoff",()=>{
  it("does not show Mobile Money if not released",async()=>{
    await render();await act(async()=>host.querySelector("input[type=checkbox]")!.dispatchEvent(new MouseEvent("click",{bubbles:true})));
    expect(host.textContent).not.toContain("Mobile Money · pay one month manually");
  });
  it("shows one-time terms and exact price before redirect, never a recurring authorisation",async()=>{
    m.plan.mockReturnValue({plan:"free",isLoading:false,trialActive:false,trialDaysRemaining:0,mobileMoneyAvailable:true});
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({url:"https://checkout.paystack.com/fixture",currency:"GHS",amount_minor:44500,recurring:false,payment_method:"mobile_money",period:"calendar_month_utc"}),{status:200}));
    await render();await act(async()=>host.querySelector("input[type=checkbox]")!.dispatchEvent(new MouseEvent("click",{bubbles:true})));
    const choices=host.querySelectorAll("input[type=radio]");expect(choices.length).toBe(2);
    await act(async()=>choices[1].dispatchEvent(new MouseEvent("click",{bubbles:true})));
    expect(host.textContent).toContain("no automatic debit");
    await act(async()=>button(/Upgrade to Builder/).click());expect(host.textContent).toContain("GHS 445.00");
    expect(host.textContent).toContain("no automatic renewal");expect(button(/Continue to Paystack/)).toBeDefined();
    expect(m.fetch).toHaveBeenCalledOnce();expect(JSON.parse(m.fetch.mock.calls[0][1].body)).toMatchObject({country:"GH",payment_method:"mobile_money"});
    expect(window.location.pathname).toBe("/upgrade");
  });
  it("expired MoMo access selects manual renewal and resume shows same reference warning",async()=>{
    m.plan.mockReturnValue({plan:"free",isLoading:false,trialActive:false,trialDaysRemaining:0,mobileMoneyAvailable:true,billingProvider:"paystack_momo",basePlan:"free"});
    m.fetch.mockResolvedValueOnce(new Response(JSON.stringify({url:"https://checkout.paystack.com/fixture",currency:"GHS",amount_minor:44500,recurring:false,payment_method:"mobile_money",period:"calendar_month_utc",existing:true}),{status:200}));
    await render();expect((host.querySelectorAll("input[type=radio]")[1] as HTMLInputElement).checked).toBe(true);
    await act(async()=>button(/Upgrade to Builder/).click());expect(button(/Resume same Paystack checkout/)).toBeDefined();
    expect(host.textContent).toContain("do not pay again if your wallet was already debited");
  });
});
