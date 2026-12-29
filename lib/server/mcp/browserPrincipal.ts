import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { BrowserPrincipal } from "./linkProof";

/** Existing verified Supabase browser session only. Require a signed
 * browser-session ID and reject OAuth-client tokens minted by Supabase. */
export async function verifyBrowserPrincipal(db: SupabaseClient): Promise<BrowserPrincipal | null> {
  try {
    const user = await db.auth.getUser();
    if (user.error || !user.data.user || user.data.user.is_anonymous) return null;
    const { data, error } = await db.auth.getClaims();
    const result = z.object({ sub: z.string().uuid(), session_id: z.string().uuid(),
      iss: z.string(), aud: z.string(), role: z.string(), is_anonymous: z.boolean().optional(),
      client_id: z.unknown().optional(),
    }).safeParse(data?.claims);
    const issuer = new URL("/auth/v1", process.env.NEXT_PUBLIC_SUPABASE_URL).href;
    if (error || !result.success || result.data.sub !== user.data.user.id ||
      result.data.iss !== issuer || result.data.aud !== "authenticated" || result.data.role !== "authenticated" ||
      result.data.is_anonymous === true || result.data.client_id !== undefined) return null;
    return { userId: result.data.sub, sessionId: result.data.session_id };
  } catch { return null; }
}

export async function getBrowserPrincipal(): Promise<BrowserPrincipal | null> {
  try { return await verifyBrowserPrincipal(await createClient()); }
  catch { return null; }
}
