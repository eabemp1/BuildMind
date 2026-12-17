import { describe, expect, it } from "vitest";
import { readReflectionScreenshotText } from "@/lib/screenshotMetrics";

const notice = "Messages and calls are end-to-end encrypted. Only people in this chat can read,\nlisten to, or share them. Learn more";
const reply = "Thanks, the catalogue was clear enough to share with our team.";

describe("Reflection screenshot excerpts", () => {
  it("starts with the reply below a WhatsApp unread divider and drops UI chrome", () => {
    const result = readReflectionScreenshotText(
      "Business Account\n" + notice + "\nToday\nCould you test the sample catalogue?\n1 unread message ©\n" + reply + " 12:19\nMessage",
    );
    expect(result).toMatchObject({ platform: "whatsapp", readable: true, excerpt: reply, metrics: [] });
  });
  it("keeps the editor empty if OCR reads only the encryption notice", () => {
    expect(readReflectionScreenshotText("Business Account\n" + notice + "\nToday\nMessage"))
      .toMatchObject({ readable: false, excerpt: "", metrics: [] });
  });
  it("keeps a readable message when there is no unread divider", () => {
    expect(readReflectionScreenshotText(notice + "\nToday\n" + reply + "\nMessage").excerpt).toBe(reply);
  });
  it("does not fall back to an older message when the unread reply cannot be read", () => {
    const result = readReflectionScreenshotText(notice + "\nAn earlier readable message about a sample catalogue.\n1 unread message\n?_!");
    expect(result).toMatchObject({ readable: false, excerpt: "", metrics: [] });
  });
  it("does not convert numbers in private chat into engagement metrics", () => {
    const result = readReflectionScreenshotText("WhatsApp\nToday\nI counted 3 replies to the mock catalogue before lunch.");
    expect(result.metrics).toEqual([]);
    expect(result.readable).toBe(true);
  });
  it("preserves social metrics even when a public post contains Learn more", () => {
    const result = readReflectionScreenshotText("LinkedIn\nLearn more about how the catalogue works.\n1.2K views\n14 replies");
    expect(result.metrics).toEqual([{ name: "replies", value: 14 }, { name: "views", value: 1200 }]);
  });
});
