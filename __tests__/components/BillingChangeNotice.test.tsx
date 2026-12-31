import React from "react";
import {readFileSync} from "node:fs";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect} from "vitest";
import BillingChangeNotice from "@/components/settings/BillingChangeNotice";
import {parseBillingChangeResponse} from "@/lib/billing/changeResponse";
describe("actual Settings billing notice and response state",()=>{
 it("records status without promising future charge outcome on reload",()=>{const settings=readFileSync("app/(dashboard)/settings/page.tsx","utf8");expect(settings).toContain("Recorded as renewing monthly");expect(settings).toContain("BuildMind records renewal as stopped");expect(settings).not.toMatch(/won.t be charged again/i);expect(settings).toContain("!projectionPending && scheduled");expect(settings).toContain("!projectionPending && !scheduled");});
 it("displays verified provider pending status without claiming persisted cancellation",()=>{
  const result=parseBillingChangeResponse(202,{ok:true,providerConfirmed:true,projectionPending:true,message:"Provider scheduling confirmed. BuildMind is awaiting authoritative confirmation."});
  expect(result).toMatchObject({ok:true,pending:true});
  const html=renderToStaticMarkup(<BillingChangeNotice message={result.message} pending={result.pending}/>);
  expect(html).toContain("Awaiting billing confirmation");expect(html).toContain("Provider scheduling confirmed");
  expect(html).not.toMatch(/won.t be charged again|Cancelled\./);
 });
 it("preserves confirmed provider billing success without pending state",()=>{
  const result=parseBillingChangeResponse(200,{ok:true,message:"Provider confirmed renewal stopped. Your paid period is unchanged."});
  expect(result).toMatchObject({ok:true,pending:false});expect(renderToStaticMarkup(<BillingChangeNotice message={result.message} pending={result.pending}/>)).not.toContain("Awaiting billing confirmation");
 });
 it.each([{ok:true},{ok:true,projectionPending:true},{ok:true,providerConfirmed:true}])("does not treat incomplete pending as success",body=>expect(parseBillingChangeResponse(202,body).ok).toBe(false));
 it("keeps held responses denied and pending claims out of ordinary success",()=>{expect(parseBillingChangeResponse(503,{ok:false,error:"Paused"})).toMatchObject({ok:false,message:"Paused"});expect(parseBillingChangeResponse(200,{ok:true,projectionPending:true}).ok).toBe(false);});
});
