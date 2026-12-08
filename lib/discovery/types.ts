export type EvidenceKind = "observed_behavior" | "self_report" | "vendor_claim" | "inference";
/** What a claim is about. The freshness rules differ by this (see freshness.ts). */
export type ClaimType = "current_demand" | "price_or_cost" | "alternative_exists" | "background" | "regulation";
export type Section = "who" | "do_now" | "alternatives" | "against";

export interface Claim {
  id: string;
  section: Section;
  /** One plain sentence. It must be supported by `quote` when it came from a source. */
  text: string;
  type: ClaimType;
  kind: EvidenceKind;
  sourceUrl: string;
  /** When the source was published. Unknown stays null: it is never filled in from the day we looked. */
  publishedAt: string | null;
  /** When the thing described was observed or measured, if the source says. Often unknown. */
  observedAt: string | null;
  geography: string;
  segment: string;
  /** The words in the source that support the claim. */
  quote?: string;
  /** Who the passage attributes its findings to (a survey or organisation), lowercased. Two pages citing the same one are one source. */
  origin?: string[];
  /** Figures stated in the quote's own sentence. The same figures with the same wording on two pages point to one survey. */
  figures?: string[];
}

export interface Assumption { key: "buyer" | "user" | "payer" | "geography" | "businessType" | "workflow"; value: string; source: "founder" | "inferred"; editable: true }

export interface MarketRoute {
  id: string;
  label: string;
  geography: { kind: "local" | "international" | "unspecified"; place: string | null };
  segment: string;
  user: string;
  payer: string;
  businessType: "software" | "service" | "physical_product" | "unspecified";
  workflow: string | null;
  assumptions: Assumption[];
  /** Asked only when the missing answer would change what is researched. */
  question: { key: "geography" | "buyer"; text: string } | null;
}

export interface MarketInput {
  idea?: string;
  buyer?: string;
  geography?: string;
  businessType?: string;
  workflow?: string;
}
