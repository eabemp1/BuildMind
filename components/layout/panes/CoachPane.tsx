"use client";

import React from "react";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Send, Sparkles } from "lucide-react";
import { Markdown } from "@/components/ui/Markdown";
import { sanitizeMarkdown } from "@/lib/sanitizeOutput";
import { selectActiveProject, useActiveProjectId, useDashboardOverviewQuery, useProjectSummariesQuery } from "@/lib/queries";
import { usePlan } from "@/lib/usePlan";
import { useLimitModal } from "@/components/LimitModal";
import { createClient } from "@/lib/supabase/client";
import { storage } from "@/lib/storage";
import { matchNavigation, parseReplyLinks } from "@/lib/coachNavigation";
import { matchCoachAction } from "@/lib/coachActions/matcher";
import { COACH_ACTION_CHIPS, type CoachActionChip } from "@/lib/coachActions/chips";
import { CoachActionResultCard } from "@/components/coach/CoachActionResultCard";
import type { CoachActionResult } from "@/lib/coachActions/types";
import { useScopedCoachThread, type OpenPane } from "@/components/layout/side-pane-context";

type CoachReq = Extract<OpenPane, { kind: "coach" }>;
const FREE_COACH_MESSAGES_PER_DAY = 3;

/**
 * The AI coach, beside the current page. It talks to the same /api/ai/coach
 * route and spends the same daily allowance as the full Coach page. The
 * conversation lives in the pane provider so closing and reopening keeps it.
 */
export default function CoachPane({ req }: { req: CoachReq }) {
  const router = useRouter();
  const { plan, isLoading: planLoading } = usePlan();
  const { showLimitModal } = useLimitModal();
  const { data: summaries = [] } = useProjectSummariesQuery();
  const activeProjectId = useActiveProjectId();
  const project = selectActiveProject(summaries, activeProjectId);
  const { data: overview } = useDashboardOverviewQuery(project?.id);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const { scopeKey, messages, setMessages, getSignal } = useScopedCoachThread(userId, project?.id);
  const [notice, setNotice] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const sentPrompt = useRef<{ key: number; projectId: string; sent: boolean } | null>(null);

  useEffect(() => { createClient().auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null)); }, []);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
  useEffect(() => { setInput(""); setBusy(false); setNotice(""); }, [scopeKey]);

  async function send(text: string, opts?: { action?: { id: string; params: Record<string, unknown> } }) {
    const msg = text.trim();
    if (!msg || busy) return;
    setNotice("");
    if (!userId) { setNotice("Please sign in again before using the coach."); return; }
    if (!project?.id) { setNotice("Create or select a project first so I can coach against real context."); return; }
    const signal = getSignal();
    if (!signal) return;
    const nav = opts?.action ? null : matchNavigation(msg);
    if (nav) {
      setInput("");
      setMessages((p) => [...p, { id: `u${Date.now()}`, role: "user", content: msg }, { id: `a${Date.now()}`, role: "assistant", content: `Opening ${nav.label}…` }]);
      setTimeout(() => { if (!signal.aborted) router.push(nav.href); }, 300);
      return;
    }
    const remaining = FREE_COACH_MESSAGES_PER_DAY - storage.getCoachMessagesToday();
    const isAction = Boolean(opts?.action) || matchCoachAction(msg) !== null;
    if (plan === "free" && !planLoading && remaining <= 0 && !isAction) { showLimitModal("aiCoach"); return; }
    setInput("");
    const history = messages.filter((m) => !m.pending && m.phase !== "thinking" && !m.error && m.content.trim()).slice(-10).map((m) => ({ id: m.id, role: m.role, content: m.content, phase: "done" }));
    const pendingId = `p${Date.now()}`;
    const submittedId = `u${Date.now()}`;
    setMessages((p) => [...p, { id: submittedId, role: "user", content: msg }, { id: pendingId, role: "assistant", content: "", pending: true }]);
    const discardPending = () => setMessages(prev => prev.filter(m => m.id !== submittedId && m.id !== pendingId));
    signal.addEventListener("abort", discardPending, { once: true });
    setBusy(true);
    try {
      const res = await fetch("/api/ai/coach", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({ userId, projectId: project.id, clientHour: new Date().getHours(), message: msg, project, overview, memory: [], personality: "direct", messages: history, action: opts?.action }),
      });
      const payload = await res.json().catch(() => ({}));
      if (signal.aborted) return;
      if (!res.ok || !payload?.success) throw new Error(payload?.error ?? "Coach unavailable");
      const data = payload.data ?? {};
      const actionResult = data.kind === "action" && data.actionResult ? (data.actionResult as CoachActionResult) : undefined;
      const reply = data.kind === "action" && data.actionResult
        ? String(data.reply ?? data.actionResult.summary ?? "Done. Open the full Coach page to see the result.")
        : String(data.reply ?? data.answer ?? "I'm having trouble responding right now. Please try again.");
      if (data.kind !== "action") storage.recordCoachMessage();
      setMessages((p) => p.map((m) => (m.id === pendingId ? { ...m, content: reply, pending: false, actionResult, sources: Array.isArray(data.sources) ? data.sources : undefined } : m)));
    } catch (e) {
      if (signal.aborted) return;
      const message = e instanceof Error ? e.message : "Something went wrong. Try again.";
      if (message.toLowerCase().includes("limit")) showLimitModal("aiCoach");
      setMessages((p) => p.map((m) => (m.id === pendingId ? { ...m, content: message, pending: false, error: true } : m)));
    } finally {
      signal.removeEventListener("abort", discardPending);
      if (!signal.aborted) setBusy(false);
    }
  }

  // A prompt handed over by the opener (e.g. "Ask the coach about this task") is sent once.
  useEffect(() => {
    if (!req.prompt || !project?.id) return;
    if (sentPrompt.current?.key !== req.key) sentPrompt.current = { key: req.key, projectId: project.id, sent: false };
    const prompt = sentPrompt.current;
    if (prompt.projectId !== project.id || prompt.sent || !userId) return;
    prompt.sent = true;
    void send(req.prompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req.key, req.prompt, userId, project?.id]);

  const suggestions = ["What should I do next?", "What am I avoiding?", "Challenge my plan"];
  const drawChips = COACH_ACTION_CHIPS.filter((c) => c.id === "draw_execution_intelligence" || c.id === "draw_progress");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 16px 8px", display: "flex", flexDirection: "column", gap: 14 }}>
        {messages.length === 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--bm-text2)" }}>
              Ask about {project ? <strong style={{ color: "var(--bm-text)" }}>{(project as { title?: string }).title ?? "your project"}</strong> : "your project"} while you keep working on the page beside this.
            </p>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {drawChips.map((c: CoachActionChip) => (
                <button key={c.id} type="button" onClick={() => void send(c.label, { action: { id: c.id, params: c.params } })}
                  style={{ border: "1px solid var(--bm-accent-bd)", background: "var(--bm-accent-dim)", color: "var(--bm-accent)", borderRadius: 99, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{c.label}</button>
              ))}
              {suggestions.map((s) => (
                <button key={s} type="button" onClick={() => void send(s)}
                  style={{ border: "1px solid var(--bm-border2)", background: "var(--bm-bg3)", color: "var(--bm-text2)", borderRadius: 99, padding: "6px 12px", fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}>{s}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => {
          if (m.role === "user") {
            return <div key={m.id} style={{ alignSelf: "flex-end", maxWidth: "88%", background: "var(--bm-bg3)", border: "1px solid var(--bm-border)", borderRadius: "16px 16px 4px 16px", padding: "8px 12px", fontSize: 13.5, lineHeight: 1.5, color: "var(--bm-text)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.content}</div>;
          }
          const parsed = m.pending || m.phase === "thinking" || m.error ? { text: m.content, links: [] as ReturnType<typeof parseReplyLinks>["links"] } : parseReplyLinks(m.content);
          return (
            <div key={m.id} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <span style={{ width: 24, height: 24, borderRadius: 99, flexShrink: 0, display: "grid", placeItems: "center", background: "var(--bm-intel-dim)", border: "1px solid var(--bm-intel-bd)" }}><Sparkles size={12} color="var(--bm-intel2)" /></span>
              <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                {m.pending || m.phase === "thinking" ? <span style={{ fontSize: 13, color: "var(--bm-text3)" }}>Thinking…</span>
                  : m.error ? <span style={{ fontSize: 13, color: "var(--bm-red)" }}>{m.content}</span>
                  : <Markdown textSize={13.5}>{sanitizeMarkdown(parsed.text)}</Markdown>}
                {m.sources && m.sources.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 12, color: "var(--bm-text3)" }}>
                    <span>Sources:</span>
                    {m.sources.map((src) => (
                      <a key={src.n} href={src.url} target="_blank" rel="noopener noreferrer" title={src.title} style={{ color: "var(--bm-text2)", textDecoration: "underline", overflowWrap: "anywhere" }}>{src.n}. {src.host || src.title}{src.read ? "" : " (not read)"}</a>
                    ))}
                  </div>
                )}
                {m.actionResult && <CoachActionResultCard result={m.actionResult} />}
                {m.proposal && <button type="button" onClick={() => router.push("/ai-coach")} style={{ alignSelf: "flex-start", fontSize: 12.5, textDecoration: "underline", color: "var(--bm-text)", minHeight: 32 }}>Open Coach to confirm this change</button>}
                {parsed.links.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {parsed.links.map((l, i) => l.kind === "open" && (
                      <button key={i} type="button" onClick={() => router.push(l.href)}
                        style={{ display: "inline-flex", gap: 5, alignItems: "center", background: "var(--bm-accent-dim)", color: "var(--bm-accent)", border: "1px solid var(--bm-accent-bd)", borderRadius: 99, padding: "5px 11px", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{l.label}<ArrowUpRight size={12} /></button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {notice && <p role="alert" style={{ color: "var(--bm-text)", padding: "0 12px", fontSize: 13 }}>{notice}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void send(input); }}
        style={{ display: "flex", gap: 8, alignItems: "flex-end", padding: "10px 12px 12px", borderTop: "1px solid var(--bm-border)" }}>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={1} placeholder="Ask your coach…"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }}
          style={{ flex: 1, resize: "none", maxHeight: 120, background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: 12, padding: "9px 12px", fontSize: 14, color: "var(--bm-text)", fontFamily: "inherit", outline: "none" }} />
        <button type="submit" disabled={busy || !input.trim()} aria-label="Send"
          style={{ width: 38, height: 38, borderRadius: 12, border: 0, display: "grid", placeItems: "center", cursor: busy || !input.trim() ? "default" : "pointer", background: "var(--bm-accent)", color: "var(--bm-text-inv)", opacity: busy || !input.trim() ? 0.5 : 1 }}>
          <Send size={15} />
        </button>
      </form>
    </div>
  );
}
