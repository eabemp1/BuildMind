// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignalPicker, type SignalValue } from "@/app/reflect/components/SignalPicker";

const mocks = vi.hoisted(() => ({ worker: vi.fn(), fingerprint: vi.fn() }));
vi.mock("tesseract.js", () => ({ createWorker: mocks.worker }));
vi.mock("@/lib/screenshotMetrics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/screenshotMetrics")>()),
  fingerprintBytes: mocks.fingerprint,
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Object.assign(globalThis, { React });

let host: HTMLDivElement;
let root: Root;
function Form() {
  const [signal, setSignal] = useState<SignalValue>({ kind: null, count: 1 });
  return <SignalPicker value={signal} onChange={setSignal} />;
}
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
const click = (name: string) => act(async () => button(name)!.click());
async function fill(id: string, text: string) {
  const input = host.querySelector<HTMLTextAreaElement>(id === "excerpt" ? "textarea:not(#signal-proof)" : "#" + id)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function addImage() {
  const file = new File(["fictional"], "cropped-chat.png", { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(1) });
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}
beforeEach(async () => {
  mocks.worker.mockReset();
  mocks.fingerprint.mockReset().mockResolvedValue("0123456789abcdef");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<Form />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("Reflect screenshot evidence", () => {
  it("offers the screenshot control before a result is selected", () => {
    expect(button("Add a screenshot")).toBeTruthy();
    expect(host.textContent).toMatch(/remove names and phone numbers/i);
  });
  it("keeps a manual redacted excerpt usable when OCR fails", async () => {
    mocks.worker.mockRejectedValueOnce(new Error("offline"));
    await addImage();
    expect(host.querySelector("[role=alert]")?.textContent).toMatch(/type/i);
    await fill("excerpt", "No, I would not pay for general tips alone.");
    expect(button("Use this as my proof")?.disabled).toBe(true);
    await click("A reply");
    await click("Use this as my proof");
    expect(host.querySelector<HTMLTextAreaElement>("#signal-proof")?.value)
      .toBe("Screenshot 0123456789abcdef: No, I would not pay for general tips alone.");
    expect(host.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe("1");
  });
  it("accepts typed proof while OCR is slow and ignores its late text", async () => {
    let finish!: (value: unknown) => void;
    mocks.worker.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await click("A reply");
    await addImage();
    await fill("excerpt", "No, I would not pay for general tips alone.");
    await click("Use this as my proof");
    await act(async () => finish({ recognize: async () => ({ data: { text: "Original private text that should not overwrite the excerpt." } }), terminate: async () => undefined }));
    expect(host.querySelector<HTMLTextAreaElement>("#signal-proof")?.value)
      .toBe("Screenshot 0123456789abcdef: No, I would not pay for general tips alone.");
    expect(host.querySelector<HTMLTextAreaElement>("textarea:not(#signal-proof)")?.value)
      .toBe("No, I would not pay for general tips alone.");
  });
  it("lets a founder redact OCR text without changing the number reported", async () => {
    mocks.worker.mockResolvedValue({ recognize: async () => ({ data: { text: "WhatsApp\nContact Maya: I would not pay for general tips alone.\n25 replies" } }), terminate: async () => undefined });
    await click("A reply");
    await addImage();
    expect(host.querySelector<HTMLTextAreaElement>("textarea:not(#signal-proof)")?.value).toContain("Contact Maya");
    await fill("excerpt", "I would not pay for general tips alone.");
    await click("Use this as my proof");
    expect(host.querySelector<HTMLTextAreaElement>("#signal-proof")?.value)
      .toBe("Screenshot 0123456789abcdef: I would not pay for general tips alone.");
    expect(host.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe("1");
  });
});
