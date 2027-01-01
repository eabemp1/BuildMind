"use client";
import { useEffect, useState } from "react";
import { summaryInput } from "@/lib/founderMirrorSummary";

/** One automatic summary request per verified owner visit, even across view or project remounts.
 * A different project/evidence key never receives the preceding private summary. */
export function createMirrorSummarySession() {
  let entry: { key: string; task: Promise<string | null> } | null = null;
  return {
    read(key: string, load: () => Promise<string | null>): Promise<string | null> {
      if (entry) return entry.key === key ? entry.task : Promise.resolve(null);
      const task = load().catch(() => null);
      entry = { key, task };
      return task;
    },
  };
}
export type MirrorSummarySession = ReturnType<typeof createMirrorSummarySession>;

/** A short plain-language reading of the Mirror. Quiet when unavailable. */
export default function MirrorSummary({ mirror, projectId, session }: { mirror: unknown; projectId: string | null; session: MirrorSummarySession }) {
  const [text, setText] = useState<{ key: string; value: string } | null>(null);
  const key = JSON.stringify([projectId,summaryInput(mirror)]);
  useEffect(() => {
    let alive = true;
    session.read(key, async () => {
      const r = await fetch("/api/founder-context/mirror/summary", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mirror }) });
      const j = r.ok ? await r.json() : null;
      return j?.ok && typeof j.summary === "string" ? j.summary : null;
    }).then(value => { if (alive) setText(value ? { key, value } : null); });
    return () => { alive = false; };
    // Identical evidence avoids retriggering on a new object or view remount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, session]);
  if (text?.key !== key) return null;
  return (
    <p style={{ margin: "0 0 14px", fontSize: 14, lineHeight: 1.6, color: "var(--bm-text2)", maxWidth: 680 }}>
      {text.value}
      <span style={{ display: "block", marginTop: 4, fontSize: 11.5, color: "var(--bm-text3)" }}>Written by AI from the observations below. It can be wrong.</span>
    </p>
  );
}
