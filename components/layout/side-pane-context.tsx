"use client";

/**
 * components/layout/side-pane-context.tsx
 *
 * The side-by-side pane. Any page can call `openPane(...)` to put a detail view
 * (the AI coach, an insight, a project or task, an agent's output) next to the
 * page the founder is on, instead of navigating away and losing their place.
 *
 * Outside a provider the hook returns no-ops, so components that call it still
 * render in tests and in places that are not inside the app shell.
 */

import type { ProposalCard } from "@/lib/coachWrites/server";
import type { CoachActionResult } from "@/lib/coachActions/types";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export interface PaneFact { label: string; value: string }

export type PaneRequest =
  | { kind: "coach"; title?: string; prompt?: string }
  | {
      kind: "reader";
      title: string;
      eyebrow?: string;
      subtitle?: string;
      markdown: string;
      facts?: PaneFact[];
      href?: string;
      hrefLabel?: string;
    }
  | { kind: "project"; projectId: string; title?: string; taskId?: string };

export type OpenPane = PaneRequest & { key: number };

export interface CoachChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  pending?: boolean;
  error?: boolean;
  /** A Coach Action result (data card, drawn visual, downloads). */
  actionResult?: CoachActionResult;
  // The full Coach page keeps more on each message. It shares this one conversation with the side pane.
  reasoning?: string[];
  phase?: "thinking" | "writing" | "done";
  confidence_score?: number | null;
  recommendedAction?: { what_to_do: string; why_now: string; expected_evidence?: string };
  proposal?: ProposalCard;
  sources?: Array<{ n: number; title: string; url: string; host: string; read: boolean }>;
}

interface SidePaneApi {
  pane: OpenPane | null;
  openPane: (req: PaneRequest) => void;
  closePane: () => void;
  width: number;
  setWidth: (w: number) => void;
  coachThreads: ReadonlyMap<string, CoachChatMessage[]>;
  setCoachThreads: React.Dispatch<React.SetStateAction<ReadonlyMap<string, CoachChatMessage[]>>>;
}

export const PANE_MIN = 340;
export const PANE_MAX = 760;
const PANE_DEFAULT = 440;
const WIDTH_KEY = "bm_side_pane_width";

const EMPTY_COACH_MESSAGES: CoachChatMessage[] = [];
const noop: SidePaneApi = {
  pane: null, openPane: () => {}, closePane: () => {}, width: PANE_DEFAULT, setWidth: () => {},
  coachThreads: new Map(), setCoachThreads: () => {},
};

const Ctx = createContext<SidePaneApi>(noop);

export function useSidePane(): SidePaneApi {
  return useContext(Ctx);
}

/** Page and pane share only one signed-in account's selected project thread. */
export function useScopedCoachThread(userId: string | null, projectId?: string) {
  const { coachThreads, setCoachThreads } = useSidePane();
  const scopeKey = userId && projectId ? JSON.stringify([userId, projectId]) : null;
  const messages = (scopeKey ? coachThreads.get(scopeKey) : undefined) ?? EMPTY_COACH_MESSAGES;
  const setMessages: React.Dispatch<React.SetStateAction<CoachChatMessage[]>> = useCallback(update => {
    if (!scopeKey) return;
    setCoachThreads(previous => {
      const current = previous.get(scopeKey) ?? EMPTY_COACH_MESSAGES;
      const next = typeof update === "function" ? update(current) : update;
      if (next === current) return previous;
      const result = new Map(previous);
      if (next.length > 0) result.set(scopeKey, next);
      else result.delete(scopeKey);
      return result;
    });
  }, [scopeKey, setCoachThreads]);
  const request = useRef<{ key: string; controller: AbortController } | null>(null);
  useEffect(() => {
    if (!scopeKey) return;
    const controller = new AbortController();
    request.current = { key: scopeKey, controller };
    return () => {
      controller.abort();
      if (request.current?.controller === controller) request.current = null;
    };
  }, [scopeKey]);
  const getSignal = () => {
    const current = request.current;
    return current?.key === scopeKey && !current.controller.signal.aborted ? current.controller.signal : null;
  };
  return { scopeKey, messages, setMessages, getSignal };
}

export function clampPaneWidth(w: number): number {
  return Math.min(PANE_MAX, Math.max(PANE_MIN, Math.round(w)));
}

export function SidePaneProvider({ children }: { children: React.ReactNode }) {
  const [pane, setPane] = useState<OpenPane | null>(null);
  const [width, setWidthState] = useState(PANE_DEFAULT);
  const [coachThreads, setCoachThreads] = useState<ReadonlyMap<string, CoachChatMessage[]>>(() => new Map());

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(WIDTH_KEY));
      if (Number.isFinite(saved) && saved > 0) setWidthState(clampPaneWidth(saved));
    } catch { /* storage unavailable */ }
  }, []);

  const setWidth = useCallback((w: number) => {
    const next = clampPaneWidth(w);
    setWidthState(next);
    try { window.localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* ignore */ }
  }, []);

  const openPane = useCallback((req: PaneRequest) => setPane({ ...req, key: Date.now() }), []);
  const closePane = useCallback(() => setPane(null), []);

  useEffect(() => {
    if (!pane) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPane(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pane]);

  const value = useMemo<SidePaneApi>(
    () => ({ pane, openPane, closePane, width, setWidth, coachThreads, setCoachThreads }),
    [pane, openPane, closePane, width, setWidth, coachThreads],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
