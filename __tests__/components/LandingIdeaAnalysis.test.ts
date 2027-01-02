import { expect, it } from "vitest";
import { LANDING_IDEA_SAMPLE, readLandingIdeaAnalysis } from "@/components/landing/landingIdeaAnalysis";

const data = { verdict: "A wording-only preview. No live assessment or competitor scan ran.", brutal_advice: "Ask an owner about their last booking." };
it("preserves the wording-only qualification instead of claiming live analysis", () => {
  expect(readLandingIdeaAnalysis({ success: true, status: "preview", preview: true, competitors_scraped: false, data })).toMatchObject({
    heading: "Wording-only preview — suggested next step",
    scopeNote: "No live assessment or competitor scan ran. Test this suggestion with real people.",
    action: data.brutal_advice,
  });
});
it("labels partial and complete analysis honestly without claiming market proof", () => {
  const base = {success:true,preview:false,data:{...data,verdict:"An idea to test.",kill_reasons:["Unclear customer problem."]}};
  expect(readLandingIdeaAnalysis({...base,status:"partial",competitors_scraped:false})).toMatchObject({
    heading: "Idea analysis — suggested next step", scopeNote: expect.stringContaining("No usable competitor links"), why:"Unclear customer problem.",
  });
  expect(readLandingIdeaAnalysis({...base,status:"complete",competitors_scraped:true})).toMatchObject({
    scopeNote: expect.stringContaining("not verified market evidence"),
  });
});
it("holds malformed and unknown responses and keeps fallback clearly illustrative", () => {
  for (const malformed of [null, {}, {success:false, status:"preview",preview:true,data}, {success:true, data}, {success:true,status:"complete",preview:true,data},{success:true,status:"preview",preview:false,data}]) {
    expect(readLandingIdeaAnalysis(malformed)).toBeNull();
  }
  const sample = Object.values(LANDING_IDEA_SAMPLE).join(" ");
  expect(sample).toContain("not a result for your idea");
  expect(sample).not.toMatch(/last check-in|yesterday|your confidence|traction|hours/i);
});
