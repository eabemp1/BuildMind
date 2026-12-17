import { describe, expect, it } from "vitest";
import { canDraftOutreach, refineLeads, verifyContact } from "@/lib/leads/rank";
import type { Lead } from "@/lib/leads/validate";

const url = "https://district-gazette.example";
const proof = "District Gazette publishes independent neighborhood reporting and local investigative features.";
const page = (text: string) => ({ url, kind: "page" as const, text: `${proof} ${text}` });
const prospect: Lead = {
  name: "District Gazette", kind: "business", url, where: "India", why_fit: "Publishes local journalism.",
  evidence: proof, fit_proof: proof, how_to_reach: "", first_message: "Hello District Gazette team.",
  source: "page", location: "confirmed",
};

describe("Find Customers: verified email must be suitable for first contact", () => {
  it.each(["privacy", "abuse", "security", "careers", "recruiting", "do-not-reply"])(
    "does not make an otherwise fitting prospect ready on a %s-only inbox",
    (local) => {
      const { leads } = refineLeads([prospect], [page(`Email ${local}@district-gazette.example.`)]);
      expect(leads).toHaveLength(1);
      expect(leads[0].tier).toBe("no_contact");
      expect(leads[0].contact).toEqual({ kind: "none", value: "" });
      expect(canDraftOutreach(leads[0])).toBe(false);
    },
  );

  it("does not accept a claimed tagged no-reply address even if published", () => {
    const value = "no-reply+updates@district-gazette.example";
    expect(verifyContact({ kind: "email", value }, prospect, [page(`Sent from ${value}.`)])).toEqual({ kind: "none", value: "" });
  });

  it("skips a security-only contact when fallback finds a named public contact", () => {
    const value = "amina.jobs@district-gazette.example";
    expect(verifyContact(undefined, prospect, [page(`Security reports: security@district-gazette.example. General enquiries: ${value}.`)])).toEqual({ kind: "email", value });
  });

  it.each(["editor", "partnerships"])("preserves a published %s route and its source", (local) => {
    const value = `${local}@district-gazette.example`;
    const [lead] = refineLeads([prospect], [page(`Privacy notices: privacy@district-gazette.example. Reach us at ${value}.`) ]).leads;
    expect(lead.contact).toEqual({ kind: "email", value });
    expect(lead.contact_source_url).toBe(url);
    expect(canDraftOutreach(lead)).toBe(true);
  });
});
