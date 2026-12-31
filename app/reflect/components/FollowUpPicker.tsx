"use client";

import React from "react";
import { DURATION_CHOICES, defaultChoiceFor, defaultMeasure, looksLikeOpenLoop, type DurationChoice } from "@/lib/today/loops";

export type FollowUpValue = { choice: DurationChoice | null; measure: string };

/** Suggest a useful time, but only a founder's explicit choice schedules it. */
export function FollowUpPicker({
  task, texts, value, onChange,
}: {
  task: string;
  texts: string[];
  value: FollowUpValue;
  onChange: (v: FollowUpValue) => void;
}) {
  const joined = texts.join(" ");
  const suggested = looksLikeOpenLoop(...texts) ? defaultChoiceFor(joined) : null;

  const chip = (active: boolean): React.CSSProperties => ({
    border: `1px solid ${active ? "var(--bm-accent)" : "var(--bm-border)"}`,
    background: active ? "var(--bm-accent-dim)" : "transparent",
    color: active ? "var(--bm-text)" : "var(--bm-text2)",
    borderRadius: 7, padding: "7px 11px", minHeight: 36, fontSize: 13, cursor: "pointer", fontFamily: "inherit",
  });

  function pick(choice: DurationChoice | null) {
    onChange({ choice, measure: value.measure || defaultMeasure(task, joined) });
  }

  return (
    <div style={{ marginBottom: 14, minWidth: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "var(--bm-text2)", marginBottom: 6 }}>Remind me to check back</div>
      {suggested && !value.choice && (
        <p style={{ fontSize: 13, lineHeight: 1.5, color: "var(--bm-text2)", margin: "0 0 8px" }}>
          Still waiting on a result? {DURATION_CHOICES[suggested].label} may be a useful time to check. Choose a time if you want a follow-up.
        </p>
      )}
      <div aria-label="Follow-up time" role="group" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button type="button" aria-pressed={value.choice === null} style={chip(value.choice === null)} onClick={() => pick(null)}>No reminder</button>
        {(Object.keys(DURATION_CHOICES) as DurationChoice[]).map((k) => (
          <button key={k} type="button" aria-pressed={value.choice === k} style={chip(value.choice === k)} onClick={() => pick(k)}>{DURATION_CHOICES[k].label}</button>
        ))}
      </div>
      {value.choice && (
        <label style={{ display: "block", marginTop: 8 }}>
          <span style={{ fontSize: 13, color: "var(--bm-text2)" }}>What should you measure?</span>
          <input
            value={value.measure} maxLength={200}
            onChange={(e) => onChange({ ...value, measure: e.target.value })}
            style={{ width: "100%", boxSizing: "border-box", marginTop: 4, background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: 8, padding: "8px 9px", fontSize: 13, color: "var(--bm-text)", fontFamily: "inherit" }}
          />
          <span style={{ display: "block", marginTop: 6, fontSize: 12, color: "var(--bm-text3)" }}>Saving your reflection will also request this follow-up in Today.</span>
        </label>
      )}
    </div>
  );
}
