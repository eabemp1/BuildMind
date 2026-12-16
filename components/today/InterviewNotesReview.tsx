import React, { type CSSProperties } from "react";
import type { NotesRead } from "@/lib/prep/notes";

const muted: CSSProperties = {
  fontSize: "var(--text-xs)", color: "var(--bm-text3)", lineHeight: "var(--leading-normal)", margin: 0,
};
const item: CSSProperties = { fontSize: "var(--text-sm)", color: "var(--bm-text2)", lineHeight: "var(--leading-normal)" };
const detail: CSSProperties = { ...muted, borderLeft: "2px solid var(--bm-border2)", paddingLeft: 8, marginTop: 3 };

export function InterviewNotesReview({ read }: { read: NotesRead }) {
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <p style={{ ...muted, color: "var(--bm-text2)" }}>
        {read.intervieweeQuoteCount
          ? `${read.behaviourCount} of ${read.intervieweeQuoteCount} attributed interviewee quotes report past behaviour${read.opinionCount ? `; ${read.opinionCount} describe opinions or what they might do` : ""}.`
          : "No attributed interviewee quotes counted. Founder notes are not counted as customer behaviour."}
      </p>
      {read.themes.map((theme) => (
        <div key={theme.source === "interviewee" ? theme.quote : theme.excerpt} style={item}>
          {theme.theme}{" "}
          <span style={{ ...muted, display: "inline" }}>
            {theme.source === "interviewee"
              ? (theme.behaviour ? "(reported past behaviour)" : "(interviewee statement)")
              : "(founder’s note, not a quote)"}
          </span>
          {theme.source === "interviewee"
            ? <blockquote style={{ ...detail, marginInline: 0, marginBottom: 0 }}>&ldquo;{theme.quote}&rdquo;</blockquote>
            : <div style={detail}>{theme.excerpt}</div>}
        </div>
      ))}
      {read.surprise && <p style={muted}>Possibly unexpected: {read.surprise}</p>}
      {read.nextQuestion && <p style={muted}>Ask next: {read.nextQuestion}</p>}
    </div>
  );
}
