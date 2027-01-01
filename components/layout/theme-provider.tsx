"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { readThemePreference } from "@/lib/ui/firstPaint";

type Theme = "dark" | "light";
interface ThemeCtx { theme: Theme; toggle: () => void; }
const Ctx = createContext<ThemeCtx>({ theme: "light", toggle: () => {} });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Match the server snapshot for hydration. The root's nonce-backed theme
  // bootstrap applies the saved CSS palette before paint, independently of React.
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    // bm_theme is intentionally raw localStorage — it's a device-level UI preference
    // with no user identity requirement. Reading it before auth is both correct and
    // necessary to avoid a flash of the wrong theme on mount.
    // Browsers can deny access to the storage object itself, not just reads.
    let saved: Theme = "light";
    try { saved = readThemePreference(localStorage); } catch { /* Use the bootstrap default. */ }
    setTheme(saved);
    document.documentElement.classList.toggle("light-mode", saved === "light");
  }, []);

  const toggle = () => {
    setTheme(prev => {
      const next: Theme = prev === "dark" ? "light" : "dark";
      try { localStorage.setItem("bm_theme", next); } catch { /* Theme still changes for this visit. */ }
      document.documentElement.classList.toggle("light-mode", next === "light");
      return next;
    });
  };

  return <Ctx.Provider value={{ theme, toggle }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
