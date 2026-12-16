import { countryOf } from "@/lib/radar/place";

export type EligibilityGate = "incompatible" | "check" | "no_known_restriction";

// Deliberately narrow grammar. A country in arbitrary prose is not an allowlist.
// Even a country match cannot prove citizenship, incorporation or immigration status.
const residenceOnly = /^(?:open\s+(?:only\s+)?to\s+)?([\p{L}.]+(?:\s+[\p{L}.]+){0,3})\s+residents(?:\s+only)?[.!]?$/iu;
const explicitRemote = /^(?:open to\s+)?(?:founders|startups|applicants|teams|participants)\s+(?:worldwide|globally|from (?:all|any) countr(?:y|ies))[.!]?$/i;

export function opportunityEligibility(eligibility: string | null | undefined, where?: string): EligibilityGate {
  const text = eligibility?.trim() ?? "";
  if (!text) return "check";
  if (explicitRemote.test(text)) return "no_known_restriction";
  const match = residenceOnly.exec(text);
  if (match && (/^open only\b/i.test(text) || /\bonly[.!]?$/i.test(text))) {
    const home = countryOf(where ?? "");
    const allowed = /^us$/i.test(match[1]) ? "USA" : countryOf(match[1]);
    if (home && allowed && allowed !== home) return "incompatible";
    return "check";
  }
  return "check";
}

/** Match a complete current-intake statement, not quoted historical rounds or negations. */
export function applicationsExplicitlyClosed(source: string | null | undefined): boolean {
  return (source ?? "").split(/\n|(?<=[.!?])\s+/).some(line =>
    /^(?:(?:applications|registration)\s+(?:are|is|have|has)\s+(?:now\s+)?closed|this (?:round|cohort|call)\s+is\s+closed)[.!]?$/i.test(line.trim()),
  );
}
