"use client";

import React, { useState } from "react";
import { VoiceNoteCapture, type ReviewAdapter } from "./VoiceNoteCapture";
import { applyVoiceDraft, voiceScopeKey, type ReflectionVoiceScope, type TypedReflectionDraft } from "@/lib/voiceReflectionDraft";

type Props = {
  scope: ReflectionVoiceScope;
  value: TypedReflectionDraft;
  onDraftChange(draft: TypedReflectionDraft): void;
  review: Omit<ReviewAdapter, "onUseText">;
};

export function ReflectionVoiceDraft(props: Props) {
  const scope = voiceScopeKey(props.scope);
  return scope ? <ScopedVoiceDraft key={scope} {...props} scopeKey={scope} /> : null;
}

function ScopedVoiceDraft({ scopeKey, value, onDraftChange, review }: Props & { scopeKey: string }) {
  const [message, setMessage] = useState("");
  return <>
    <VoiceNoteCapture scope={scopeKey} review={{
      ...review,
      onUseText: draft => {
        const { next, added, skipped } = applyVoiceDraft(value, draft);
        if (added) onDraftChange(next);
        const saved = added ? "Added to your unsaved reflection. " : "";
        if (skipped.length) {
          setMessage(saved + "I left existing or overlong fields untouched. You can still copy or edit the remaining text in the draft.");
          return false;
        }
        setMessage(saved || "No new text was added.");
      },
    }} />
    {message && <p role="status">{message}</p>}
  </>;
}
