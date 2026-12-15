// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReflectionInputMode, VoiceNoteCapture } from "@/components/reflection/VoiceNoteCapture";
import { applyVoiceDraft, type TypedReflectionDraft } from "@/lib/voiceReflectionDraft";

const stopTrack = vi.fn();
const createUrl = vi.fn(() => "blob:voice-test");
const revokeUrl = vi.fn();
const getMedia = vi.fn();
const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
class FakeRecorder extends EventTarget {
  state = "inactive";
  mimeType = "audio/webm";
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob(["synthetic"]) }));
    this.dispatchEvent(new Event("stop"));
  }
}

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  vi.clearAllMocks();
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: getMedia } });
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }));
  getMedia.mockResolvedValue(stream);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent === name);
const click = async (name: string) => { await act(async () => button(name)!.click()); };
const render = async (scope: string, review?: React.ComponentProps<typeof VoiceNoteCapture>["review"]) => { await act(async () => root.render(<VoiceNoteCapture scope={scope} review={review} />)); };

describe("local-only founder voice capture", () => {
  it("requests the microphone only on a click, keeps playback local, and releases it on discard", async () => {
    await render("project-a/task-a");
    expect(getMedia).not.toHaveBeenCalled();
    await click("Record a short note");
    expect(host.textContent).toMatch(/Microphone on/);
    await click("Stop recording");
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(host.querySelector("audio")?.getAttribute("src")).toBe("blob:voice-test");
    await click("Discard recording");
    expect(revokeUrl).toHaveBeenCalledWith("blob:voice-test");
    expect(host.querySelector("audio")).toBeNull();
  });
  it("offers the typed fallback when microphone permission is denied", async () => {
    getMedia.mockRejectedValueOnce(new DOMException("not allowed", "NotAllowedError"));
    await render("project-a/task-a");
    await click("Record a short note");
    expect(host.querySelector("[role=alert]")?.textContent).toMatch(/type your note/i);
    expect(createUrl).not.toHaveBeenCalled();
  });
  it("cancels a pending request and stops any stream returned afterward", async () => {
    let resolve!: (s: MediaStream) => void;
    getMedia.mockImplementationOnce(() => new Promise<MediaStream>(r => { resolve = r; }));
    await render("project-a/task-a");
    await click("Record a short note");
    await click("Cancel recording");
    await act(async () => resolve(stream));
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(createUrl).not.toHaveBeenCalled();
  });
  it("discards a pending microphone permission when the tab is hidden and releases a late stream", async () => {
    let resolve!: (s: MediaStream) => void;
    getMedia.mockImplementationOnce(() => new Promise<MediaStream>(r => { resolve = r; }));
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      await render("project-a/task-a");
      await click("Record a short note");
      expect(host.textContent).toMatch(/Waiting for microphone permission/);
      visibility.mockReturnValue("hidden");
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      await act(async () => resolve(stream));
      expect(stopTrack).toHaveBeenCalledOnce();
      expect(host.textContent).not.toMatch(/Microphone on/);
      expect(host.querySelector("[role=alert]")?.textContent).toMatch(/type your note/i);
      expect(createUrl).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
    }
  });
  it("discarding a recording on project change never carries audio to a new task", async () => {
    await render("project-a/task-a");
    await click("Record a short note");
    expect(host.textContent).toMatch(/Microphone on/);
    await click("Stop recording");
    await render("project-b/task-a");
    expect(revokeUrl).toHaveBeenCalledWith("blob:voice-test");
    expect(host.querySelector("audio")).toBeNull();
    expect(button("Record a short note")).toBeTruthy();
  });
  it("stops a live microphone when the owner switches scope", async () => {
    await render("project-a/task-a");
    await click("Record a short note");
    expect(host.textContent).toMatch(/Microphone on/);
    await render("project-b/task-a");
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(createUrl).not.toHaveBeenCalled();
  });
  it("stops automatically at 30 seconds", async () => {
    await render("project-a/task-a");
    vi.useFakeTimers();
    await click("Record a short note");
    act(() => vi.advanceTimersByTime(29_999));
    expect(host.querySelector("audio")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(host.querySelector("audio")).not.toBeNull();
    expect(stopTrack).toHaveBeenCalledOnce();
  });
  const synthetic = { transcript: "They did not reply.", action: "Sent outreach", outcome: "No reply", takeaway: "Try again later" };
  it("hands off only edited text after a separate confirmation", async () => {
    const onUseText = vi.fn();
    const transcribe = vi.fn(async () => synthetic);
    await render("a/task", { disclosure: "Synthetic fixture.", transcribe, onUseText });
    await click("Record a short note");
    await click("Stop recording");
    expect(transcribe).not.toHaveBeenCalled();
    await click("Prepare editable transcript");
    expect(onUseText).not.toHaveBeenCalled();
    const field = host.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "One reply came later.");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Use edited text");
    expect(onUseText).toHaveBeenCalledWith({ ...synthetic, transcript: "One reply came later." });
    expect(host.querySelector("audio")).toBeNull();
  });
  it("ignores a delayed transcript after changing projects", async () => {
    const onUseText = vi.fn();
    let signal: AbortSignal | undefined;
    let resolve!: (draft: typeof synthetic) => void;
    const review = { disclosure: "Synthetic fixture.", onUseText,
      transcribe: (_audio: Blob, s: AbortSignal) => {
        signal = s;
        return new Promise<typeof synthetic>(r => { resolve = r; });
      },
    };
    await render("a/task", review);
    await click("Record a short note");
    await click("Stop recording");
    await click("Prepare editable transcript");
    await render("b/task", review);
    expect(signal?.aborted).toBe(true);
    await act(async () => resolve(synthetic));
    expect(host.querySelector("textarea")).toBeNull();
    expect(onUseText).not.toHaveBeenCalled();
  });
  it("times out cleanly and ignores a late answer", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    let resolve!: (draft: typeof synthetic) => void;
    const onUseText = vi.fn();
    await render("a/task", { disclosure: "Synthetic fixture.", onUseText,
      transcribe: (_audio, s) => {
        signal = s;
        return new Promise<typeof synthetic>(r => { resolve = r; });
      },
    });
    await click("Record a short note");
    await click("Stop recording");
    await click("Prepare editable transcript");
    // 30s of mono PCM16 at 16 kHz is 960,044 bytes including the WAV header.
    // Simulate its transfer at 256 kbps plus the separate 8s server limit.
    act(() => vi.advanceTimersByTime(Math.ceil(960_044 * 8 / 256) + 8_000));
    expect(signal?.aborted).toBe(false);
    act(() => vi.advanceTimersByTime(50_000 - Math.ceil(960_044 * 8 / 256) - 8_000));
    expect(signal?.aborted).toBe(true);
    expect(host.querySelector("[role=alert]")?.textContent).toMatch(/timed out/);
    await act(async () => resolve(synthetic));
    expect(host.querySelector("textarea")).toBeNull();
    expect(onUseText).not.toHaveBeenCalled();
  });
});

describe("compact Reflection input", () => {
  const voiceDraft = { transcript: "Synthetic debrief", action: "New check-in", outcome: "A reply", takeaway: "" };
  const review = { disclosure: "Synthetic fixture.", transcribe: vi.fn(async () => voiceDraft), onUseText: vi.fn() };

  it("keeps draft text and releases the mic when returning to Type", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"] });
    await act(async () => root.render(
      <ReflectionInputMode voice={{ scope: "project/task", review }}>
        <textarea aria-label="Typed action" readOnly value="Keep this draft" />
      </ReflectionInputMode>,
    ));
    expect(button("Type")?.getAttribute("aria-pressed")).toBe("true");
    expect(button("Record a short note")).toBeUndefined();
    await click("Mic");
    expect(getMedia).not.toHaveBeenCalled();
    expect(host.querySelector('textarea[aria-label="Typed action"]')).toBeNull();
    await click("Record a short note");
    expect(host.querySelector("[data-voice-wave]")).toBeTruthy();
    act(() => vi.advanceTimersByTime(2_000));
    expect(host.textContent).toContain("0:02");
    await click("Type");
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Typed action"]')?.value).toBe("Keep this draft");
  });

  it("returns to Type only after the founder explicitly applies the editable transcript", async () => {
    const apply = vi.fn(() => ({ focus: "whatTried" as const, keepDraft: true }));
    await act(async () => root.render(
      <ReflectionInputMode voice={{ scope: "project/task", review: { ...review,
        typedDraft: { whatTried: "", whatHappened: "Already typed", whatLearned: "" }, onUseText: apply } }}>
        <textarea aria-label="Typed action" data-reflection-field="whatTried" readOnly />
      </ReflectionInputMode>,
    ));
    await click("Mic");
    await click("Record a short note");
    await click("Stop recording");
    expect(review.transcribe).not.toHaveBeenCalled();
    await click("Prepare editable transcript");
    expect(apply).not.toHaveBeenCalled();
    expect(host.querySelector("fieldset")).toBeTruthy();
    expect(host.textContent).toContain("Will fill in Type");
    expect(host.textContent).toContain("Already filled. Your typed text stays.");
    await click("Add to reflection");
    expect(apply).toHaveBeenCalledWith(voiceDraft);
    expect(button("Type")?.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(host.querySelector('[data-reflection-field="whatTried"]'));
    await click("Mic");
    expect([...host.querySelectorAll("textarea")].map(el => el.value)).toContain("A reply");
    await click("Record again");
    expect(host.textContent).toContain("Microphone on");
    await click("Type");
    expect(stopTrack).toHaveBeenCalledTimes(2);
    expect(host.querySelector("[data-voice-wave]")).toBeNull();
  });

  it("lets the founder put the transcript into a chosen draft field without retyping", async () => {
    const apply = vi.fn();
    await act(async () => root.render(
      <ReflectionInputMode voice={{ scope: "project/task", review: {
        ...review, transcribe: async () => ({ transcript: "A real reply", action: "", outcome: "", takeaway: "" }), onUseText: apply,
      } }}><textarea aria-label="Typed action" /></ReflectionInputMode>,
    ));
    await click("Mic");
    await click("Record a short note");
    await click("Stop recording");
    await click("Prepare editable transcript");
    await click("Copy to What concretely happened?");
    expect(apply).not.toHaveBeenCalled();
    await click("Add to reflection");
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ outcome: "A real reply" }));
  });

  it("suggests several editable fields, applies only on confirmation, and keeps a hidden blocker", async () => {
    const transcript = "I messaged five founders, two replied, and I’m blocked because the demo link keeps failing. I learned that the shorter opener works. Weird day.";
    const transcribe = vi.fn(async () => ({ transcript, action: "", outcome: "", takeaway: "" }));
    const apply = vi.fn();
    function Editor() {
      const [typed, setTyped] = React.useState<TypedReflectionDraft>({
        whatTried: "My typed attempt", whatHappened: "", whatLearned: "",
      });
      return <ReflectionInputMode voice={{ scope: "project/task", review: { ...review, transcribe, typedDraft: typed,
        onUseText: draft => {
          apply(draft);
          const { next, skipped } = applyVoiceDraft(typed, draft);
          setTyped(next);
          return { focus: "whatHappened", keepDraft: skipped.length > 0 };
        },
      } }}>
        <textarea aria-label="Typed action" value={typed.whatTried} readOnly />
        <textarea aria-label="Typed result" value={typed.whatHappened} data-reflection-field="whatHappened" readOnly />
        <textarea aria-label="Typed learning" value={typed.whatLearned} readOnly />
      </ReflectionInputMode>;
    }
    await act(async () => root.render(<Editor />));
    await click("Mic");
    await click("Record a short note");
    await click("Stop recording");
    await click("Prepare editable transcript");
    const value = (label: string) => {
      const id = [...host.querySelectorAll("label")].find(el => el.textContent === label)?.htmlFor;
      return [...host.querySelectorAll("textarea")].find(el => el.id === id)?.value;
    };
    expect(host.querySelector("details")?.open).toBe(false);
    expect(host.querySelector("summary")?.textContent).toBe("Transcript and manual copy");
    expect(host.querySelector("fieldset label")?.textContent).toBe("What did you actually try?");
    const typedValue = (label: string) => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)?.value;
    expect(value("Transcript")).toBe(transcript);
    expect(value("What did you actually try?")).toBe("I messaged five founders");
    expect(value("What concretely happened?")).toBe("two replied");
    expect(value("What did you learn?")).toBe("I learned that the shorter opener works.");
    expect(value("What exactly is blocking you?")).toBe("I’m blocked because the demo link keeps failing.");
    expect(host.textContent).toContain("Choose Got blocked or Partly done");
    expect(apply).not.toHaveBeenCalled();
    await click("Add to reflection");
    expect(typedValue("Typed action")).toBe("My typed attempt");
    expect(typedValue("Typed result")).toBe("two replied");
    expect(typedValue("Typed learning")).toBe("I learned that the shorter opener works.");
    expect(document.activeElement).toBe(host.querySelector('[aria-label="Typed result"]'));
    await click("Mic");
    expect(value("What exactly is blocking you?")).toBe("I’m blocked because the demo link keeps failing.");
    expect(value("Transcript")).toBe(transcript);
    expect(transcribe).toHaveBeenCalledOnce();
  });

  it("keeps the original in Mic when only part of the transcript could be placed", async () => {
    const transcript = "I messaged five founders. Something to think about.";
    const apply = vi.fn(() => ({ focus: "whatTried" as const, keepDraft: false }));
    await act(async () => root.render(
      <ReflectionInputMode voice={{ scope: "project/task", review: { ...review, onUseText: apply,
        transcribe: async () => ({ transcript, action: "", outcome: "", takeaway: "" }),
        typedDraft: { whatTried: "", whatHappened: "", whatLearned: "" },
      } }}><textarea aria-label="Typed action" data-reflection-field="whatTried" /></ReflectionInputMode>,
    ));
    await click("Mic");
    await click("Record a short note");
    await click("Stop recording");
    await click("Prepare editable transcript");
    expect(button("Add to reflection")?.disabled).toBe(false);
    await click("Add to reflection");
    expect(button("Type")?.getAttribute("aria-pressed")).toBe("true");
    await click("Mic");
    expect([...host.querySelectorAll("textarea")].some(el => el.value === transcript)).toBe(true);
  });

  it("does not apply a suggestion when every destination is occupied", async () => {
    const apply = vi.fn();
    await act(async () => root.render(
      <ReflectionInputMode voice={{ scope: "project/task", review: { ...review, onUseText: apply,
        typedDraft: { whatTried: "Typed action", whatHappened: "Typed outcome", whatLearned: "" } } }}>
        <textarea aria-label="Typed action" />
      </ReflectionInputMode>,
    ));
    await click("Mic");
    await click("Record a short note");
    await click("Stop recording");
    await click("Prepare editable transcript");
    expect(button("Add to reflection")?.disabled).toBe(true);
    expect(host.textContent).toContain("Your suggestions stay here");
    expect(apply).not.toHaveBeenCalled();
  });

  it("leaves the written editor available without a Voice scope", async () => {
    await act(async () => root.render(<ReflectionInputMode><textarea aria-label="Typed action" /></ReflectionInputMode>));
    expect(button("Mic")).toBeUndefined();
    expect(host.querySelector("textarea")).toBeTruthy();
    expect(getMedia).not.toHaveBeenCalled();
  });
});
