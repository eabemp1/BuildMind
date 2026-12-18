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

describe("published intake opening dates", () => {
  const now = Date.parse("2027-01-10T12:00:00Z");
  const quote = "Deadline: January 14, 2027";
  const check = (notice: string) => deadlineEvidence("2027-01-14", quote, `${notice}\n${quote}`, now);

  it.each([
    "Applications open on January 12, 2027.",
    "Registration will open 2027-01-12.",
    "The application window opens on 12 January 2027.",
    "Applications reopen January 12, 2027.",
    "Applications open on January 10, 2027.",
    "Applications are not yet open.",
  ])("does not promote a listing ahead of its opening: %s", (notice) => {
    expect(check(notice)).toBeNull();
  });

  it("allows a past opening and an unrelated future programme start", () => {
    expect(check("Applications opened on January 8, 2027.\nProgramme starts January 12, 2027.")).toMatchObject({ precision: "day" });
    expect(check("Applications open on January 8, 2027.")).toMatchObject({ precision: "day" });
  });

  it("holds contradictory or impossible opening dates instead of guessing", () => {
    expect(check("Applications open on February 30, 2027.")).toBeNull();
    expect(check("Applications open on January 7, 2027.\nApplications open on January 8, 2027.")).toBeNull();
  });
});
