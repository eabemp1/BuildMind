// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rows: [
    { id: "1", type: "reflect_pending", dedupeKey: "evening_checkin:2026-12-10", title: "Evening check-in", emoji: "🌇" },
    { id: "2", type: "today_action", title: "Today's action is waiting", emoji: "🎯" },
    { id: "3", type: "reflect_pending", dedupeKey: "morning_briefing:2026-12-10", title: "Morning briefing ready", emoji: "🌅" },
    { id: "4", type: "weekly_report_ready", title: "Weekly report ready", emoji: "📋" },
    { id: "5", type: "unknown_legacy_type", title: "Previously saved alert", emoji: "🛎️" },
  ].map((row, index) => ({ body: "Notification detail", priority: "medium", createdAt: Date.UTC(2026, 11, 10) - index * 1000, actionLabel: "Open", actionHref: "/today", ...row })),
  push: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/notifications", () => ({
  getAllNotifications: () => [...mocks.rows],
  getUnreadCount: () => mocks.rows.length,
  markRead: mocks.markRead,
  markAllRead: mocks.markAllRead,
  deleteNotification: mocks.dismiss,
  syncInsightNotifications: vi.fn(),
}));

import NotificationBell from "@/components/NotificationBell";
import NotificationsPage from "@/app/(dashboard)/notifications/page";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { React: typeof React }).React = React;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); });

function byText(value: string) {
  return [...host.querySelectorAll<HTMLElement>("div, button, span")].find(el => el.textContent === value && el.childElementCount === 0);
}
function button(label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].find(el => el.getAttribute("aria-label") === label || el.textContent?.trim() === label);
}
function verifyIcons() {
  const icons = [...host.querySelectorAll("[data-notification-icon]")];
  expect(icons.map(el => el.getAttribute("data-notification-icon")).sort()).toEqual(
    ["bell", "briefing", "evening", "today", "weekly"].sort(),
  );
  for (const icon of icons) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.querySelector("svg")?.getAttribute("stroke")).toBe("currentColor");
  }
  for (const { emoji, title } of mocks.rows) {
    expect(host.textContent).not.toContain(emoji);
    expect(byText(title)).toBeTruthy();
  }
}

describe("notification presentation", () => {
  it("uses themed line icons in the bell without changing dismiss or open", async () => {
    await act(async () => root.render(<NotificationBell />));
    await act(async () => button("Notifications")!.click());
    verifyIcons();
    expect(host.textContent).toContain("Notification detail");
    await act(async () => button("Dismiss")!.click());
    expect(mocks.dismiss).toHaveBeenCalledWith("1");
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => byText("Evening check-in")!.click());
    expect(mocks.markRead).toHaveBeenCalledWith("1");
    expect(mocks.push).toHaveBeenCalledWith("/today");
  });

  it("uses the same line icons in the full notification history", async () => {
    await act(async () => root.render(<NotificationsPage />));
    verifyIcons();
    await act(async () => button("Mark all read")!.click());
    expect(mocks.markAllRead).toHaveBeenCalledOnce();
  });
});
