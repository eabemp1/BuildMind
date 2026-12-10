"use client";

import React from "react";
import { CHANNELS, CHANNEL_META, type Channel } from "@/lib/prep/channels";

/**
 * The channel control next to a draft heading: a compact pill, and a small menu (a bottom sheet on a phone).
 * Known channel: icon and label with "Change". Unknown: "Choose channel". It never picks a channel for the founder.
 * Keyboard: Enter, Space or Down opens; arrows move; Enter or Space selects; Escape closes; focus returns to the pill.
 */
const ICONS: Record<Channel, React.ReactNode> = {
  whatsapp: <path d="M4 20l1.3-4.2A8 8 0 1 1 8.4 18.8L4 20zm5-11c0 3 2.7 5.7 5.7 5.7l1.2-1.4-1.8-.9-.8.6c-.9-.4-1.7-1.2-2.1-2.1l.6-.8-.9-1.8L9 9z" />,
  linkedin_dm: <path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm2.5 5.5v7h2v-7h-2zm1-3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4zM12 9.5v7h2v-3.8c0-1 .6-1.5 1.3-1.5s1.2.5 1.2 1.5v3.8h2v-4.3c0-1.8-1-2.9-2.5-2.9-.9 0-1.6.4-2 1V9.5h-2z" />,
  email: <path d="M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zm1.5 2 6.5 4.6L18.5 8h-13z" />,
};
export const ChannelIcon = ({ channel, size = 14 }: { channel: Channel; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">{ICONS[channel]}</svg>
);

const CSS = `
.bm-ch-menu{position:absolute;z-index:30;top:calc(100% + 6px);left:0;min-width:200px;background:var(--bm-bg2);border:1px solid var(--bm-border2);border-radius:12px;padding:6px;display:grid;gap:2px;box-shadow:0 8px 24px rgba(0,0,0,.18)}
.bm-ch-opt{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:transparent;border:0;border-radius:8px;padding:10px 12px;min-height:44px;color:var(--bm-text);font:inherit;font-size:var(--text-sm);cursor:pointer}
.bm-ch-opt[data-active="true"]{background:var(--bm-bg3)}
.bm-ch-opt:focus-visible,.bm-ch-pill:focus-visible{outline:2px solid var(--bm-text);outline-offset:2px}
.bm-ch-back{display:none}
@media (max-width:640px){
  .bm-ch-back{display:block;position:fixed;inset:0;z-index:29;background:rgba(0,0,0,.35)}
  .bm-ch-menu{position:fixed;left:0;right:0;bottom:0;top:auto;min-width:0;border-radius:16px 16px 0 0;padding:10px 10px calc(10px + env(safe-area-inset-bottom));z-index:30}
}
@media (prefers-reduced-motion:no-preference){
  .bm-ch-fade{animation:bm-ch-fade .18s ease-out}
  @keyframes bm-ch-fade{from{opacity:.35}to{opacity:1}}
}
`;

export default function ChannelPill({ channel, onChoose, disabled }: { channel: Channel | null; onChoose: (c: Channel) => void; disabled?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [idx, setIdx] = React.useState(0);
  const pill = React.useRef<HTMLButtonElement>(null);
  const opts = React.useRef<Array<HTMLButtonElement | null>>([]);
  const wrap = React.useRef<HTMLSpanElement>(null);
  const meta = channel ? CHANNEL_META[channel] : null;

  const close = React.useCallback((refocus = true) => { setOpen(false); if (refocus) pill.current?.focus(); }, []);
  const openMenu = () => { setIdx(Math.max(0, channel ? CHANNELS.indexOf(channel) : 0)); setOpen(true); };
  React.useEffect(() => { if (open) opts.current[idx]?.focus(); }, [open, idx]);
  React.useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => (i + 1) % CHANNELS.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => (i + CHANNELS.length - 1) % CHANNELS.length); }
    else if (e.key === "Home") { e.preventDefault(); setIdx(0); }
    else if (e.key === "End") { e.preventDefault(); setIdx(CHANNELS.length - 1); }
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <span ref={wrap} style={{ position: "relative", display: "inline-block" }}>
      <style>{CSS}</style>
      <button ref={pill} type="button" className="bm-ch-pill" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        aria-label={channel ? `Channel: ${meta!.label}. Change channel` : "Choose channel"}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={(e) => { if (!open && e.key === "ArrowDown") { e.preventDefault(); openMenu(); } }}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 32, fontFamily: "inherit", fontSize: "var(--text-xs)", fontWeight: 600, cursor: "pointer", borderRadius: 99, padding: "5px 12px", border: "1px solid var(--bm-border2)", background: channel ? "var(--bm-bg3)" : "transparent", color: "var(--bm-text2)" }}>
        {channel ? <><ChannelIcon channel={channel} /> {meta!.label} <span style={{ color: "var(--bm-text3)" }}>· Change</span></> : "Choose channel"}
      </button>
      {open && (
        <>
          <div className="bm-ch-back" onClick={() => close()} aria-hidden="true" />
          <div className="bm-ch-menu" role="listbox" aria-label="Where are you preparing to share this?" onKeyDown={onKey}>
            {CHANNELS.map((c, i) => (
              <button key={c} ref={(el) => { opts.current[i] = el; }} type="button" role="option" aria-selected={c === channel} className="bm-ch-opt" data-active={c === channel} tabIndex={i === idx ? 0 : -1}
                onClick={() => { setOpen(false); pill.current?.focus(); if (c !== channel) onChoose(c); }}>
                <ChannelIcon channel={c} size={18} />
                <span style={{ display: "grid", gap: 1 }}><span style={{ fontWeight: 600 }}>{CHANNEL_META[c].label}</span><span style={{ fontSize: "var(--text-xs)", color: "var(--bm-text3)" }}>{CHANNEL_META[c].hint}</span></span>
              </button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}
