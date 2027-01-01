import { describe, expect, it } from "vitest";
import { getCoachViewportHeight } from "@/components/coach/coachViewport";

const mobile = { containerTop: 50, containerBottom: 844, containerHeight: 794, viewportTop: 0, viewportHeight: 844, paddingTop: 20, paddingBottom: 20 };

describe("Coach viewport sizing", () => {
  it("uses only the existing main content box, not the whole window", () => {
    expect(getCoachViewportHeight(mobile)).toBe(754);
    expect(getCoachViewportHeight({ ...mobile, containerTop: 78, containerBottom: 900, containerHeight: 822, viewportHeight: 900, paddingTop: 32, paddingBottom: 32 })).toBe(758);
  });
  it("shrinks for a simulated on-screen keyboard, keeping the composer outside the conversation", () => {
    expect(getCoachViewportHeight({ ...mobile, viewportHeight: 500 })).toBe(410);
  });
  it("intersects a panned visual viewport with the main container", () => {
    expect(getCoachViewportHeight({ ...mobile, viewportTop: 220, viewportHeight: 450 })).toBe(410);
  });
  it("allows outer scroll in extremely short viewports instead of hiding the composer", () => {
    expect(getCoachViewportHeight({ ...mobile, viewportHeight: 290 })).toBe(280);
  });
  it("caps to the actual container size", () => {
    expect(getCoachViewportHeight({ ...mobile, containerHeight: 500 })).toBe(460);
  });
  it.each([0, Number.NaN])("uses safe CSS fallback when the container is not measurable (%s)", containerHeight => {
    expect(getCoachViewportHeight({ ...mobile, containerHeight })).toBeNull();
  });
});
