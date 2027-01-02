"use client";
import MissionPreview from "./mission-preview/MissionPreview";
import MissionPilot from "./mission-preview/MissionPilot";
import VoiceSample from "./VoiceSample";
import React from "react";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ACTIVE_PROJECT_CHANGED_EVENT, setActiveProjectId, getActiveProjectId } from "@/lib/api";
import { useActiveProjectId } from "@/lib/queries";
import { catalog, SPEC_BY_ID, EXISTING, VISUALS, TOOLS, type CatalogEntry } from "@/lib/work/registry";
import { LiveVisual } from "@/components/visuals/LiveVisual";
import PreparedWork from "@/components/today/PreparedWork";
import Catalog from "./Catalog";
import "./discovery.css";
import { recommendedForTask } from "@/lib/work/recommend";
import ScreenshotReview from "./ScreenshotReview";
import { isChannel } from "@/lib/prep/channels";
import { currentTodayTask, workItemLabel } from "@/lib/work/todayMatch";
import BriefForm from "./BriefForm";
import InterviewStarter from "./InterviewStarter";
import { kindOfTask } from "@/lib/todayMission";
import ResultView, { type WorkItem } from "./ResultView";
import EvidenceDraftView from "./EvidenceDraftView";
import Library, { type LibraryRow } from "./Library";
import Link from "next/link";
import { api, btn, muted, WORK_CSS } from "./ui";

type Project = { name: string; targetUsers: string; problem: string; description: string; stage?: string } | null;
type View =
  | { name: "catalog" }
  | { name: "interview"; requestedProjectId?: string | null; fromToday?: boolean }
  | { name: "brief"; specId: string; given?: Record<string, string>; regenerateId?: string | null; regenerateProjectId?: string | null; expectedUpdatedAt?: string | null }
  | { name: "existing"; kind: string; task: string; missionKind?: string | null; firstStep?: string; fromToday?: boolean; prepId?: string; projectId?: string; channel?: string; todayLink?: boolean; instance?: string }
  | { name: "visual"; kind: "stress" | "pmf" | "market" | "investor" }
  | { name: "tool"; kind: "screenshot" }
  | { name: "result"; item: WorkItem; projectName?: string | null };

const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export default function WorkApp({ missionPreview = false, missionPilot = false, outcomePilotEnabled = false, surveyEvidenceEnabled = false, interviewSaveEnabled = false, ownerId }: { missionPreview?: boolean; missionPilot?: boolean; outcomePilotEnabled?: boolean; surveyEvidenceEnabled?: boolean; interviewSaveEnabled?: boolean; ownerId?: string | null } = {}) {
  const projectId = useActiveProjectId();
  const [tab, setTab] = React.useState<"new" | "library" | "missions">(missionPreview||missionPilot ? "missions" : "new");
  const [found, setFound] = React.useState<CatalogEntry>();
  // Keep the current search and return to its row after reading a saved item.
  const libraryOrigin = React.useRef<HTMLButtonElement | null>(null);
  const foundTitle = React.useRef<HTMLHeadingElement>(null);
  const [view, setView] = React.useState<View>({ name: "catalog" });
  const [rows, setRows] = React.useState<LibraryRow[]>([]);
  const [setup, setSetup] = React.useState(false);
  const [libraryState, setLibraryState] = React.useState<"loading" | "ready" | "error">("loading");
  const [project, setProject] = React.useState<Project>(null);
  const [projectScope, setProjectScope] = React.useState<string | null>(null);
  const scopedProject = projectScope === projectId ? project : null;
  const [busy, setBusy] = React.useState(false);
  const [ownerChanged, setOwnerChanged] = React.useState(false);
  const accountInvalidated = React.useRef(false);
  const accountBlocked = ownerId === null || ownerChanged;
  const [error, setError] = React.useState("");
  const [upgrade, setUpgrade] = React.useState(false);
  const entries = React.useMemo(() => catalog(), []);
  // Today's chosen action, so the recommendations can match it.
  // What the open plan reports about itself once loaded (undefined until then).
  const [loaded, setLoaded] = React.useState<{ id: string | null; day?: string; matchesToday?: boolean } | undefined>(undefined);
  React.useEffect(() => { setLoaded(undefined); }, [view.name === "existing" ? view.prepId ?? view.task : null]);
  // undefined until known; null when this project has no Today task for today.
  const [todayTask, setTodayTask] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => {
    setTodayTask(undefined);
    if (accountBlocked || accountInvalidated.current) return;
    let live = true;
    fetch("/api/user/behavior-state?keys=today_action_cache", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (live) setTodayTask(currentTodayTask(j?.values?.today_action_cache, projectId, localDay()));
      })
      .catch(() => { if (live) setTodayTask(null); });
    return () => { live = false; };
  }, [projectId, accountBlocked]);
  const recommended = React.useMemo(() => recommendedForTask(todayTask ?? null, scopedProject?.stage, rows.filter(r => r.project_id === projectId).map(r => r.kind), 1).flatMap((r) => {
    const entry = entries.find((e) => e.id === r.id);
    return entry ? [{ entry, reason: r.reason }] : [];
  }), [todayTask, scopedProject?.stage, rows, entries, projectId]);

  // Saved Work is not the active project. Invalidate an in-flight receipt when newer
  // navigation supersedes it, including A → B → A before the response arrives.
  const openVersion = React.useRef(0);
  const generateVersion = React.useRef(0);
  React.useEffect(() => {
    try {
      // Old account-global raw brief fields were never an authorized saved artifact.
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key?.startsWith("bm_work_last_")) localStorage.removeItem(key);
      }
    } catch { /* storage may be unavailable; never read these keys */ }
  }, []);

  React.useEffect(() => {
    let selected = getActiveProjectId();
    const invalidateOnProjectChange = () => {
      const next = getActiveProjectId();
      if (next === selected) return;
      selected = next;
      openVersion.current++;
      setView(v => v.name === "brief" || v.name === "interview" ? { name: "catalog" } : v);
    };
    window.addEventListener(ACTIVE_PROJECT_CHANGED_EVENT, invalidateOnProjectChange);
    window.addEventListener("storage", invalidateOnProjectChange);
    return () => {
      openVersion.current++;
      window.removeEventListener(ACTIVE_PROJECT_CHANGED_EVENT, invalidateOnProjectChange);
      window.removeEventListener("storage", invalidateOnProjectChange);
    };
  }, []);

  // Arriving from Today with the day's task: open its prepared work straight away.
  // router.push from the palette changes the query without remounting, so the effect runs on every change of it.
  const query = useSearchParams().toString();
  React.useEffect(() => {
    openVersion.current++;
    try {
      const p = new URLSearchParams(query);
      if (p.get("start") === "interview") {
        setView({ name: "interview", requestedProjectId: p.get("project"), fromToday: true });
        return;
      }
      const task = (p.get("task") ?? "").slice(0, 400);
      const prepId = /^[0-9a-f-]{36}$/i.test(p.get("prep") ?? "") ? (p.get("prep") as string) : undefined;
      const uuid = (v: string | null) => (/^[0-9a-f-]{36}$/i.test(v ?? "") ? (v as string) : undefined);
      if (task) setView({ name: "existing", kind: p.get("pk") ?? "", task, prepId, projectId: uuid(p.get("project")), todayLink: p.get("src") === "today", instance: (p.get("inst") ?? "").slice(0, 80) || undefined, channel: isChannel(p.get("ch")) ? (p.get("ch") as string) : undefined, missionKind: p.get("mk") || null, firstStep: p.get("step")?.slice(0, 400) || undefined, fromToday: true });
      // A link such as /work?open=visual:market opens that drawn view straight away.
      const openId = p.get("open") ?? "";
      const open = VISUALS.find((v) => v.id === openId);
      if (open && !task) setView({ name: "visual", kind: open.kind });
      // The command palette links to any catalog entry: /work?open=<id>
      const other = !open && !task ? catalog().find((c) => c.id === openId) : undefined;
      if (other) pickRef.current(other);
      // /work?item=<id> opens one saved item (used by the command palette).
      const itemId = p.get("item") ?? "";
      if (/^[0-9a-f-]{36}$/i.test(itemId) && !task && !open && !other) void openRef.current(itemId);
      // /work?kind=prospects opens that tool's brief straight away.
      const kind = p.get("kind") ?? "";
      if (kind && !task && !open && SPEC_BY_ID[kind]) setView({ name: "brief", specId: kind });
    } catch { /* no query string */ }
  }, [query]);

  const libraryRequest = React.useRef(0);
  React.useEffect(() => {
    if (!ownerId) return;
    const invalidate = () => {
      accountInvalidated.current = true;
      openVersion.current++; generateVersion.current++; libraryRequest.current++;
      setOwnerChanged(true); setRows([]); setProject(null); setProjectScope(null); setTodayTask(undefined);
      setView({ name: "catalog" }); setTab("new"); setBusy(false); setError(""); setUpgrade(false);
    };
    try {
      const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
        if (session?.user?.id !== ownerId) invalidate();
      });
      return () => subscription.unsubscribe();
    } catch { invalidate(); }
  }, [ownerId]);
  const load = React.useCallback(async () => {
    const generation = ++libraryRequest.current;
    setProject(null);
    setLibraryState("loading");
    if (accountBlocked || accountInvalidated.current) return;
    const q = projectId ? `?projectId=${projectId}` : "";
    const r = await api<{ setup?: boolean; items?: LibraryRow[]; project?: Project }>(`/api/work/items${q}`);
    if (generation !== libraryRequest.current || getActiveProjectId() !== projectId) return;
    if (r.ok && Array.isArray(r.data?.items)) { setRows(r.data.items); setSetup(!!r.data.setup); setProject(r.data.project ?? null); setProjectScope(projectId); setLibraryState("ready"); }
    else setLibraryState("error");
  }, [projectId, accountBlocked]);
  React.useEffect(() => { void load(); return () => { libraryRequest.current++; }; }, [load]);

  const pickRef = React.useRef<(e: CatalogEntry) => void>(() => {});
  const openRef = React.useRef<(id: string) => Promise<void>>(async () => {});
  function pick(e: CatalogEntry) {
    openVersion.current++;
    setError("");
    if (e.source === "tool") {
      const t = TOOLS.find((y) => y.id === e.id);
      if (t) setView({ name: "tool", kind: t.kind });
    } else if (e.source === "visual") {
      const v = VISUALS.find((y) => y.id === e.id);
      if (v) setView({ name: "visual", kind: v.kind });
    } else if (e.source === "existing") {
      const kind = e.id.replace("existing:", "");
      const x = EXISTING.find((y) => y.kind === kind);
      if (x) setView({ name: "existing", kind, task: x.task });
    } else setView({ name: "brief", specId: e.id });
  }
  pickRef.current = pick;
  openRef.current = (id) => openItem(id);
  async function openItem(id: string, row?: LibraryRow) {
    if (accountBlocked || accountInvalidated.current) return;
    const version = ++openVersion.current;
    const selected = getActiveProjectId();
    setError("");
    if (row?.source === "prep") {
      if (!row.task) {
        setError("This older plan is missing its original task. Choose a new tool to start again.");
        return;
      }
      if (!window.confirm("Opening this older plan may switch projects, prepare it again and use your AI allowance. Continue?")) return;
      if (row.project_id && row.project_id !== selected) setActiveProjectId(row.project_id);
      setView({ name: "existing", kind: row.kind, task: row.task, projectId: row.project_id ?? undefined, prepId: id.replace(/^prep:/, "") }); return;
    }
    const r = await api<{ item: WorkItem; projectName?: string | null }>(`/api/work/items?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (openVersion.current !== version || getActiveProjectId() !== selected) return;
    if (!r.ok || r.data?.item?.id?.toLowerCase() !== id.toLowerCase()) { setError(r.error ?? "Could not open that."); return; }
    const { item, projectName } = r.data;
    if (item.kind !== "evidence_test" && !SPEC_BY_ID[item.kind]) {
      setError("This saved format is unavailable. Choose another item.");
      return;
    }
    // The same private artifact opens from a receipt or the all-project Library.
    // Opening an evidence draft does not switch the founder's current project.
    if (item.kind !== "evidence_test" && row && item.project_id && item.project_id !== selected) setActiveProjectId(item.project_id);
    setView({ name: "result", item, projectName });
  }
  async function generate(specId: string, values: Record<string, string>, regenerateId?: string | null, regenerateProjectId?: string | null, expectedUpdatedAt?: string | null) {
    if (accountBlocked || accountInvalidated.current) return false;
    const selected = getActiveProjectId();
    if (!selected || selected !== projectId) { setError("Choose the project to prepare work for."); return false; }
    if (regenerateId && regenerateProjectId !== selected) { setError("Switch to the saved draft's project before regenerating."); return false; }
    if (regenerateId && !expectedUpdatedAt) { setError("Reopen the saved draft before regenerating."); return false; }
    const version = ++openVersion.current;
    const generation = ++generateVersion.current;
    setBusy(true); setError(""); setUpgrade(false);
    const r = await api<{ item: WorkItem }>("/api/work/generate", { method: "POST", body: JSON.stringify({ kind: specId, inputs: values, projectId: selected, regenerateId: regenerateId ?? undefined, expectedUpdatedAt: regenerateId ? expectedUpdatedAt : undefined }) });
    if (generation === generateVersion.current) setBusy(false);
    if (version !== openVersion.current || getActiveProjectId() !== selected) return false;
    if (!r.ok || !r.data?.item) { setError(r.error ?? "Could not prepare this. Please try again."); setUpgrade(Boolean(r.upgrade)); return false; }
    const it = r.data.item;
    if (it.project_id !== selected || it.kind !== specId || (regenerateId && it.id !== regenerateId)) {
      setError("The returned draft did not match this project. Reopen your library before trying again.");
      return false;
    }
    setView({ name: "result", item: { ...it, edits: it.edits ?? {}, status: it.status ?? "draft", note: it.note ?? null } });
    void load();
    return true;
  }

  const back = () => {
    openVersion.current++;
    if ((view.name === "existing" || view.name === "interview") && view.fromToday) { try { window.history.replaceState(null, "", "/work"); } catch { /* ignore */ } }
    setView({ name: "catalog" }); setError(""); void load();
    const origin = libraryOrigin.current;
    libraryOrigin.current = null;
    if (origin) requestAnimationFrame(() => {
      if (origin.isConnected && !origin.closest("[hidden]")) origin.focus();
    });
  };

  if (accountBlocked) return <div role="status" style={{ ...muted, padding: 24 }}>Your account session changed or could not be verified. Reload Work to continue.</div>;
  const home = view.name === "catalog";
  const interview = (
    <button type="button" className="wk-hero wd-interview" style={{width:"100%",textAlign:"left",fontFamily:"inherit",cursor:"pointer"}} onClick={()=>{openVersion.current++;setError("");setView({name:"interview"});}}>
          <span style={{display:"block",fontSize:13,fontWeight:600,color:"var(--bm-text2)",marginBottom:4}}>Interactive workspace · Free</span>
          <span style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,fontFamily:"'Syne', sans-serif",fontSize:18,fontWeight:700,color:"var(--bm-text)"}}>Start a customer interview <span aria-hidden="true" className="wk-go">›</span></span>
          <span style={{display:"block",...muted,fontSize:13.5,marginTop:4}}>Use six private questions to uncover what someone actually tried. No AI generation.</span>
        </button>
  );
  return (
    <div style={{ maxWidth: home ? 1240 : 760, gridTemplateColumns: "minmax(0,1fr)", margin: "0 auto", padding: home ? "4px 2px 64px" : "24px 16px 72px", display: "grid", gap: 20 }}>
      <style>{WORK_CSS}</style>
      {home && (
        <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ fontFamily: "'Syne', sans-serif", fontSize: 30, fontWeight: 800, letterSpacing: "-0.02em", color: "var(--bm-text)", margin: 0 }}>Work</h1>
            <p style={{ ...muted, fontSize: 14, marginTop: 4 }}>{tab === "missions" ? (missionPilot&&!missionPreview?"Isolated test-only mission · Server status, no outreach, spend or real outcomes.":"Interactive preview · Fictional data only. Edits reset on reload or project change.") : tab === "library" ? "Reopen a draft or check a result you recorded." : "Choose one thing to work on. You decide what to share."}</p>
          </div>
          <div role="tablist" aria-label="Work views" className={missionPreview||missionPilot ? "wk-tabs mi-tabs" : "wk-tabs"}
            onKeyDown={e => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
              const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
              const index = tabs.indexOf(e.target as HTMLButtonElement);
              const next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 :
                (index + (e.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length;
              e.preventDefault();
              tabs[next].focus();
              tabs[next].click();
            }}>
            {(missionPreview||missionPilot) && <button role="tab" aria-selected={tab === "missions"} type="button" className="wk-tab"
              onClick={() => { openVersion.current++; setFound(undefined); setError(""); setTab("missions"); }}>Missions</button>}
            <button role="tab" aria-selected={tab === "new"} type="button" className="wk-tab" onClick={() => { openVersion.current++; setError(""); setTab("new"); }}>New</button>
            <button role="tab" aria-selected={tab === "library"} type="button" className="wk-tab" onClick={() => { openVersion.current++; setError(""); setTab("library"); }}>Library{rows.length ? ` ${rows.length}` : ""}</button>
          </div>
        </header>
      )}
      {error && (home || view.name === "result") && <p role="alert" style={{ ...muted, color: "var(--bm-red)" }}>{error}</p>}

      {missionPreview && ownerId && (
        <div hidden={!home || tab !== "missions"}>
          <MissionPreview key={projectId ?? "unselected"} entries={entries} onFind={entry => {
            openVersion.current++;
            setFound(entry);
            setTab("new");
            requestAnimationFrame(() => foundTitle.current?.focus());
          }} />
        </div>
      )}
      {missionPilot && !missionPreview && ownerId && (
        <div hidden={!home || tab !== "missions"}>
          <MissionPilot key={ownerId+":"+(projectId??"unselected")} ownerId={ownerId} projectId={projectId} projectName={scopedProject?.name} entries={entries} onFind={entry => {
            openVersion.current++; setFound(entry); setTab("new"); requestAnimationFrame(()=>foundTitle.current?.focus());
          }} />
        </div>
      )}
      {home && tab === "new" && found && (
        <section className="wk-card">
          <h2 tabIndex={-1} ref={foundTitle} style={{ margin: 0, fontSize: 18 }}>Manual tool</h2>
          <p style={muted}>Leaving the sample opens the existing tool. Normal project and usage limits apply.</p>
          <button className="wk-btn" type="button" style={btn()} onClick={() => { setFound(undefined); pick(found); }}>{found.label}</button>
          <button className="wk-btn" type="button" style={btn()} onClick={() => setFound(undefined)}>Show all tools</button>
        </section>
      )}
      {home && tab === "new" && !found && (
        <Catalog entries={entries} onPick={pick}
          recommended={scopedProject && todayTask !== undefined ? recommended : []}
          projectName={scopedProject?.name}
          loading={libraryState === "loading"}
          unavailable={libraryState === "error"}
          onRetry={() => void load()}
          interview={interview}
          recent={rows.slice(0, 3)} onOpenItem={row => void openItem(row.id, row)}
          extras={<><Link href="/work/conversations" className="wk-row">Track customer conversations <span aria-hidden>→</span></Link><VoiceSample /></>} />
      )}
      {tab === "library" && <div hidden={!home}>
        <Library rows={rows} setup={setup} state={libraryState} onRetry={() => void load()} onOpen={(id, row, origin) => { libraryOrigin.current = origin; void openItem(id, row); }} />
        {libraryState === "ready" && !setup && !rows.length && <div style={{marginTop: 16}}>{interview}</div>}
      </div>}

      {view.name === "interview" && (
        projectId && (!view.requestedProjectId || view.requestedProjectId === projectId) && scopedProject?.name
          ? <InterviewStarter key={projectId} projectId={projectId} project={scopedProject} taskHint={todayTask && kindOfTask(todayTask)==="interview" ? todayTask : null} evidenceEnabled={surveyEvidenceEnabled} saveEnabled={interviewSaveEnabled} onBack={back}/>
          : <div className="wk-card"><button type="button" className="wk-btn" style={{...btn(),width:"fit-content"}} onClick={back}>Back to Work</button>
            <p role="status" style={muted}>{!projectId || (view.requestedProjectId && view.requestedProjectId !== projectId) ? "Select the intended project before starting this interview." : libraryState === "loading" ? "Checking your selected project…" : "Could not read the selected project's details. Retry before opening the guide."}</p>
            {projectId && (!view.requestedProjectId || view.requestedProjectId === projectId) && libraryState !== "loading" && <button type="button" className="wk-btn" style={btn()} onClick={()=>void load()}>Retry</button>}
          </div>
      )}
      {view.name === "brief" && SPEC_BY_ID[view.specId] && (
        <BriefForm key={JSON.stringify([projectId,view.specId,view.regenerateId])} spec={SPEC_BY_ID[view.specId]} project={scopedProject} given={view.given} busy={busy} error={error}
          onSubmit={(v) => void generate(view.specId, v, view.regenerateId, view.regenerateProjectId, view.expectedUpdatedAt)} onBack={back} />
      )}
      {view.name === "brief" && upgrade && <Link href="/upgrade" style={{ ...btn(true), textDecoration: "none", display: "inline-flex", alignItems: "center", width: "fit-content" }}>See Builder</Link>}
      {view.name === "existing" && (
        <div className="wk-fade" style={{ display: "grid", gap: 14 }}>
          <div><button type="button" className="wk-btn" onClick={back} style={btn()}>{view.fromToday ? "Back to Work" : "Back"}</button></div>
          {view.fromToday && loaded !== undefined && (workItemLabel(loaded.matchesToday) === "Today's task"
            ? <Link href="/today" style={{ ...muted, fontSize: 13, width: "fit-content" }}>Today's task: {view.task}</Link>
            : <span style={{ ...muted, fontSize: 13 }}>Saved plan, prepared earlier: {view.task}</span>)}
          <PreparedWork key={`${view.projectId ?? projectId ?? ""}|${view.prepId ?? view.task}`} task={view.task} missionKind={view.missionKind ?? null} prepId={view.prepId} kindHint={view.kind || undefined} firstStep={view.firstStep} projectId={view.projectId ?? projectId} lockProject={Boolean(view.projectId)} fromToday={Boolean(view.todayLink && view.projectId)} todayInstance={view.instance} channelHint={view.channel} onLoaded={setLoaded} />
        </div>
      )}
      {view.name === "tool" && view.kind === "screenshot" && <ScreenshotReview onBack={back} />}
      {view.name === "visual" && (
        <div className="wk-fade" style={{ display: "grid", gap: 14 }}>
          <div><button type="button" className="wk-btn" onClick={back} style={btn()}>Back</button></div>
          <LiveVisual kind={view.kind} projectId={projectId} />
          {!projectId && <p style={muted}>Open a project to see this.</p>}
        </div>
      )}
      {view.name === "result" && view.item.kind === "evidence_test" && (
        <EvidenceDraftView key={view.item.id} title={view.item.payload.title} text={view.item.payload.variants[0]?.text ?? ""}
          projectName={view.projectName ?? null} projectLinked={Boolean(view.item.project_id)}
          evidence={(view.item.payload as typeof view.item.payload & { evidence?: { status: string; sourceDate: string | null } }).evidence}
          outcomeScope={outcomePilotEnabled && projectId && view.item.project_id === projectId && view.item.id
            ? { workId: view.item.id, projectId } : undefined}
          onBack={() => { window.history.replaceState(null, "", "/work"); back(); }} />
      )}
      {view.name === "result" && SPEC_BY_ID[view.item.kind] && (
        <ResultView item={view.item} spec={SPEC_BY_ID[view.item.kind]} regenerating={busy}
          surveyEvidenceEnabled={surveyEvidenceEnabled && !!projectId && view.item.project_id === projectId && !!view.item.id}
          onRegenerate={() => void generate(view.item.kind, view.item.inputs, view.item.id, view.item.project_id, view.item.updated_at)}
          onEditBrief={() => { openVersion.current++; setError(""); setView({ name: "brief", specId: view.item.kind, given: view.item.inputs, regenerateId: view.item.id, regenerateProjectId: view.item.project_id, expectedUpdatedAt: view.item.updated_at }); }}
          onBack={back} onDeleted={back} />
      )}
    </div>
  );
}
