"use client";

import PublishPage from "@/components/today/PublishPage";
import { capabilityLine } from "@/lib/capability";
import { ResultNote } from "@/components/today/ResultNote";
import React from "react";
import { claimChecks } from "@/lib/prep/experienceGuard";
import { PREP_META, prepKindFor, type PrepKind, type Prepared } from "@/lib/prep/kinds";
import type { Diagnosis } from "@/lib/distribution/diagnose";
import { analyseText, observe, type Platform } from "@/lib/distribution/textSignals";
import ConnectCard, { type KeyApp } from "@/components/integrations/ConnectCard";
import type { ReplyAssist } from "@/lib/prep/reply";
import type { NotesRead } from "@/lib/prep/notes";
import { localDayKey } from "@/lib/actionId";
import ChannelPill from "@/components/work/ChannelPill";
import { CHANNEL_META, copyText, hasChannel, isChannel, joinEmail, splitEmail, type Channel } from "@/lib/prep/channels";

/**
 * Today's task, already started. BuildMind detects what kind of work the task
 * is and prepares the first draft: messages, a post, landing copy, an SEO
 * brief, an investor update, a competitor brief, an interview kit or a video
 * script. The panel changes with the task. The founder reviews, edits and does
 * the final human act. Edits and results are recorded so the next draft is
 * better. Nothing is sent or posted by BuildMind.
 */

interface Prep {
  /** Null when the work could not be saved (database not set up). It is still shown. */
  id: string | null;
  kind: PrepKind;
  prepared: Prepared;
  chosenVariant: string | null;
  finalText: string | null;
  status: "prepared" | "edited" | "used" | "sent";
  outcome: string | null;
  day?: string;
  /** Decided by the server: this draft is the saved action ID of Today's task for this project and local day. */
  matchesToday?: boolean;
  corrections: number;
  learned: string[];
  performance: { used: number; responded: number; waiting: number } | null;
}

interface Props {
  task: string;
  missionKind?: string | null;
  firstStep?: string;
  projectId?: string | null;
  /** The idea being tested when it is not a saved project (Break My Startup). */
  idea?: string;
  /** A saved draft opened from search or the Library: load exactly this one, as the kind it was saved as. */
  prepId?: string;
  /** Called once a draft is loaded, with the day it was prepared for. Work uses it to label the plan honestly. */
  onLoaded?: (p: { id: string | null; day?: string; matchesToday?: boolean }) => void;
  kindHint?: string;
  /** Puts a variant into the editable message box further down the page. */
  onUseDraft?: (text: string) => void;
  /** The link named this project: a saved draft of any other project is refused, never shown under it. */
  lockProject?: boolean;
  /** The link came from Today's button: the server only honours the draft id if it is still today's canonical action. */
  fromToday?: boolean;
  /** With fromToday: the action instance Today showed when the link was built. */
  todayInstance?: string;
  /** A channel the handoff genuinely carried. Used only when the saved draft has none of its own. */
  channelHint?: string;
}

const box: React.CSSProperties = { background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: "var(--r-xl)", padding: "var(--space-4)", marginBottom: "var(--space-4)", display: "grid", gap: "var(--space-3)" };
const muted: React.CSSProperties = { fontSize: "var(--text-xs)", color: "var(--bm-text3)", lineHeight: "var(--leading-normal)", margin: 0 };
const btn = (primary = false, active = false): React.CSSProperties => ({
  fontSize: "var(--text-xs)", fontWeight: 600, fontFamily: "inherit", cursor: "pointer", borderRadius: 8, padding: "6px 12px",
  border: `1px solid ${primary || active ? "var(--bm-text)" : "var(--bm-border2)"}`,
  background: primary ? "var(--bm-text)" : active ? "var(--bm-bg3)" : "transparent",
  color: primary ? "var(--bm-bg)" : "var(--bm-text2)",
});

const FOLLOW_UP: Partial<Record<string, { choice: "1d" | "3d"; when: string; measure: string }>> = {
  outreach: { choice: "3d", when: "3 days", measure: "Did they reply? Who answered, and what did they say?" },
  post: { choice: "1d", when: "tomorrow", measure: "How many views, replies or signups did the post get?" },
  launch_plan: { choice: "1d", when: "tomorrow", measure: "What did the launch get: comments, visits, signups?" },
  landing: { choice: "3d", when: "3 days", measure: "How many visits and signups did the page get?" },
};

async function post<T>(url: string, body: unknown): Promise<{ ok: boolean; data?: T; error?: string; status?: number }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return r.ok && j.ok !== false ? { ok: true, data: j as T, status: r.status } : { ok: false, status: r.status, error: (j as { error?: string }).error ?? "Something went wrong." };
  } catch { return { ok: false, error: "Could not reach BuildMind." }; }
}

// Click order for saves, so the server can tell a slow old save from a newer one (also across reloads and tabs).
let lastSaveSeq = 0;
const nextSaveSeq = () => (lastSaveSeq = Math.max(Date.now(), lastSaveSeq + 1));

export default function PreparedWork({ task, missionKind, firstStep, projectId, onUseDraft, idea, prepId, kindHint, onLoaded, lockProject, channelHint, fromToday, todayInstance }: Props) {
  const kind = React.useMemo(() => (prepId && kindHint && kindHint in PREP_META ? (kindHint as PrepKind) : prepKindFor(task, missionKind)), [task, missionKind, prepId, kindHint]);
  const [prep, setPrep] = React.useState<Prep | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState("");
  const [unsaved, setUnsaved] = React.useState(false);
  const [saveDetail, setSaveDetail] = React.useState("");
  const [active, setActive] = React.useState("v1");
  const [texts, setTexts] = React.useState<Record<string, string>>({});
  const [origin, setOrigin] = React.useState<Record<string, string>>({});
  const [extra, setExtra] = React.useState<Array<{ id: string; label: string; text: string; why?: string }>>([]);
  const [diag, setDiag] = React.useState<Diagnosis | null>(null);
  const [busy, setBusy] = React.useState<"" | "fix" | "redo">("");
  const [note, setNote] = React.useState("");
  const [redoNote, setRedoNote] = React.useState(""); // shown beside Redo, where the founder is looking
  const [copied, setCopied] = React.useState(false);
  const lastTask = React.useRef("");
  // Hooks stay above every early return below (loading, nothing yet): a hook after one changes the hook count between
  // renders and React throws error #310 the moment the draft loads.
  const saveChain = React.useRef<Promise<unknown>>(Promise.resolve());
  const queueRecord = React.useCallback((body: Record<string, unknown>) => {
    const run = saveChain.current.then(() => post("/api/ai/prep/record", body));
    saveChain.current = run.catch(() => undefined);
    return run;
  }, []);
  // Text and channel changes share one server sequence, so both travel through the same queue.
  const persistChannel = React.useCallback(async (id: string, channel: Channel) => {
    const r = await queueRecord({ id, seq: nextSaveSeq(), event: "channel", channel });
    return r.ok;
  }, [queueRecord]);
  // What the founder has typed since a Redo was clicked (click order), and the live editor state the async Redo reads when it finishes.
  const typedSeq = React.useRef(0);
  const liveTexts = React.useRef<Record<string, string>>({});
  const liveActive = React.useRef("v1");
  const [saveState, setSaveState] = React.useState<"" | "saving" | "saved" | "failed">("");
  const [connectApp, setConnectApp] = React.useState<KeyApp | null>(null);
  const [theirReply, setTheirReply] = React.useState("");
  const [assist, setAssist] = React.useState<ReplyAssist | null>(null);
  const [assistMode, setAssistMode] = React.useState<"" | "reply" | "followup">("");
  const [assistBusy, setAssistBusy] = React.useState(false);
  const [assistText, setAssistText] = React.useState("");
  const [videoUrl, setVideoUrl] = React.useState("");
  const [videoBusy, setVideoBusy] = React.useState(false);
  const [notes, setNotes] = React.useState("");
  const [notesRead, setNotesRead] = React.useState<NotesRead | null>(null);
  const [notesBusy, setNotesBusy] = React.useState(false);
  // Keep every hook above the early returns below. This must be initialized
  // even while preparation is loading or no prep kind is available.
  const [followUp, setFollowUp] = React.useState("");
  // Outreach channel, saved with the draft. Everything here belongs to ONE draft and is cleared when another opens.
  const [channel, setChannel] = React.useState<Channel | null>(null);
  const channelRef = React.useRef<Channel | null>(null);
  const [channelSave, setChannelSave] = React.useState<"" | "saving" | "saved" | "failed" | "unstored">("");
  const [copyFailed, setCopyFailed] = React.useState(false);
  const [rewrite, setRewrite] = React.useState<{ busy: boolean; channel: Channel; variant: string; key: string; proposal?: { subject: string; text: string }; error?: string } | null>(null);
  const rewriteToken = React.useRef(0);
  const prepIdRef = React.useRef<string | null>(null);
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const editor = React.useRef<HTMLTextAreaElement>(null);
  channelRef.current = channel;
  // A rewrite belongs to ONE draft, channel, variant and text revision. revKey names the variant and its text now; revRef counts every
  // change to either (so an edit that is typed and then undone still counts). Anything that changes them drops the proposal.
  const revKey = `${active}\u0000${texts[active] ?? ""}`;
  const revKeyRef = React.useRef(revKey); const revRef = React.useRef(0); const activeRef = React.useRef(active);
  revKeyRef.current = revKey; activeRef.current = active;
  React.useEffect(() => { revRef.current += 1; setRewrite((r) => (r && r.key !== revKey ? null : r)); }, [revKey]);

  liveTexts.current = texts; liveActive.current = active;
  // Only the newest load may update the page: a slow answer for another project or task must not replace it.
  const loadToken = React.useRef(0);
  const load = React.useCallback(async (regenerate = false) => {
    if (!kind) return;
    const mine = ++loadToken.current;
    // A Redo takes its place in the same save order as edits. If a newer edit is saved while the model is writing, the server drops this Redo.
    const redoSeq = regenerate ? nextSaveSeq() : undefined;
    setLoading(true); setNote(""); setRedoNote(""); setLoadError("");
    const r = await post<{ prep: Prep | null; reason?: string }>("/api/ai/prep", { task, missionKind: missionKind ?? null, projectId: projectId ?? null, ...(lockProject && projectId ? { expectProject: projectId } : {}), ...(fromToday ? { fromToday: true, ...(todayInstance ? { instance: todayInstance } : {}) } : {}), firstStep, regenerate, ...(idea ? { idea } : {}), ...(prepId ? { prepId } : {}), ...(redoSeq ? { seq: redoSeq } : {}), dayKey: localDayKey() });
    if (mine !== loadToken.current) return;
    setLoading(false);
    if (!r.ok) { setLoadError(r.error ?? "Could not prepare this task."); if (regenerate) { setNote(r.error ?? ""); setRedoNote(`${r.error ?? "That did not finish."} Your earlier draft is still here. Tap Redo to try again.`); } return; }
    if (r.data?.reason === "redo_superseded") setRedoNote("You saved a newer edit while this was being redone, so your edit was kept and the new version was not applied. Tap Redo again to replace it.");
    if (r.data?.reason === "redo_failed") setRedoNote("A new version could not be written this time. Your earlier draft is kept. Tap Redo to try again.");
    const p = r.data?.prep ?? null;
    setUnsaved(r.data?.reason === "setup");
    setSaveDetail((r.data as { detail?: string } | null)?.detail ?? "");
    if (!p) { setLoadError("Nothing could be prepared for this task."); return; }
    // The channel belongs to this draft: its own saved one; after a Redo, the one already chosen; or one the link genuinely carried.
    const stored = isChannel(p.prepared.channel) ? p.prepared.channel : null;
    const next: Channel | null = hasChannel(p.kind) ? (stored ?? (regenerate && p.id === prepIdRef.current ? channelRef.current : null) ?? (isChannel(channelHint) ? channelHint : null)) : null;
    prepIdRef.current = p.id; setChannel(next); setCopied(false); setCopyFailed(false); setRewrite(null);
    setChannelSave(next && next !== stored && !p.id ? "unstored" : "");
    if (next && next !== stored && p.id) { const id = p.id; setChannelSave("saving"); void persistChannel(id, next).then((ok) => { if (prepIdRef.current === id) setChannelSave(ok ? "saved" : "failed"); }); }
    setPrep(p); setDiag(null); setExtra([]); onLoaded?.({ id: p.id, day: p.day, matchesToday: p.matchesToday });
    if (p) {
      const t: Record<string, string> = {}; const o: Record<string, string> = {};
      for (const v of p.prepared.variants) { t[v.id] = v.text; o[v.id] = v.text; }
      if (p.finalText && p.chosenVariant) t[p.chosenVariant] = p.finalText;
      // Typing that started after Redo was clicked is the newer edit: keep it in the editor (it saves on blur, with a higher number than the Redo).
      const keep = liveActive.current;
      const typedAfter = redoSeq !== undefined && typedSeq.current > redoSeq && p.prepared.variants.some((v) => v.id === keep) && liveTexts.current[keep] !== undefined;
      if (typedAfter) { t[keep] = liveTexts.current[keep]; setRedoNote("You edited while this was being redone, so your edit was kept in the box. The new version is in the other options. Tap Redo again to replace your edit."); }
      setTexts(t); setOrigin(o); setActive(typedAfter ? keep : (p.chosenVariant ?? p.prepared.variants[0]?.id ?? "v1"));
    }
  }, [persistChannel, kind, task, missionKind, projectId, firstStep, prepId, lockProject, channelHint, fromToday, todayInstance]); // onLoaded is a notification only

  React.useEffect(() => {
    if (!kind || !task || lastTask.current === `${task}|${missionKind}|${prepId ?? ""}|${projectId ?? ""}`) return;
    lastTask.current = `${task}|${missionKind}|${prepId ?? ""}|${projectId ?? ""}`;
    // Another task or project: nothing of the last draft (its channel, copy confirmation or rewrite) may show on this one.
    rewriteToken.current += 1;
    clearTimeout(copyTimer.current); prepIdRef.current = null;
    setPrep(null); setChannel(null); setChannelSave(""); setCopied(false); setCopyFailed(false); setRewrite(null);
    void load(false);
  }, [kind, task, missionKind, load]);

  React.useEffect(() => {
    if (typeof window === "undefined" || !kind) return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("integration") === "search_console" && q.get("status") === "connected") {
      window.history.replaceState({}, "", window.location.pathname);
      void load(true);
    }
  }, [kind, load]);

  if (!kind) return null;
  const meta = PREP_META[kind];

  if (loading && !prep) {
    return (
      <div style={box} aria-live="polite">
        <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>Preparing your {meta.label.toLowerCase()}…</div>
        <div style={{ height: 52, borderRadius: 8, background: "var(--bm-bg3)" }} />
      </div>
    );
  }
  if (!prep) {
    // Never disappear silently: say what happened and offer a retry.
    return loadError ? (
      <div style={box} role="status">
        <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>Prepared for you</div>
        <p style={{ ...muted, color: "var(--bm-text2)" }}>{loadError}</p>
        <div><button type="button" style={btn()} onClick={() => void load(false)}>Try again</button></div>
      </div>
    ) : null;
  }

  const variants = [...prep.prepared.variants, ...extra];
  const current = variants.find((v) => v.id === active) ?? variants[0];
  const text = current ? (texts[current.id] ?? current.text) : "";
  const done = prep.status === "sent";
  // One save at a time, in the order the founder made them, so a slow earlier save cannot land after a later one.
  // The page only says "Saved" once the server has said so.
  const record = (event: "edited" | "used" | "sent" | "outcome", more: Record<string, unknown> = {}) => {
    if (!prep.id) return Promise.resolve({ ok: false } as { ok: boolean });
    const body = { id: prep.id, seq: nextSaveSeq(), event, variantId: current?.id.startsWith("v") && prep.prepared.variants.some((v) => v.id === current.id) ? current.id : undefined, originalText: current ? origin[current.id] : undefined, finalText: text, ...more };
    setSaveState("saving");
    return queueRecord(body).then((r) => { setSaveState(r.ok ? "saved" : "failed"); if (!r.ok && (r as { status?: number }).status === 409) setNote("A newer version of this draft is already saved, so this older save was not applied. Reload to see it."); return r; });
  };

  const bump = (s: Prep["status"]) => setPrep((p) => (p ? { ...p, status: (["prepared", "edited", "used", "sent"].indexOf(s) > ["prepared", "edited", "used", "sent"].indexOf(p.status) ? s : p.status) } : p));

  async function copy() {
    clearTimeout(copyTimer.current);
    try {
      await navigator.clipboard.writeText(copyText(channel, text));
    } catch {
      // Blocked or unavailable: say so, select the text so it can be copied by hand, and do not count it as used.
      setCopied(false); setCopyFailed(true); editor.current?.focus(); editor.current?.select();
      return;
    }
    setCopyFailed(false); setCopied(true); copyTimer.current = setTimeout(() => setCopied(false), 2400);
    bump("used"); void record("used");
  }
  function chooseChannel(c: Channel) {
    // Only the channel changes: the text, edits and variant stay exactly as they are, and no model is called.
    clearTimeout(copyTimer.current);
    rewriteToken.current += 1;
    setChannel(c); setCopied(false); setCopyFailed(false); setRewrite(null);
    if (!prep!.id) { setChannelSave("unstored"); return; }
    const id = prep!.id; setChannelSave("saving");
    void persistChannel(id, c).then((ok) => { if (prepIdRef.current === id && channelRef.current === c) setChannelSave(ok ? "saved" : "failed"); });
  }
  async function askRewrite() {
    if (!prep!.id || !channel) return;
    const id = prep!.id as string, ch = channel, variant = current.id, key = revKeyRef.current, rev = revRef.current;
    const token = ++rewriteToken.current;
    setRewrite({ busy: true, channel: ch, variant, key });
    const r = await post<{ subject?: string; text: string; channel?: string }>("/api/ai/prep/rewrite", { id, channel: ch, text });
    // The answer is for this draft, channel, variant and text revision only. If any of them moved on, it is dropped and the newer text is left alone.
    if (token !== rewriteToken.current || prepIdRef.current !== id || channelRef.current !== ch || activeRef.current !== variant || revRef.current !== rev || revKeyRef.current !== key) return;
    if (r.ok && r.data?.channel && r.data.channel !== ch) return setRewrite(null);
    if (!r.ok || !r.data?.text) return setRewrite({ busy: false, channel: ch, variant, key, error: `${r.error ?? "Could not rewrite this just now."} Your draft is unchanged.`.replace("Your draft is unchanged. Your draft is unchanged.", "Your draft is unchanged.") });
    setRewrite({ busy: false, channel: ch, variant, key, proposal: { subject: r.data.subject ?? "", text: r.data.text } });
  }
  function useRewrite() {
    if (!rewrite?.proposal || !current) return;
    if (rewrite.key !== revKeyRef.current || rewrite.channel !== channel || rewrite.variant !== current.id) return setRewrite(null); // stale: never applied
    const next = rewrite.channel === "email" ? joinEmail(rewrite.proposal.subject, rewrite.proposal.text) : rewrite.proposal.text;
    typedSeq.current = nextSaveSeq(); setTexts((t) => ({ ...t, [current.id]: next })); setCopied(false); setCopyFailed(false); setRewrite(null);
    bump("edited"); void record("edited", { finalText: next });
  }
  // Marking work as sent also schedules the follow-up, so "did it work?" comes back on its own. Shown on Today when due.
  async function markDone() {
    const saved = await record("sent");
    if (!saved.ok) { setNote(prep!.id ? "Could not save that. Tap it again to retry." : "This draft is not stored, so it cannot be marked sent here."); return; }
    bump("sent");
    const plan = kind ? FOLLOW_UP[kind] : undefined;
    if (!plan || !projectId) return;
    const r = await post("/api/today/loops", { task_text: task.slice(0, 480), measure: plan.measure, choice: plan.choice, projectId });
    if (r.ok) setFollowUp(`Follow-up set for ${plan.when}. It will show at the top of Today when it's due.`);
  }
  async function setOutcome(id: string) { setPrep((p) => (p ? { ...p, outcome: id } : p)); await record("outcome", { outcome: id, finalText: undefined, originalText: undefined }); }
  async function fix() {
    setBusy("fix"); setNote("");
    const r = await post<{ diagnosis: Diagnosis }>("/api/ai/prep/correct", prep!.id ? { id: prep!.id, text } : { text, kind: prep!.kind, platform: prep!.prepared.platform ?? "other" });
    setBusy("");
    if (!r.ok || !r.data) return setNote(r.error ?? "Could not review this draft.");
    setDiag(r.data.diagnosis);
  }
  function addRevision(i: number) {
    const rev = diag?.revisions[i]; if (!rev) return;
    const id = `r${extra.length + 1}`;
    setExtra((e) => [...e, { id, label: rev.approach[0].toUpperCase() + rev.approach.slice(1), text: rev.text, why: rev.why }]);
    setTexts((t) => ({ ...t, [id]: rev.text })); setOrigin((o) => ({ ...o, [id]: rev.text })); setActive(id);
  }

  async function askReply(mode: "reply" | "followup") {
    setAssistBusy(true); setNote("");
    const r = await post<{ assist: ReplyAssist; outcome: string | null }>("/api/ai/prep/reply", { ...(prep!.id ? { id: prep!.id } : { mine: text, platform: prep!.prepared.platform ?? "other" }), mode, theirReply: mode === "reply" ? theirReply : undefined });
    setAssistBusy(false);
    if (!r.ok || !r.data) return setNote(r.error ?? "Could not draft that just now.");
    setAssist(r.data.assist); setAssistText(r.data.assist.reply); setAssistMode(mode);
    if (r.data.outcome) setPrep((p) => (p ? { ...p, outcome: r.data!.outcome } : p));
  }
  async function saveVideo() {
    if (!prep!.id) return setNote(saveDetail ? `Not saved: ${saveDetail}. Run supabase/migrations/20261020000000_prepared_work.sql.` : "This needs the prepared_work table. Run supabase/migrations/20261020000000_prepared_work.sql.");
    setVideoBusy(true); setNote("");
    const r = await post<{ recorded: NonNullable<Prep["prepared"]["recorded"]> }>("/api/ai/prep/link", { id: prep!.id, url: videoUrl });
    setVideoBusy(false);
    if (!r.ok || !r.data) return setNote(r.error ?? "Could not save that link.");
    setPrep((p) => (p ? { ...p, status: "sent", prepared: { ...p.prepared, recorded: r.data!.recorded } } : p)); setVideoUrl("");
  }
  async function readNotes() {
    if (!prep!.id) return setNote(saveDetail ? `Not saved: ${saveDetail}. Run supabase/migrations/20261020000000_prepared_work.sql.` : "This needs the prepared_work table. Run supabase/migrations/20261020000000_prepared_work.sql.");
    setNotesBusy(true); setNote("");
    const r = await post<{ read: NotesRead }>("/api/ai/prep/notes", { id: prep!.id, notes });
    setNotesBusy(false);
    if (!r.ok || !r.data) return setNote(r.error ?? "Could not read those notes.");
    setNotesRead(r.data.read);
  }
  const platform = (["linkedin", "x", "reddit", "hn"].includes(prep.prepared.platform ?? "") ? prep.prepared.platform : "other") as Platform;
  const checks = (kind === "outreach" || kind === "post") && text.trim()
    ? [
        ...claimChecks(text, `${task} ${firstStep ?? ""}`),
        ...(kind === "outreach" && text.trim().split(/\s+/).length > 90 ? [{ key: "len", label: "Long for a first message", detail: `${text.trim().split(/\s+/).length} words. Short first messages get more replies.` }] : []),
        ...observe(analyseText(text, platform), platform).filter((o) => o.status === "watch" && !(kind === "outreach" && (o.key === "specificity" || o.key === "opening-length"))).map((o) => ({ key: o.key, label: o.label, detail: o.detail })),
      ].slice(0, 4)
    : [];

  const sections = prep.prepared.sections;
  const canFix = (kind === "outreach" || kind === "post") && Boolean(text.trim());

  return (
    <div style={box}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "grid", gap: 6 }}>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>Prepared for you</div>
          <div style={{ fontSize: "var(--text-base)", fontWeight: 600, color: "var(--bm-text)" }}>{meta.headline}</div>
          {hasChannel(kind) && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <ChannelPill channel={channel} onChoose={chooseChannel} />
              <span style={muted} role="status" aria-live="polite">
                {channelSave === "saving" ? "Saving channel…" : channelSave === "failed" ? "Channel not saved. It is selected on this page only. Choose it again to retry." : channelSave === "unstored" ? "Channel not saved: this draft is not stored." : !channel ? "Where will you send this? You decide when." : ""}
              </span>
            </div>
          )}
        </div>
        <button type="button" onClick={async () => { setBusy("redo"); await load(true); setBusy(""); }} disabled={busy !== ""} style={{ ...btn(), border: "none", color: "var(--bm-text3)" }}>{busy === "redo" ? "Redoing…" : "Redo"}</button>
      </div>
      {prep.prepared.summary && <p style={muted}>{prep.prepared.summary}</p>}
      {prep.prepared.degraded && <p role="status" style={{ ...muted, color: "var(--bm-text2)" }}>The full draft could not be written this time. This is a starting structure from your task. Tap Redo to try again.</p>}
      {redoNote && <p role="status" style={{ ...muted, color: "var(--bm-text2)" }}>{redoNote}</p>}
      {kind && <p style={muted}>{capabilityLine(kind)}</p>}

      {prep.prepared.facts.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8 }}>
          {prep.prepared.facts.map((f) => (
            <div key={f.label} style={{ border: "1px solid var(--bm-border)", borderRadius: 8, padding: "8px 10px" }}>
              <div style={{ fontSize: 11, color: "var(--bm-text3)" }}>{f.label}</div>
              <div style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--bm-text)" }}>{f.value}</div>
            </div>
          ))}
        </div>
      )}

      {variants.length > 0 && current && (
        <div style={{ display: "grid", gap: 8 }}>
          {variants.length > 1 && (
            <div role="tablist" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {variants.map((v) => <button key={v.id} role="tab" aria-selected={v.id === current.id} type="button" onClick={() => setActive(v.id)} style={btn(false, v.id === current.id)}>{v.label}</button>)}
            </div>
          )}
          {channel === "email" && (
            <input value={splitEmail(text).subject} aria-label="Email subject" placeholder="Subject" autoComplete="off" className="bm-ch-fade" key={`s-${channel}`}
              onChange={(e) => { typedSeq.current = nextSaveSeq(); setCopied(false); setCopyFailed(false); setTexts((t) => ({ ...t, [current.id]: joinEmail(e.target.value, splitEmail(text).body) })); }}
              onBlur={() => { if (text.trim() && text !== origin[current.id]) { bump("edited"); void record("edited"); } }}
              style={{ width: "100%", boxSizing: "border-box", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: 8, padding: "8px 12px", color: "var(--bm-text)", fontFamily: "inherit", fontSize: "var(--text-sm)", fontWeight: 600 }} />
          )}
          <textarea
            ref={editor} className="bm-ch-fade" key={`t-${channel ?? "none"}`}
            value={channel === "email" ? splitEmail(text).body : text} aria-label={channel === "email" ? "Email body" : `${current.label} draft`}
            onChange={(e) => { typedSeq.current = nextSaveSeq(); setCopied(false); setCopyFailed(false); const v = e.target.value; setTexts((t) => ({ ...t, [current.id]: channel === "email" ? joinEmail(splitEmail(text).subject, v) : v })); }}
            onBlur={() => { if (text.trim() && text !== origin[current.id]) { bump("edited"); void record("edited"); } }}
            rows={Math.min(14, Math.max(4, Math.ceil(text.length / 70) + text.split("\n").length))}
            style={{ width: "100%", boxSizing: "border-box", resize: "vertical", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: "var(--mood-radius, 10px)", padding: "10px 12px", color: "var(--bm-text)", fontFamily: "inherit", fontSize: "var(--text-sm)", lineHeight: "var(--leading-relaxed)" }}
          />
          <p style={muted} aria-live="polite">
            {!prep.id ? "Not stored: edits stay on this page only." : saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved." : saveState === "failed" ? "Not saved. Your edit is still here. Click out of the box to try again." : ""}
          </p>
          {current.why && <p style={muted}>{current.why}</p>}
          {(kind === "outreach" || kind === "post") && text.trim() && (
            <div style={{ display: "grid", gap: 2 }} aria-live="polite">
              {checks.length === 0
                ? <p style={muted}>Checks: nothing to flag in this draft.</p>
                : checks.map((c) => <p key={c.key} style={muted}><strong style={{ color: "var(--bm-text2)", fontWeight: 600 }}>{c.label}.</strong> {c.detail}</p>)}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" onClick={copy} style={btn(Boolean(channel))}>{copied ? "Copied" : channel ? CHANNEL_META[channel].copy : "Copy"}</button>
            {hasChannel(kind) && channel && prep.id && <button type="button" onClick={askRewrite} disabled={rewrite?.busy || !text.trim()} style={btn()}>{rewrite?.busy ? "Rewriting…" : `Rewrite for ${CHANNEL_META[channel].label}`}</button>}
            {onUseDraft && kind === "outreach" && <button type="button" onClick={() => { onUseDraft(text); bump("used"); void record("used"); }} style={btn()}>Use in the box below</button>}
            {canFix && <button type="button" onClick={fix} disabled={busy !== ""} style={btn()}>{busy === "fix" ? "Reviewing…" : "Fix it"}</button>}
            {meta.doneVerb && !done && <button type="button" onClick={markDone} style={btn(true)}>{meta.doneVerb}</button>}
            {done && <span style={{ ...muted, color: "var(--bm-text2)" }}>Recorded.{followUp ? ` ${followUp}` : ""}</span>}
          </div>
          <p style={muted} role="status" aria-live="polite">
            {copied ? `Copied. Nothing was sent. You decide when and where.` : copyFailed ? "Could not copy automatically. The draft is selected, so copy it yourself." : ""}
          </p>
          {rewrite?.error && <p role="status" style={{ ...muted, color: "var(--bm-text2)" }}>{rewrite.error}</p>}
          {rewrite?.proposal && (
            <div style={{ border: "1px solid var(--bm-border2)", borderRadius: 10, padding: 10, display: "grid", gap: 8 }}>
              <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>Rewrite for {CHANNEL_META[rewrite.channel].label}. Your draft is not changed yet.</div>
              {rewrite.proposal.subject && <p style={{ margin: 0, fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--bm-text)" }}>Subject: {rewrite.proposal.subject}</p>}
              <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--bm-text)", lineHeight: "var(--leading-relaxed)", whiteSpace: "pre-wrap" }}>{rewrite.proposal.text}</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" onClick={useRewrite} style={btn(true)}>Use this rewrite</button>
                <button type="button" onClick={() => setRewrite(null)} style={btn()}>Keep my draft</button>
              </div>
            </div>
          )}
          {kind === "landing" && text.trim() && <PublishPage draft={text} task={task} projectId={projectId} />}
        </div>
      )}

      {!meta.doneVerb && !idea && kind !== "validation_kit" && <ResultNote task={task} projectId={projectId} />}

      {done && meta.outcomes && (
        <div style={{ display: "grid", gap: 6 }}>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>How did it go? BuildMind learns from this.</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {meta.outcomes.map((o) => <button key={o.id} type="button" onClick={() => setOutcome(o.id)} style={btn(false, prep.outcome === o.id)}>{o.label}</button>)}
          </div>
        </div>
      )}

      {done && kind === "outreach" && (
        <div style={{ display: "grid", gap: 8, borderTop: "1px solid var(--bm-border)", paddingTop: "var(--space-3)" }}>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>Did they answer?</div>
          <textarea value={theirReply} onChange={(e) => setTheirReply(e.target.value)} rows={3} placeholder="Paste what they wrote and BuildMind drafts your reply" aria-label="Their reply"
            style={{ width: "100%", boxSizing: "border-box", resize: "vertical", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: "var(--mood-radius, 10px)", padding: "8px 10px", color: "var(--bm-text)", fontFamily: "inherit", fontSize: "var(--text-sm)" }} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" style={btn(true)} disabled={assistBusy || theirReply.trim().length < 5} onClick={() => askReply("reply")}>{assistBusy && assistMode !== "followup" ? "Reading…" : "Draft my reply"}</button>
            <button type="button" style={btn()} disabled={assistBusy} onClick={() => askReply("followup")}>No answer yet: draft a follow-up</button>
          </div>
          {assist && (
            <div style={{ display: "grid", gap: 6 }}>
              {assistMode === "reply" && assist.summary && <p style={{ ...muted, color: "var(--bm-text2)" }}>{assist.read !== "unclear" ? `${assist.read[0].toUpperCase()}${assist.read.slice(1)}. ` : ""}{assist.summary}</p>}
              {assist.quote && <p style={{ ...muted, borderLeft: "2px solid var(--bm-border2)", paddingLeft: 8 }}>&ldquo;{assist.quote}&rdquo;</p>}
              {assist.reply && (
                <>
                  <textarea value={assistText} onChange={(e) => setAssistText(e.target.value)} rows={4} aria-label="Draft reply"
                    style={{ width: "100%", boxSizing: "border-box", resize: "vertical", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: "var(--mood-radius, 10px)", padding: "10px 12px", color: "var(--bm-text)", fontFamily: "inherit", fontSize: "var(--text-sm)", lineHeight: "var(--leading-relaxed)" }} />
                  <div><button type="button" style={btn()} onClick={() => { void navigator.clipboard?.writeText(assistText).catch(() => {}); }}>Copy</button></div>
                </>
              )}
              {assist.nextStep && <p style={muted}>Next: {assist.nextStep}</p>}
            </div>
          )}
        </div>
      )}

      {kind === "video_script" && (
        <div style={{ display: "grid", gap: 8, borderTop: "1px solid var(--bm-border)", paddingTop: "var(--space-3)" }}>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>Recorded it?</div>
          {prep.prepared.recorded ? (
            <p style={{ ...muted, color: "var(--bm-text2)" }}>Linked: <a href={prep.prepared.recorded.url} target="_blank" rel="noopener noreferrer nofollow" style={{ color: "var(--bm-text2)" }}>{prep.prepared.recorded.title} ↗</a>{prep.prepared.recorded.verified ? "" : " (could not be checked, it may be private)"}. Later posts and launch plans will know a demo exists.</p>
          ) : (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} placeholder="Paste your Loom or YouTube link" aria-label="Video link" autoComplete="off"
                style={{ flex: "1 1 220px", boxSizing: "border-box", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: 8, padding: "8px 10px", color: "var(--bm-text)", fontFamily: "inherit", fontSize: "var(--text-sm)" }} />
              <button type="button" style={btn(true)} disabled={videoBusy || videoUrl.trim().length < 10} onClick={saveVideo}>{videoBusy ? "Checking…" : "Save link"}</button>
            </div>
          )}
        </div>
      )}

      {diag && (
        <div style={{ display: "grid", gap: 8, borderTop: "1px solid var(--bm-border)", paddingTop: "var(--space-3)" }}>
          {diag.insight && <p style={{ ...muted, color: "var(--bm-text2)" }}>{diag.insight}</p>}
          {[...diag.weakening.slice(0, 3)].map((p, i) => (
            <div key={i} style={{ fontSize: "var(--text-sm)", color: "var(--bm-text2)", lineHeight: "var(--leading-normal)" }}>
              {p.point}{p.quote && <div style={{ ...muted, borderLeft: "2px solid var(--bm-border2)", paddingLeft: 8, marginTop: 3 }}>&ldquo;{p.quote}&rdquo;</div>}
            </div>
          ))}
          {diag.revisions.length > 0 && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {diag.revisions.map((r, i) => <button key={r.approach} type="button" onClick={() => addRevision(i)} style={btn()}>Try the {r.approach} version</button>)}
            </div>
          )}
          {!diag.ai && <p style={muted}>{diag.note}</p>}
        </div>
      )}
      {note && <p style={{ ...muted, color: "var(--bm-text2)" }}>{note}</p>}
      {unsaved && <p style={muted}>Not saved{saveDetail ? ` (${saveDetail})` : ""}. Drafting, fixing and replies still work, but results are not recorded until supabase/migrations/20261020000000_prepared_work.sql is run.</p>}

      {sections.map((s) => (
        <div key={s.heading} style={{ display: "grid", gap: 4, borderTop: "1px solid var(--bm-border)", paddingTop: "var(--space-3)" }}>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>{s.heading}</div>
          {s.body && <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--bm-text)", lineHeight: "var(--leading-relaxed)", whiteSpace: "pre-wrap" }}>{s.body}</p>}
          {s.bullets && <ul style={{ margin: 0, paddingLeft: 18, listStyleType: "disc" }}>{s.bullets.map((b, i) => <li key={i} style={{ fontSize: "var(--text-sm)", color: "var(--bm-text2)", lineHeight: "var(--leading-normal)", marginBottom: 3 }}>{b}</li>)}</ul>}
          {s.links && <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>{s.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer nofollow" style={{ fontSize: "var(--text-xs)", color: "var(--bm-text2)" }}>{l.title} ↗</a>)}</div>}
        </div>
      ))}

      {prep.prepared.needs.map((n) => (
        <div key={n.label} style={{ border: "1px solid var(--bm-border)", borderRadius: 8, padding: "8px 10px", display: "grid", gap: 6 }}>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text2)" }}>{n.label}</div>
          <p style={muted}>{n.why}</p>
          {n.connect === "search_console" && <div><a href="/api/integrations/search-console/connect?return=/today" style={{ ...btn(), textDecoration: "none", display: "inline-block" }}>Connect Search Console</a></div>}
          {n.connect && n.connect !== "search_console" && connectApp !== n.connect && <div><button type="button" style={btn()} onClick={() => setConnectApp(n.connect as KeyApp)}>Connect {n.connect === "stripe" ? "Stripe" : "GitHub"}</button></div>}
          {n.connect && n.connect !== "search_console" && connectApp === n.connect && <ConnectCard app={n.connect} onCancel={() => setConnectApp(null)} onConnected={async () => { setConnectApp(null); setBusy("redo"); await load(true); setBusy(""); }} />}
        </div>
      ))}

      {kind === "validation_kit" && (
        <div style={{ display: "grid", gap: 8, borderTop: "1px solid var(--bm-border)", paddingTop: "var(--space-3)" }}>
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--bm-text3)" }}>Log the interview (do this after you have run it)</div>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="Paste your notes. BuildMind pulls out themes with their exact words and separates what they did from what they said they would do." aria-label="Interview notes"
            style={{ width: "100%", boxSizing: "border-box", resize: "vertical", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: "var(--mood-radius, 10px)", padding: "8px 10px", color: "var(--bm-text)", fontFamily: "inherit", fontSize: "var(--text-sm)" }} />
          <div><button type="button" style={btn(true)} disabled={notesBusy || notes.trim().length < 40} onClick={readNotes}>{notesBusy ? "Reading…" : "Read my notes"}</button></div>
          {notesRead && (
            <div style={{ display: "grid", gap: 6 }}>
              <p style={{ ...muted, color: "var(--bm-text2)" }}>{notesRead.behaviourCount} of {notesRead.themes.length} quotes describe something they actually did{notesRead.opinionCount ? `; ${notesRead.opinionCount} are opinions or things they would do` : ""}.</p>
              {notesRead.themes.map((t) => (
                <div key={t.quote} style={{ fontSize: "var(--text-sm)", color: "var(--bm-text2)", lineHeight: "var(--leading-normal)" }}>
                  {t.theme} <span style={{ ...muted, display: "inline" }}>({t.behaviour ? "did" : "said"})</span>
                  <div style={{ ...muted, borderLeft: "2px solid var(--bm-border2)", paddingLeft: 8, marginTop: 3 }}>&ldquo;{t.quote}&rdquo;</div>
                </div>
              ))}
              {notesRead.surprise && <p style={muted}>Possibly unexpected: {notesRead.surprise}</p>}
              {notesRead.nextQuestion && <p style={muted}>Ask next: {notesRead.nextQuestion}</p>}
            </div>
          )}
        </div>
      )}

      {(prep.learned.length > 0 || (prep.performance && prep.performance.used > 0)) && (
        <p style={muted}>
          {prep.performance && prep.performance.used > 0 && `You have used ${prep.performance.used} of these drafts${prep.performance.responded ? `, ${prep.performance.responded} got a response` : ""}. `}
          {prep.learned.length > 0 && `Learned from your own edits and results: ${prep.learned.join(" ")}`}
        </p>
      )}
    </div>
  );
}
