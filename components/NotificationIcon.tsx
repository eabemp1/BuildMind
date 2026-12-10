import {
  Activity, Bell, CalendarDays, CircleAlert, CircleCheck, ClipboardList,
  Clock3, FileText, Flag, Moon, Rocket, Sunrise, Target, Trophy,
  type LucideIcon,
} from "lucide-react";
import type { AppNotification, NotifType } from "@/lib/notifications";

const icons = {
  streak_broken: ["alert", CircleAlert],
  streak_milestone: ["streak", Trophy],
  task_done: ["task", CircleCheck],
  weekly_report_ready: ["weekly", ClipboardList],
  inactivity_nudge: ["reminder", Clock3],
  upgrade_nudge: ["upgrade", Rocket],
  achievement: ["achievement", Trophy],
  reflect_pending: ["reflection", FileText],
  welcome: ["welcome", Bell],
  today_action: ["today", Target],
  weekly_pace: ["weekly", CalendarDays],
  momentum_shift: ["momentum", Activity],
  milestone_overdue: ["milestone", Flag],
  stage_ready: ["stage", Flag],
  avoidance_pattern: ["pattern", Activity],
  streak_risk: ["risk", CircleAlert],
} satisfies Record<NotifType, readonly [string, LucideIcon]>;

export function NotificationIcon({ notification, size = 34 }: {
  notification: Pick<AppNotification, "type" | "dedupeKey" | "actionHref">;
  size?: number;
}) {
  const group = notification.dedupeKey?.split(":")[0];
  // Stored briefings and check-ins share a type. Match their stable key, not their old emoji.
  let [kind, Icon]: readonly [string, LucideIcon] = Object.hasOwn(icons, notification.type)
    ? icons[notification.type]
    : ["bell", Bell];
  if (notification.type === "reflect_pending") {
    if (group === "morning_briefing" || (!group && notification.actionHref === "/today")) [kind, Icon] = ["briefing", Sunrise];
    if (group === "evening_checkin") [kind, Icon] = ["evening", Moon];
  }

  return (
    <span aria-hidden="true" data-notification-icon={kind} style={{
      width: size, height: size, flexShrink: 0, display: "grid", placeItems: "center",
      color: "var(--bm-text2)", background: "var(--bm-bg3)",
      border: "1px solid var(--bm-border2)", borderRadius: "var(--r-xl)",
    }}>
      <Icon size={size >= 36 ? 19 : 16} strokeWidth={1.8} focusable="false" />
    </span>
  );
}
