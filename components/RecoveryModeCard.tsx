"use client";
/**
 * RecoveryModeCard — NEW IN V4 (Playbook §4.2)
 * Shown in /today when Recovery Mode is active (3+ days of momentum decay).
 * Pure UI wrapper — all logic lives in lib/recoveryMode.ts + /api/recovery-mode
 */
import { motion } from "framer-motion";
import { useState, useEffect } from "react";
import { AIErrorBoundary } from "./AIErrorBoundary";
import { sanitizeOutput } from "@/lib/sanitizeOutput";

export interface ResetMission {
  task: string;
  rationale: string;
  estimatedMinutes: number;
}

export interface RiskRecoveryMission {
  title: string;
  contextParagraph: string;
  requiredSteps: string[];
  churnProbability: number;
  burnAtRisk: number;
  evidence: { label: string; createdAt: string }[];
}

interface Props {
  projectId: string;
  offerInactivityRecovery?: boolean;
  onComplete?: (newScore: number) => void;
  onDismiss?: () => void;
}

function RecoveryModeCardInner({ projectId, offerInactivityRecovery=false, onComplete, onDismiss }: Props) {
  const [mission, setMission] = useState<ResetMission | null>(null);
  const [riskMission, setRiskMission] = useState<RiskRecoveryMission | null>(null);
  const [trigger, setTrigger] = useState<"inactivity" | "risk" | null>(null);
  const [missionId,setMissionId]=useState<string|null>(null);
  const [loading, setLoading] = useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [evidence,setEvidence]=useState("");
  const [done,setDone]=useState(false);
  const [delta,setDelta]=useState(0);
  const [daysInactive, setDaysInactive] = useState(3);
  const [retry,setRetry]=useState(0);
  const acceptReceipt=(data:any)=>{
    if(data?.projectId!==projectId || typeof data?.missionId!=="string") return false;
    setTrigger(data.recoveryTrigger);
    setMissionId(data.missionId);
    setMission(data.resetMission??null);
    setRiskMission(data.recoveryMission??null);
    setDaysInactive(data.daysInactive??3);
    return true;
  };
  useEffect(() => {
    let current=true;
    setLoading(true);setError("");
    (async()=>{
      try {
        const res=await fetch(`/api/recovery-mode?projectId=${encodeURIComponent(projectId)}`,{cache:"no-store"});
        if(!res.ok) throw new Error();
        const data=await res.json();
        if(current && data.recoveryActive && !acceptReceipt(data)) throw new Error();
      }catch{if(current)setError("Couldn't load this recovery. Please retry.");}
      finally{if(current)setLoading(false);}
    })();
    return()=>{current=false;};
  },[projectId,retry]);
  const start=async()=>{
    if(saving)return;
    setSaving(true);setError("");
    try{
      const res=await fetch("/api/recovery-mode",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({projectId,trigger:"inactivity"})});
      if(!res.ok||!acceptReceipt(await res.json())) throw new Error();
    }catch{setError("Couldn't start this recovery. Try again or return to Today.");}
    finally{setSaving(false);}
  };
  const finish=async(outcome:"completed"|"partial"|"blocked"|"dismissed")=>{
    if(!missionId||saving||(outcome==="completed"&&!evidence.trim()))return;
    setSaving(true);setError("");
    try{
      const res=await fetch("/api/recovery-mode",{method:"PATCH",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({projectId,missionId,outcome,evidence:evidence.trim()})});
      if(!res.ok)throw new Error();
      const result=await res.json();
      if(result.missionId!==missionId||result.outcome!==outcome)throw new Error();
      if(outcome==="completed"){
        setDelta(result.momentumDelta);setDone(true);onComplete?.(result.momentumScore);
      }else onDismiss?.();
    }catch{setError("Outcome not confirmed. Keep this evidence and retry.");}
    finally{setSaving(false);}
  };
  const evidenceControls=(
    <div style={{marginBottom:14}}>
      <label htmlFor="recovery-evidence" style={{display:"block",fontSize:13,color:"var(--bm-text2)",marginBottom:6}}>What did you actually do? (required to mark completed)</label>
      <textarea id="recovery-evidence" value={evidence} onChange={e=>setEvidence(e.target.value)} maxLength={500}
        rows={3} placeholder="One short note, without customer names or contact details" style={{width:"100%",padding:10,borderRadius:8,border:"1px solid var(--bm-border2)",background:"var(--bm-bg)",color:"var(--bm-text)",font:"inherit"}} />
      {error&&<p role="alert" style={{color:"var(--bm-red)",fontSize:13}}>{error}</p>}
    </div>
  );
  const otherOutcomes=(
    <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:10}}>
      {([{outcome:"partial",label:"Partly done"},{outcome:"blocked",label:"Blocked"},{outcome:"dismissed",label:"Dismiss"}] as const).map(({outcome,label})=>
        <button key={outcome} type="button" disabled={saving||!missionId} onClick={()=>finish(outcome)}
          style={{minHeight:44,padding:"10px 12px",borderRadius:8,border:"1px solid var(--bm-border2)",background:"transparent",color:"var(--bm-text2)",font:"inherit"}}>{label}</button>)}
    </div>
  );
  // ── Completion state — the product's most important emotional moment ─────────
  if (done) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: "spring", stiffness: 300, damping: 25 }}
        style={{
          background: "var(--bm-green-dim)",
          border: "1px solid rgba(16,185,129,0.25)",
          borderRadius: 16,
          padding: "28px 24px",
          marginBottom: 16,
          textAlign: "center",
        }}
      >
        <motion.div
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: 0.1, type: "spring", stiffness: 400 }}
          style={{ fontSize: 40, marginBottom: 12 }}
        >
          ✓
        </motion.div>
        <div style={{ fontSize: 18, fontWeight: 700, color: "var(--bm-text)", marginBottom: 6 }}>
          You broke the stall.
        </div>
        <div style={{ fontSize: 13, color: "var(--bm-text3)", lineHeight: 1.6, maxWidth: 280, margin: "0 auto" }}>
          That&apos;s the hardest part — starting again. Full mode resumes tomorrow.
          {delta > 0 ? `Momentum +${delta}.` : "No additional momentum credit."}
        </div>
      </motion.div>
    );
  }

  // ── Risk-triggered recovery — a churn mission built from the founder's
  // own logged signals (lib/riskSignals.ts), not a generated Reset Mission. ──
  if (trigger === "risk" && riskMission) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        style={{ marginBottom: 16 }}
      >
        <div style={{
          background: "var(--bm-red-dim, rgba(239,68,68,0.08))",
          border: "1px solid var(--bm-red-bd)",
          borderRadius: "14px 14px 0 0",
          padding: "16px 20px",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--bm-red)", marginBottom: 6, fontWeight: 700 }}>
            <span className="bm-status-dot" style={{ background: "var(--bm-red)", marginTop: 0 }} />
            Recovery mode active · Normal recommendations paused
          </div>
          <div style={{ fontSize: 15, color: "var(--bm-text)", fontWeight: 600, lineHeight: 1.4 }}>
            {sanitizeOutput(riskMission.title)}
          </div>
        </div>
        <div style={{
          background: "var(--bm-bg2)",
          border: "1px solid var(--bm-border)",
          borderTop: "none",
          borderRadius: "0 0 14px 14px",
          padding: "20px 20px",
        }}>
          <div style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--bm-text4)", marginBottom: 8, fontWeight: 700 }}>
            Context &amp; burn impact
          </div>
          <p style={{ fontSize: 13, color: "var(--bm-text2)", lineHeight: 1.6, marginBottom: 16 }}>
            {sanitizeOutput(riskMission.contextParagraph)}
          </p>

          <div style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--bm-text4)", marginBottom: 8, fontWeight: 700 }}>
            Required intervention steps
          </div>
          <ol style={{ margin: "0 0 20px", padding: 0, listStyle: "none" }}>
            {riskMission.requiredSteps.map((step, i) => (
              <li key={i} style={{ display: "flex", gap: 8, fontSize: 13, color: "var(--bm-text2)", marginBottom: 8, lineHeight: 1.5 }}>
                <span style={{ color: "var(--bm-text4)", fontFamily: "'DM Mono', monospace", fontSize: 12 }}>[{i + 1}]</span>
                {sanitizeOutput(step)}
              </li>
            ))}
          </ol>

          {riskMission.evidence.length > 0 && (
            <div style={{ marginBottom: 20, padding: "10px 12px", background: "var(--bm-bg3)", borderRadius: 8 }}>
              <div style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--bm-text4)", marginBottom: 6, fontWeight: 700 }}>
                Recovery evidence
              </div>
              {riskMission.evidence.map((e, i) => (
                <div key={i} style={{ fontSize: 12, color: "var(--bm-text3)", lineHeight: 1.7, fontFamily: "'DM Mono', monospace" }}>
                  {new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {sanitizeOutput(e.label)}
                </div>
              ))}
            </div>
          )}

          {evidenceControls}
          <button type="button" disabled={saving||!missionId||!evidence.trim()} onClick={()=>finish("completed")}
            style={{width:"100%",minHeight:48,borderRadius:12,border:"none",background:"var(--bm-accent)",color:"#000",fontWeight:700}}>
            {saving?"Saving…":"Confirm intervention steps completed"}
          </button>
          {otherOutcomes}
        </div>
      </motion.div>
    );
  }

  // ── Main recovery card ────────────────────────────────────────────────────────
  const inactiveLabel = daysInactive >= 7
    ? `${daysInactive} days without a check-in`
    : daysInactive === 1
    ? "Yesterday you went quiet"
    : `${daysInactive} days without a check-in`;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      style={{ marginBottom: 16 }}
    >
      {/* Emotional header — this is the product's signature moment */}
      <div style={{
        background: "var(--bm-accent-dim)",
        border: "1px solid rgba(240,180,41,0.22)",
        borderRadius: "14px 14px 0 0",
        padding: "16px 20px",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "#F0B429", marginBottom: 6, fontWeight: 700 }}>
          <span className="bm-status-dot" style={{ background: "#F0B429", marginTop: 0 }} />
          Recovery Mode · {inactiveLabel}
        </div>
        <div style={{ fontSize: 15, color: "var(--bm-text)", fontWeight: 600, lineHeight: 1.4, marginBottom: 6 }}>
          One small action can restart your work.
        </div>
        <div style={{ fontSize: 13, color: "var(--bm-text3)", lineHeight: 1.6 }}>
          Choose one concrete step. Record what actually happened, or dismiss recovery if it is not useful.
        </div>
      </div>

      {/* Reset Mission */}
      <div style={{
        background: "var(--bm-bg2)",
        border: "1px solid var(--bm-border)",
        borderTop: "none",
        borderRadius: "0 0 14px 14px",
        padding: "20px 20px",
      }}>
        {loading ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "center", padding: "16px 0" }}>
            <motion.div
              animate={{ opacity: [0.4, 1, 0.4] }}
              transition={{ repeat: Infinity, duration: 1.5 }}
              style={{ fontSize: 13, color: "var(--bm-text4)" }}
            >
              Finding your reset mission…
            </motion.div>
          </div>
        ) : mission ? (
          <>
            <div style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--bm-text4)", marginBottom: 10, fontWeight: 700 }}>
              Reset Mission · {mission.estimatedMinutes} min
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, color: "var(--bm-text)", lineHeight: 1.35, marginBottom: 8 }}>
              {sanitizeOutput(mission.task)}
            </div>
            <div style={{ fontSize: 12, color: "var(--bm-text3)", marginBottom: 20, lineHeight: 1.6, fontStyle: "italic", borderLeft: "2px solid rgba(240,180,41,0.3)", paddingLeft: 10 }}>
              {sanitizeOutput(mission.rationale)}
            </div>
            {evidenceControls}
            <button type="button" disabled={saving||!missionId||!evidence.trim()} onClick={()=>finish("completed")}
              style={{width:"100%",minHeight:48,borderRadius:12,border:"none",background:"var(--bm-accent)",color:"#000",fontWeight:700}}>
              {saving?"Saving…":"Done — I finished it"}
            </button>
            {otherOutcomes}
          </>
        ) : (
          <div style={{ textAlign: "center", padding: "12px 0" }}>
            <div style={{ fontSize: 13, color: "var(--bm-text3)", marginBottom: 12 }}>
              {error || (offerInactivityRecovery ? "Start a small recovery task when you’re ready." : "No active recovery mission for this project.")}
            </div>
            <button
              onClick={offerInactivityRecovery ? start : () => setRetry(n=>n+1)}
              disabled={saving}
              style={{
                background: "none",
                border: "1px solid var(--bm-border2)",
                color: "var(--bm-text3)",
                cursor: "pointer",
                fontFamily: "inherit",
                fontSize: 13,
                padding: "8px 16px",
                borderRadius: 8,
              }}
            >
              {saving ? "Starting…" : offerInactivityRecovery ? "Start recovery" : "Try again"}
            </button>
            <button type="button" onClick={onDismiss} style={{display:"block",margin:"10px auto",minHeight:44}}>Return to Today</button>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export default function RecoveryModeCard({ projectId, offerInactivityRecovery, onComplete, onDismiss }: Props) {
  return (
    <AIErrorBoundary feature="Recovery Mode">
      <RecoveryModeCardInner key={projectId} projectId={projectId} offerInactivityRecovery={offerInactivityRecovery} onComplete={onComplete} onDismiss={onDismiss} />
    </AIErrorBoundary>
  );
}
