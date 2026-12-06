/**
 * Two worked examples from public sources, so a founder can see what an evidence card looks like.
 * They are examples, not live findings: wording was checked against the pages on 2026-12-04 and a person should
 * re-read the sources before relying on them. Neither establishes demand. Dates the sources do not give stay null.
 */
import type { Claim, MarketRoute } from "./types";

export interface DiscoveryExample {
  id: "accra-hawker-payments" | "shopify-3pl-duties";
  title: string;
  label: string;
  question: string;
  route: MarketRoute;
  claims: Claim[];
  caveats: string[];
  checkedOn: string;
}

const LABEL = "Example from public sources. Not a live finding and not evidence of demand.";
const IGC = "https://www.theigc.org/sites/default/files/2026-03/Adzah_and_Adzah_Final_ReportGHA-25349.pdf";
const UNCDF = "https://www.uncdf.org/article/9356/from-invisible-to-investable-digitizing-ghanas-msme-transactions";
const FORUM = "https://community.shopify.com/t/how-does-ddp-shipping-work-with-a-third-party-fulfillment-center-are-duties-and-taxes-included-at-checkout/717175";
const BLOG = "https://www.shopify.com/blog/duties-taxes";

const hawkers = "street hawkers";
const accra = "Greater Accra, Ghana";

export const EXAMPLES: DiscoveryExample[] = [
  {
    id: "accra-hawker-payments",
    title: "Accra street hawkers: payment verification and end-of-day records",
    label: LABEL,
    question: "Is there an unmet need for another payment app, or for something that helps hawkers verify payments and keep end-of-day records?",
    route: {
      id: "local:accra", label: "Local buyers: Accra", geography: { kind: "local", place: "Accra" }, segment: hawkers, user: hawkers, payer: hawkers,
      businessType: "software", workflow: "Verifying mobile money payments and keeping end-of-day records",
      assumptions: [
        { key: "buyer", value: hawkers, source: "inferred", editable: true },
        { key: "payer", value: `${hawkers} (assumed to be the same people who use it; not established)`, source: "inferred", editable: true },
        { key: "geography", value: "Buyers where it is delivered: Accra", source: "inferred", editable: true },
        { key: "workflow", value: "Verifying mobile money payments and keeping end-of-day records", source: "inferred", editable: true },
      ],
      question: null,
    },
    claims: [
      { id: "igc-momo", section: "who", type: "current_demand", kind: "self_report", sourceUrl: IGC, publishedAt: "2026-03-01", observedAt: null, geography: accra, segment: hawkers,
        text: "In a survey of 83 street hawkers in Greater Accra, 79.3% held a MoMo account (the report's abstract says 80.7%).", quote: "79.3% of respondents hold a MoMo account" },
      { id: "igc-verify", section: "do_now", type: "current_demand", kind: "self_report", sourceUrl: IGC, publishedAt: "2026-03-01", observedAt: null, geography: accra, segment: hawkers,
        text: "One hawker who trades in traffic accepts MoMo only sometimes, because checking a transfer can take longer than a red light. Another accepts it only from customers she knows after an incomplete or wrong-amount transfer (Section 6.3.3)." },
      { id: "igc-records", section: "do_now", type: "current_demand", kind: "self_report", sourceUrl: IGC, publishedAt: "2026-03-01", observedAt: null, geography: accra, segment: hawkers,
        text: "35.0% keep records. Handwritten books are most common (26.5%); digital records are rare (8.4%) (Section 5.4.2)." },
      { id: "igc-against", section: "against", type: "current_demand", kind: "self_report", sourceUrl: IGC, publishedAt: "2026-03-01", observedAt: null, geography: accra, segment: hawkers,
        text: "Interviews describe MoMo as a way to take payments, not a place to keep money, and trust fell after specific losses. 21.8% trust it completely and 20.5% not at all (Sections 5.3.3, 6.3)." },
      { id: "uncdf-solis", section: "alternatives", type: "alternative_exists", kind: "vendor_claim", sourceUrl: UNCDF, publishedAt: "2026-10-20", observedAt: null, geography: "Accra, Ghana", segment: "small traders and merchants (the article's example is a Kaneshie Market trader, not a street hawker)",
        text: "Solis Finance's Merchant Portal lets businesses accept mobile money, QR, point-of-sale and payment-link payments and track sales in one place." },
    ],
    caveats: [
      "The survey was purposive (83 hawkers), so it is not representative, and the report gives no fieldwork dates.",
      "The UNCDF article describes Solis as bringing transactions together; it does not describe it as verifying payments, so whether it solves what hawkers describe is not established.",
      "Neither source establishes an unmet market for another payment app. The pilot figures in the UNCDF article are programme-reported.",
    ],
    checkedOn: "2026-12-04",
  },
  {
    id: "shopify-3pl-duties",
    title: "Shopify merchants using third-party fulfillment: checkout versus fulfillment duty charges",
    label: LABEL,
    question: "Do merchants face recurring, unexplained differences between duties collected at checkout and duties billed later?",
    route: {
      id: "international:unspecified", label: "International buyers: lane not stated", geography: { kind: "international", place: null }, segment: "Shopify merchants using a third-party fulfillment center", user: "Shopify merchants", payer: "Shopify merchants",
      businessType: "software", workflow: "Reconciling duties collected at checkout with fulfillment or carrier charges",
      assumptions: [
        { key: "buyer", value: "Shopify merchants using a third-party fulfillment center", source: "inferred", editable: true },
        { key: "geography", value: "Cross-border, lane not stated: the forum post names no countries", source: "inferred", editable: true },
        { key: "workflow", value: "Reconciling duties collected at checkout with fulfillment or carrier charges", source: "inferred", editable: true },
      ],
      question: { key: "geography", text: "Which shipping lane? The forum post names no countries, so a lane is needed before this can be researched." },
    },
    claims: [
      { id: "forum-ask", section: "who", type: "current_demand", kind: "self_report", sourceUrl: FORUM, publishedAt: "2026-11-16", observedAt: "2026-11-16", geography: "cross-border, lane not stated", segment: "Shopify merchants using a third-party fulfillment center",
        text: "One merchant asked whether Shopify collects duties at checkout when a 3PL handles DDP, and how to pass post-checkout DDP charges on instead of absorbing them.", quote: "if DDP is applied only after checkout, the additional duties and taxes aren't being collected from the customer" },
      { id: "forum-practice", section: "do_now", type: "current_demand", kind: "self_report", sourceUrl: FORUM, publishedAt: "2026-11-20", observedAt: "2026-11-20", geography: "cross-border, lane not stated", segment: "Shopify merchants using a third-party fulfillment center",
        text: "Repliers suggested a low-value test order and comparing the checkout breakdown with the 3PL invoice. This is advice from forum users, not a measured practice." },
      { id: "shopify-collect", section: "alternatives", type: "alternative_exists", kind: "vendor_claim", sourceUrl: BLOG, publishedAt: "2025-05-22", observedAt: null, geography: "cross-border, lane not stated", segment: "Shopify merchants",
        text: "Shopify says eligible merchants can estimate and collect duties and import taxes at checkout; its native calculator is available to Advanced and Plus merchants." , quote: "lets eligible merchants estimate and collect duties and import taxes at checkout" },
      { id: "shopify-reconcile", section: "alternatives", type: "alternative_exists", kind: "vendor_claim", sourceUrl: BLOG, publishedAt: "2025-05-22", observedAt: null, geography: "cross-border, lane not stated", segment: "Shopify merchants",
        text: "Shopify advises merchants to reconcile duties collected against duties paid on their first carrier invoices.", quote: "reconcile duties collected versus duties paid on the first few invoices you receive from your carriers" },
      { id: "forum-against", section: "against", type: "current_demand", kind: "inference", sourceUrl: FORUM, publishedAt: "2026-11-30", observedAt: null, geography: "cross-border, lane not stated", segment: "Shopify merchants using a third-party fulfillment center",
        text: "Replies disagree about where the setting lives and do not establish this merchant's configuration, whether the 3PL reads checkout duty data, or any actual loss. The difference may be a setup issue Shopify already documents." },
    ],
    caveats: [
      "One forum thread (a question, not a verified loss) and one vendor page. The post names no countries, so the lane is unknown.",
      "Whether differences recur, and what they cost, is unknown. No price is stated by a dated source.",
      "The Shopify page is from May 2025, so it is context for what already exists, not evidence of current demand.",
    ],
    checkedOn: "2026-12-04",
  },
];
