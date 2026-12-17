import { describe, expect, it } from "vitest";
import { digestHtml } from "@/lib/pageReader";
import { deadlineEvidence } from "@/lib/radar/attestation";

describe("Radar deadline evidence", () => {
  it("requires the year in the deadline statement, not elsewhere in the page", () => {
    expect(deadlineEvidence("2027-01-14", "Apply by January 14.", "2027 impact report. Apply by January 14.")).toBeNull();
    expect(deadlineEvidence("2027-01-14", "Applications close on January 14, 2027.", "2027 programme. Applications close on January 14, 2027.")).toEqual({
      date: "2027-01-14", precision: "day", quote: "Applications close on January 14, 2027.",
    });
  });
  it("does not trust a claimed deadline if its quote names the announcement or an opening", () => {
    for (const quote of ["Applications open on January 14, 2027.", "Awards announced on January 14, 2027."]) {
      expect(deadlineEvidence("2027-01-14", quote, quote)).toBeNull();
    }
  });
  it("keeps date-only precision and refuses conflicting date expressions", () => {
    const q = "Deadline: 14 January 2027. Next intake: 15 January 2027.";
    expect(deadlineEvidence("2027-01-15", q, q)).toBeNull();
    expect(deadlineEvidence("2027-01-14", "Deadline: 2027-01-14", "Deadline: 2027-01-14")).toMatchObject({ precision: "day" });
    expect(deadlineEvidence("2027-01-14", "Deadline: February 14, 2027", "Deadline: February 14, 2027")).toBeNull();
  });
  it("does not promote unverifiable text or an explicitly historical deadline", () => {
    const q = "The previous round application deadline was 14 January 2027.";
    expect(deadlineEvidence("2027-01-14", q, q)).toBeNull();
    expect(deadlineEvidence("2027-01-14", "Deadline: 14 January 2027", "No announcement is available.")).toBeNull();
  });
});

describe("publisher HTML notice validation", () => {
  const quote = "Deadline: January 14, 2027";
  const url = "https://example.org/program";
  const textWith = (notice: string) => digestHtml(url, `<h1>Grant</h1><p>${quote}.</p><p>${notice}</p>`).text;

  it.each([
    "Update: extended to January 15, 2027.",
    "Update: deadline has moved to January 15, 2027.",
    "This call is closed.",
    "Applications for this programme are closed.",
    "Applications are no longer being accepted.",
  ])("holds the old date when publisher HTML says: %s", (notice) => {
    expect(deadlineEvidence("2027-01-14", quote, textWith(notice))).toBeNull();
  });

  it("does not confuse an unrelated programme starting date with a deadline revision", () => {
    expect(deadlineEvidence("2027-01-14", quote, textWith("Programme starts January 15, 2027."))).toMatchObject({precision: "day"});
  });
});
