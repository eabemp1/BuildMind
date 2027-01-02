import { describe,it,expect } from "vitest";
import { EMPTY_PRICING_CONVERSATION as EMPTY,pricingConversationReport,pricingConversationSummary } from "@/lib/work/pricingConversation";
describe("pricing conversation",()=>{
 it("does not invent evidence or a price",()=>{
  expect(pricingConversationReport("Draft",EMPTY)).toBeNull();
  const report=pricingConversationReport("Draft",{...EMPTY,currentBehavior:"Used spreadsheets last week"})!;
  expect(report).toContain("Price and terms actually presented: Not recorded");
  expect(report).toContain("Reported reaction: Not recorded");
 });
 it("requires a real offer to classify response and disallows inconsistent no-discussion",()=>{
  expect(pricingConversationReport("Draft",{...EMPTY,reaction:"expressed_interest"})).toBeNull();
  expect(pricingConversationReport("Draft",{...EMPTY,pricePresented:"GHS 50/month",reaction:"not_discussed"})).toBeNull();
  expect(pricingConversationReport("Draft",{...EMPTY,reaction:"not_discussed"})).toContain("Price not discussed");
 });
 it("adapts next action without treating intent as revenue or suggesting fabricated price",()=>{
  const form={...EMPTY,pricePresented:"GHS 50/month",observation:"<literal> 你好"};
  expect(pricingConversationSummary({...form,reaction:"declined"}).next).toContain("Do not assume lowering the price");
  expect(pricingConversationSummary({...form,reaction:"unsure"}).next).toContain("revised explanation");
  expect(pricingConversationSummary({...form,reaction:"expressed_interest"}).next).toContain("not a sale");
  const report=pricingConversationReport("Draft",{...form,reaction:"agreed_followup"})!;
  expect(report).toContain("GHS 50/month");expect(report).toContain("<literal> 你好");expect(report).toContain("Do not count this as revenue.");expect(report).toContain("not independently verified");
 });
});
