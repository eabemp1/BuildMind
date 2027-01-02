"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "./ui";
import type { WorkItem } from "./ResultView";

type Patch = Partial<Pick<WorkItem, "edits" | "note">>;
type Phase = "idle" | "waiting" | "saving" | "failed";
type Operation = "leave" | "remove" | "mark";
const endpoint = "/api/work/items";

// The parent keys this editor by the saved revision. Each editor owns one
// pending snapshot and at most one PATCH. Newer values always win on retry.
export function useDraftWrites(id: string | null, sessionNotes = false) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [operation, setOperation] = useState<Operation | null>(null);
  const [problem, setProblem] = useState("");
  const dirty = useRef<Patch | null>(null);
  const writing = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = useRef(true);
  const locked = useRef(false);

  function stopTimer() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; stopTimer(); };
  }, []);

  useEffect(() => {
    if (id && phase === "idle" && !operation && !sessionNotes) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    // Next links can unmount the editor without a browser unload. Leave
    // downloads, in-page links, other tabs and ordinary browser actions alone.
    const checkLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self") ||
          link.origin !== location.origin || (link.pathname === location.pathname &&
          link.search === location.search && link.hash)) return;
      if (!window.confirm(sessionNotes ? "Leave this draft? Session-only notes and any unconfirmed changes may be lost. Cancel to stay and copy your notes." : "Leave this draft? Unconfirmed changes may be lost. Cancel to stay and download a backup.")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", checkLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", checkLink, true);
    };
  }, [id, phase, operation, sessionNotes]);

  async function request(patch: Patch | { status: WorkItem["status"] } | null) {
    if (!id || !active.current) return false;
    const response = await api<{ ok?: boolean }>(
      patch ? endpoint : endpoint + "?id=" + encodeURIComponent(id),
      patch ? { method: "PATCH", body: JSON.stringify({ id, ...patch }) } : { method: "DELETE" }
    );
    return response.ok && response.data?.ok === true;
  }

  async function drain() {
    while (active.current && dirty.current) {
      const batch: Patch = dirty.current;
      dirty.current = null;
      setPhase("saving");
      const ok = await request(batch);
      if (!active.current) return false;
      if (!ok) {
        dirty.current = Object.assign({}, batch, dirty.current);
        setPhase("failed");
        return false;
      }
    }
    if (active.current) setPhase("idle");
    return active.current;
  }

  function flush() {
    stopTimer();
    if (writing.current) return writing.current;
    if (!dirty.current) return Promise.resolve(true);
    writing.current = drain().finally(() => { writing.current = null; });
    return writing.current;
  }

  function queue(patch: Patch, debounce = true) {
    if (!id || !active.current || locked.current) return;
    dirty.current = { ...dirty.current, ...patch };
    if (writing.current) return;
    setPhase("waiting");
    if (!debounce) return;
    stopTimer();
    timer.current = setTimeout(() => void flush(), 800);
  }

  async function run(op: Operation, done: () => void, status?: WorkItem["status"]) {
    if (locked.current || !active.current) return;
    locked.current = true;
    setOperation(op);
    setProblem("");
    try {
      if (!(await flush()) || !active.current) return;
      if (op === "leave") { done(); return; }
      const ok = await request(op === "remove" ? null : { status: status! });
      if (!active.current) return;
      if (ok) done();
      else setProblem(op === "remove"
        ? "Deletion wasn’t confirmed. Your draft is still open. Check your connection before trying again."
        : "Status change wasn’t confirmed. Check your connection and try again.");
    } finally {
      locked.current = false;
      if (active.current) setOperation(null);
    }
  }

  return { phase, problem, operation, queue, flush, run };
}
