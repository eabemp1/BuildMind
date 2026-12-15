"use client";

import React, { useEffect, useState } from "react";
import { Plug2 } from "lucide-react";
import { availableConnectorSuggestion, needsConnector, type ConnectorStatus } from "@/lib/integrations/todaySuggestion";
import { taskHash } from "@/lib/prep/kinds";
import { storage } from "@/lib/storage";
import styles from "./TodayConnectorSuggestion.module.css";

type Props = { userId: string; projectId: string; task: string };

export default function TodayConnectorSuggestion(props: Props) {
  const need = needsConnector(props.task);
  if (!need || !props.userId || !props.projectId) return null;
  // Changing project/task/account unmounts both the UI decision and any outstanding status request.
  const fingerprint = taskHash(props.task, "action_plan");
  return <Suggestion key={`${props.userId}:${props.projectId}:${fingerprint}`} {...props} need={need} fingerprint={fingerprint} />;
}

function Suggestion({ userId, projectId, need, fingerprint }: Props & {
  need: NonNullable<ReturnType<typeof needsConnector>>;
  fingerprint: string;
}) {
  const key = `bm_today_connector_skips_${userId}_${projectId}`;
  const [hidden, setHidden] = useState(true);
  const [status, setStatus] = useState<ConnectorStatus | null>(null);

  useEffect(() => {
    const previous = storage.getJSON<unknown>(key, []);
    if (Array.isArray(previous) && previous.includes(fingerprint)) return;
    const controller = new AbortController();
    setHidden(false);
    fetch("/api/integrations/status", { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((value: ConnectorStatus | null) => { if (!controller.signal.aborted) setStatus(value); })
      .catch(() => { /* Advice still works; no prompt when connection status is unknown. */ });
    return () => controller.abort();
  }, [key, fingerprint]);

  const suggestion = hidden ? null : availableConnectorSuggestion(need, status);
  if (!suggestion) return null;

  function skip() {
    const previous = storage.getJSON<unknown>(key, []);
    const kept = Array.isArray(previous) ? previous.filter((value) => typeof value === "string" && value !== fingerprint).slice(-49) : [];
    storage.setJSON(key, [...kept, fingerprint]);
    setHidden(true);
  }

  return (
    <aside className={styles.hint} aria-label="Optional task context">
      <Plug2 className={styles.icon} size={17} aria-hidden="true" />
      <div className={styles.copy}>
        <h3>{suggestion.title}</h3>
        <p>{suggestion.access}</p>
        <div className={styles.actions}>
          <a href={suggestion.href}>{suggestion.label}</a>
          <button type="button" onClick={skip}>Keep going without it</button>
        </div>
      </div>
    </aside>
  );
}
