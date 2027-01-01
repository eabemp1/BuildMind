"use client";
import { createContext, useContext, useLayoutEffect, type Dispatch, type SetStateAction } from "react";

export type TodayFocus = "pending" | "project" | "task" | "complete" | "full";
export const PublishTodayFocus = createContext<Dispatch<SetStateAction<TodayFocus>>>(() => {});
export const TodayFocusContext = createContext<TodayFocus>("full");

// The keyed Today view owns the decision. No second profile read or stored first-run flag.
export function usePublishTodayFocus(mode: TodayFocus) {
  const publish = useContext(PublishTodayFocus);
  useLayoutEffect(() => {
    publish(mode);
    return () => publish("pending");
  }, [mode, publish]);
}

export function useTodayFocus() {
  return useContext(TodayFocusContext);
}

export function visibleTodayLink(href: string, mode: TodayFocus) {
  if (mode === "full" || href === "/today" || href === "/projects") return true;
  if (mode === "task") return href === "/work";
  return mode === "complete" && href === "/progress";
}
