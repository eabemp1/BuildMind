/** Market Watch, drawn. Pure: reads a saved scan, writes a VisualSpec. */
import type { VisualPanel, VisualSpec } from "@/lib/visuals/spec";
import { REASON_LABEL, toIsoDate } from "@/lib/marketWatch/freshness";
import { weekStartOf, type MarketChange, type WatchedCompetitor, type WatchedThread } from "@/lib/marketWatch/diff";

export interface WatchView {
  weekStart: string;
  scannedAt?: string;
  baseline: boolean;
  changes: MarketChange[];
  competitors: WatchedCompetitor[];
  threads?: WatchedThread[];
}

const dateNote = (label: string, value?: string) => {
  const date = toIsoDate(value);
  return date ? `${label} ${date}` : null;
};

const notes = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(" · ");

export function buildMarketVisual(watch: WatchView | null, now: Date = new Date()): { visual: VisualSpec; changeCount: number; summary: string } {
  const head = { title: "Market Watch", generatedAt: now.toISOString() };
  if (!watch) {
    return { changeCount: 0, summary: "No scan yet.", visual: { ...head, panels: [{ type: "callout", tone: "neutral", title: "No scan yet", text: "Market Watch checks public pages for the competitors you add or that your latest saved Break My Startup run identified. Add competitors or save a stress test, then scan." }] } };
  }
  const weekStart = toIsoDate(watch.weekStart);
  const current = weekStart !== null && weekStart === weekStartOf(now);
  const label = weekStart ? `week of ${weekStart}` : "week not recorded";
  const checked = dateNote("checked", watch.scannedAt);
  const subtitle = notes(current ? `Current scan: ${label}` : `Saved scan: ${label}`, checked);
  const count = watch.baseline ? 0 : watch.changes.length;
  const summary = !current ? `No scan for the current week. Latest saved scan: ${label}.`
    : watch.baseline ? "First scan saved. Another scan is needed to compare changes."
    : count ? `${count} ${count === 1 ? "change" : "changes"} versus the previous scan.` : "No changes detected versus the previous scan.";
  const panels: VisualPanel[] = [];
  const loaded = watch.competitors.filter((c) => c.ok).length;
  panels.push({ type: "stats", title: weekStart ? `Week of ${weekStart}` : "Saved scan", items: [
    { label: "Competitors watched", value: String(watch.competitors.length), tone: "accent" },
    { label: "Pages that loaded", value: String(loaded), tone: loaded === watch.competitors.length ? "good" : "warn" },
    { label: current ? "Changes" : "Changes in saved scan", value: watch.baseline ? "Baseline" : String(count), sub: watch.baseline ? "first scan, nothing to compare yet" : undefined, tone: count ? "warn" : "neutral" },
  ] });
  if (!watch.baseline) {
    panels.push(count
      ? { type: "tree", title: current ? "What changed" : "Changes in the saved scan", root: "Compared with the previous scan", branches: watch.changes.slice(0, 10).map((c) => ({
        label: c.text, tone: c.kind === "price" || c.kind === "new_competitor" ? "warn" as const : "neutral" as const, url: c.url,
        note: notes(c.publisher, c.kind === "new_thread" ? dateNote("published", c.publishedAt) : null, dateNote("checked", c.checkedAt) ?? checked) || undefined,
      })) }
      : { type: "callout", tone: current ? "good" : "neutral", title: current ? "No changes detected" : "No changes recorded in the saved scan", text: "This scan detected no changes on the public pages and threads it checked compared with the previous scan." });
  }
  panels.push({ type: "tree", title: "Prices printed on their pages", root: "Competitors", caption: "Prices are from the saved scan, not live quotes. A missing price may be behind a form.", branches: watch.competitors.map((c) => ({
    label: c.name, tone: c.ok ? ("neutral" as const) : ("warn" as const), note: notes(!c.ok ? "page did not load" : c.price ?? "no price on the page", checked), url: c.url,
  })) });
  const all = watch.threads ?? [];
  const note = (t: WatchedThread) => notes(t.primary ? "from the competitor" : null, t.publisher, dateNote("published", t.publishedAt) ?? "no publication date", dateNote("checked", t.checkedAt));
  const branch = (t: WatchedThread) => ({ label: t.title.slice(0, 110), note: note(t), tone: "neutral" as const, url: t.url });
  const week = all.filter((t) => t.status === "this_week");
  const context = all.filter((t) => t.status === "context");
  const left = all.filter((t) => t.status !== "this_week" && t.status !== "context");
  if (week.length) panels.push({ type: "tree", title: current ? "Published this week" : "Published during the saved scan week", root: "Pages dated inside the scan week", caption: "Publication dates come from the pages. Only links new to the comparison count as changes.", branches: week.slice(0, 8).map(branch) });
  if (context.length) panels.push({ type: "tree", title: current ? "Background, last 90 days" : "Background in the saved scan", root: "Published before the scan week", caption: "Context at the time of the scan. Not counted as a change during its week.", branches: context.slice(0, 8).map(branch) });
  if (all.length && !week.length && !context.length) panels.push({ type: "callout", tone: "neutral", title: "No dated sources", text: "The scan found links but could not verify recent publication dates, so none are shown as evidence." });
  if (left.length) {
    const unchecked = left.filter((t) => !t.status).length;
    const why = left.filter((t) => t.status).reduce<Record<string, number>>((m, t) => { const k = REASON_LABEL[t.reason ?? "undated"]; m[k] = (m[k] ?? 0) + 1; return m; }, {});
    const parts = Object.entries(why).map(([k, n]) => `${n} ${k}`);
    if (unchecked) parts.push(`${unchecked} saved before date checks`);
    panels.push({ type: "callout", tone: "neutral", title: `${left.length} ${left.length === 1 ? "source" : "sources"} left out`, text: `Not verified as recent and relevant at scan time: ${parts.join(", ")}.` });
  }
  panels.push({ type: "callout", tone: "neutral", title: "How to read this", text: "BuildMind compares prices and titles it observed on public pages. It counts new links only when the source gives a publication date inside the scan week. The dates tell you when a page was published or checked, not when the market changed. It does not measure sentiment or traffic." });
  return { changeCount: count, summary, visual: { ...head, subtitle, panels } };
}
