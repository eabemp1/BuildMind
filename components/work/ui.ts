import type React from "react";

export const card: React.CSSProperties = { background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: 16 };
export const muted: React.CSSProperties = { fontSize: "var(--text-sm)", color: "var(--bm-text3)", lineHeight: 1.6, margin: 0 };
export const input: React.CSSProperties = { width: "100%", boxSizing: "border-box", background: "var(--bm-bg2)", border: "1px solid var(--bm-border2)", borderRadius: 12, padding: "10px 12px", color: "var(--bm-text)", fontFamily: "inherit", fontSize: 14, lineHeight: 1.5 };
export const label: React.CSSProperties = { display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--bm-text2)", marginBottom: 6 };
export const btn = (primary = false, on = false): React.CSSProperties => ({
  minHeight: 44, padding: "8px 16px", borderRadius: 999, fontFamily: "inherit", fontSize: "var(--text-base)", fontWeight: 600, cursor: "pointer",
  border: `1px solid ${primary || on ? "var(--bm-text)" : "var(--bm-border2)"}`,
  background: primary ? "var(--bm-text)" : on ? "var(--bm-bg3)" : "transparent",
  color: primary ? "var(--bm-bg)" : "var(--bm-text2)",
});

/** Hover and keyboard focus can't be written inline, so the Work screens share this small sheet. */
export const WORK_CSS = `
.wk-list{border:1px solid var(--bm-border);border-radius:16px;background:var(--bm-bg2);overflow:hidden}
.wk-row{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;box-sizing:border-box;padding:13px 16px;background:transparent;border:0;border-top:1px solid var(--bm-border2);text-align:left;cursor:pointer;font-family:inherit;color:inherit;text-decoration:none;min-height:52px}
.wk-row:first-child{border-top:0}
.wk-row:hover{background:var(--bm-bg3)}
.wk-row:hover .wk-tile{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:9px;background:var(--bm-accent-dim);color:var(--bm-accent);flex-shrink:0}
.wk-go{color:var(--bm-text);transform:translateX(2px)}
.wk-go{color:var(--bm-text3);font-size:18px;line-height:1;transition:transform .15s,color .15s;flex-shrink:0}
.wk-row:focus-visible,.wk-btn:focus-visible,.wk-tab:focus-visible,.wk-hero:focus-visible{outline:2px solid var(--bm-accent-text);outline-offset:-2px}
.wk-hero{display:block;text-decoration:none;position:relative;padding:18px;border:1px solid var(--bm-border2);border-radius:14px;background:var(--bm-bg2)}
.wk-hero:hover{background:var(--bm-bg3)}
.wk-tabs{display:inline-flex;gap:2px;padding:3px;border-radius:999px;background:var(--bm-bg3)}
.wk-tab{border:0;background:transparent;color:var(--bm-text2);font-family:inherit;font-size:var(--text-base);font-weight:600;min-height:44px;padding:6px 16px;border-radius:999px;cursor:pointer}
.wk-tab[aria-selected="true"]{background:var(--bm-bg2);color:var(--bm-text);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.wk-search:focus{outline:2px solid var(--bm-accent-text);outline-offset:1px}
.wk-card{border:1px solid var(--bm-border);border-radius:16px;background:var(--bm-bg2);padding:14px 16px;display:grid;gap:8px}
.wk-card ul{list-style:none;padding:0;margin:0;display:grid;gap:6px}
.wk-card li{position:relative;padding-left:16px}
.wk-card li::before{content:"";position:absolute;left:2px;top:.7em;width:6px;height:6px;border-radius:99px;background:var(--bm-accent)}
.wk-fade{animation:wkIn .22s ease-out}
@keyframes wkIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.wk-fade{animation:none}.wk-go{transition:none}.wk-row:hover .wk-go{transform:none}}
`;

export async function api<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; data?: T; error?: string; upgrade?: boolean }> {
  try {
    const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok !== false) return { ok: true, data: j as T };
    return { ok: false, upgrade: Boolean((j as { upgradeUrl?: string }).upgradeUrl) || r.status === 402, error: (j as { error?: string }).error ?? (r.status === 429 ? "You have used your AI allowance for now." : "Something went wrong. Please try again.") };
  } catch { return { ok: false, error: "Could not reach BuildMind. Check your connection and try again." }; }
}
