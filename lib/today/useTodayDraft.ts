"use client";
/**
 * lib/today/useTodayDraft.ts: the saved draft (if any) for the task Today is showing right now, and the link that opens it in Work.
 *
 * A found draft is tagged with the exact task INSTANCE it was looked up for (the action object itself, plus project, day, kind and
 * wording) and is used only while that is still the task on screen. Replacing the task, even with identical wording, therefore never
 * links the old task's draft while the new lookup is still out, and a late answer for the old task is thrown away.
 */
import { useEffect, useState } from "react";
import type { DraftShape } from "@/lib/today/draftLine";

export interface TodayTask { action: string; missionKind?: string | null; firstStep?: string | null }

export function useTodayDraft(args: { task: string | null; missionKind: string | null; projectId: string | null; day: string; instance: unknown }): DraftShape | null {
  const { task, missionKind, projectId, day, instance } = args;
  const [found, setFound] = useState<{ inst: unknown; key: string; shape: DraftShape | null } | null>(null);
  const key = `${projectId ?? ""}|${day}|${missionKind ?? ""}|${task ?? ""}`;
  useEffect(() => {
    if (!task) return;
    let live = true;
    const tag = (shape: DraftShape | null) => { if (live) setFound({ inst: instance, key, shape }); };
    const qs = new URLSearchParams({ task, day, ...(projectId ? { project: projectId } : {}), ...(missionKind ? { mk: missionKind } : {}) });
    fetch(`/api/today/draft?${qs}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => tag(j?.draft ?? null))
      .catch(() => tag(null));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, instance]);
  return found && found.inst === instance && found.key === key ? found.shape : null;
}

/** Where Today's button goes. The draft id (marked as coming from Today) is added only when a draft was found for this very task. */
export function workHrefFor(t: TodayTask | null | undefined, projectId: string | null, draft: DraftShape | null): string {
  if (!t?.action) return "/work";
  return `/work?${new URLSearchParams({
    task: t.action,
    ...(projectId ? { project: projectId } : {}),
    // Always marked as from Today (the server then never opens a draft by wording alone). The draft id and the action instance it
    // belongs to go together, only when a draft was found for this very task.
    ...(projectId ? { src: "today" } : {}),
    ...(draft?.id && draft.instance && projectId ? { prep: draft.id, inst: draft.instance } : {}),
    ...(t.missionKind ? { mk: t.missionKind } : {}),
    ...(t.firstStep ? { step: t.firstStep } : {}),
  }).toString()}`;
}
