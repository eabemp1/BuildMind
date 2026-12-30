import type { SupabaseClient } from "@supabase/supabase-js";
import { hash, type BrowserPrincipal, type LinkAttempt } from "./linkProof";

function args(attempt: LinkAttempt) {
  return {
    p_user_id: attempt.userId,
    p_state_hash: hash(attempt.state),
    p_session_hash: hash(attempt.sessionId),
    p_issuer: attempt.issuer,
    p_client_id: attempt.clientId,
    p_link_client_id: attempt.linkClientId,
  };
}
export async function linkRpc(db: SupabaseClient, operation: string, parameters: Record<string, unknown>) {
  const { data, error } = await db.rpc(operation, parameters);
  if (error) throw new Error("Connection management is temporarily unavailable");
  return data === true;
}
export function makeLinkStore(db: SupabaseClient) {
  return {
    begin: (a: LinkAttempt) => linkRpc(db, "begin_chatgpt_mcp_link", { ...args(a), p_expires_at: new Date(a.exp * 1000).toISOString() }),
    claim: (a: LinkAttempt) => linkRpc(db, "claim_chatgpt_mcp_link", args(a)),
    verify: (a: LinkAttempt, subject: string) => linkRpc(db, "verify_chatgpt_mcp_link", { ...args(a), p_subject: subject }),
    approve: (a: LinkAttempt) => linkRpc(db, "approve_chatgpt_mcp_link", args(a)),
    cancel: (a: LinkAttempt) => linkRpc(db, "cancel_chatgpt_mcp_link", {
      p_user_id: a.userId, p_state_hash: hash(a.state), p_session_hash: hash(a.sessionId),
    }),
    revoke: (p: BrowserPrincipal) => linkRpc(db, "revoke_chatgpt_mcp_links", { p_user_id: p.userId }),
    async verified(a: LinkAttempt) {
      const { data, error } = await db.from("chatgpt_mcp_link_attempts").select("phase")
        .eq("user_id", a.userId).eq("state_hash", hash(a.state)).eq("session_hash", hash(a.sessionId))
        .eq("issuer", a.issuer).eq("client_id", a.clientId).eq("link_client_id", a.linkClientId)
        .eq("phase", "verified").gt("expires_at", new Date().toISOString()).maybeSingle();
      if (error) throw new Error("Connection management is temporarily unavailable");
      return data?.phase === "verified";
    },
    async status(principal: BrowserPrincipal) {
      const [active, revoked] = await Promise.all([
        db.from("chatgpt_mcp_grants").select("user_id", { head: true, count: "exact" })
          .eq("user_id", principal.userId).is("revoked_at", null),
        db.from("chatgpt_mcp_grants").select("user_id", { head: true, count: "exact" })
          .eq("user_id", principal.userId).not("revoked_at", "is", null),
      ]);
      if (active.error || revoked.error || typeof active.count !== "number" || typeof revoked.count !== "number")
        throw new Error("Connection management is temporarily unavailable");
      return { active: active.count > 0, revoked: revoked.count > 0 };
    },
  };
}
export type LinkStore = ReturnType<typeof makeLinkStore>;
