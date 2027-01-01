"use client";

import { createClient } from "@/lib/supabase/client";
import { storage } from "@/lib/storage";
import { clearStoredToken } from "@/lib/api";

/**
 * Every sign-out surface uses the same session boundary. A fresh document
 * avoids reusing authenticated App Router payloads after the cookies change.
 * Do not pretend logout succeeded if the session could not actually be ended.
 */
export async function signOutToLogin(): Promise<void> {
  try {
    if (process.env.NODE_ENV !== "production" && window.localStorage.getItem("bm_dev_auth") === "1") {
      const res = await fetch("/api/dev-auth", { method: "DELETE" });
      if (!res.ok) throw new Error("Local sign-out failed");
      window.localStorage.removeItem("bm_dev_auth");
      window.localStorage.removeItem("bm_dev_email");
    } else {
      const { error } = await createClient().auth.signOut();
      if (error) throw error;
    }
    // These are best-effort UI caches, not the authoritative auth state.
    try { storage.onSignOut(); clearStoredToken(); } catch { /* Storage may be disabled. */ }
    window.location.replace("/auth/login");
  } catch {
    window.alert("Sign-out couldn't finish. Please try again.");
  }
}
