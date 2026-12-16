/** @vitest-environment jsdom */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { guardNotes } from "@/lib/prep/notes";
import { InterviewNotesReview } from "@/components/today/InterviewNotesReview";

describe("Interview Kit source distinction", () => {
  it("renders founder notes unquoted and counts only an explicitly attributed quote", () => {
    const rehearsal = "I switched tools last week because setup was too slow.";
    const interviewee = "We tried a spreadsheet for two weeks.";
    const shaped = guardNotes({ themes: [
      { theme: "Rehearsed", excerpt: rehearsal },
      { theme: "Spreadsheet", excerpt: interviewee },
    ] }, "Founder: " + rehearsal + "\nInterviewee: “" + interviewee + "”");
    const output = document.createElement("div");
    output.innerHTML = renderToStaticMarkup(<InterviewNotesReview read={shaped} />);
    expect(output.textContent).toContain("1 of 1 attributed interviewee quotes report past behaviour");
    expect(output.textContent).toContain("founder’s note, not a quote");
    expect(output.querySelectorAll("blockquote")).toHaveLength(1);
    expect(output.querySelector("blockquote")?.textContent).toBe("“" + interviewee + "”");
    expect(output.querySelector("blockquote")?.textContent).not.toContain(rehearsal);
  });
});
