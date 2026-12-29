import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MCP_SCOPE, type McpConfig } from "./config";

export type McpPrincipal = { userId: string };
type VerifiedIdentity = { subject: string; issuer: string; clientId: string; issuedAt: number; familyHash?: string };
const MAX_AGE_SECONDS = 900;
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bearerToken(header: string | null) {
  if (!header) return null;
  // No query tokens, cookies, arbitrary authentication schemes, or overlong input.
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header);
  return match && match[1].length <= 8192 ? match[1] : null;
}

/** Validates the JWT access-token profile, not identity tokens or ordinary
 * browser sessions. Test key resolver is injected only at this pure edge. */
export async function verifyMcpIdentity(token: string, config: McpConfig, getKey?: JWTVerifyGetKey): Promise<VerifiedIdentity | null> {
  try {
    let key = getKey;
    if (!key) {
      const url = config.jwks.href;
      let remote = jwksCache.get(url);
      if (!remote) {
        remote = createRemoteJWKSet(config.jwks, { timeoutDuration: 3500, cooldownDuration: 30000 });
        jwksCache.set(url, remote);
      }
      key = remote;
    }
    const { payload, protectedHeader } = await jwtVerify(token, key, {
      issuer: config.issuer,
      audience: config.resource,
      algorithms: ["RS256", "ES256"],
      requiredClaims: ["iss", "aud", "sub", "iat", "exp", "jti", "client_id", "scope"],
      maxTokenAge: MAX_AGE_SECONDS,
      clockTolerance: 5,
    });
    if (!["at+jwt", "application/at+jwt"].includes(protectedHeader.typ ?? "") ||
      payload.aud !== config.resource || payload.client_id !== config.clientId ||
      typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 256 ||
      typeof payload.jti !== "string" || !payload.jti || payload.jti.length > 256 ||
      typeof payload.scope !== "string" || !payload.scope.split(/\s+/).includes(MCP_SCOPE) ||
      typeof payload.exp !== "number" || typeof payload.iat !== "number" ||
      payload.exp - payload.iat > MAX_AGE_SECONDS || payload.exp <= payload.iat) return null;
    if (config.firstPartyIssuer && (typeof payload.bm_grant_family !== "string" ||
        !/^[a-f0-9]{64}$/.test(payload.bm_grant_family) || !uuid.test(payload.sub))) return null;
    return { subject: payload.sub, issuer: config.issuer, clientId: config.clientId, issuedAt: payload.iat,
      ...(config.firstPartyIssuer ? { familyHash: payload.bm_grant_family as string } : {}) };
  } catch { return null; } // No bearer, JWT, upstream errors, or claims in logs/results.
}

/** Independent grant lookup maps a trusted issuer subject to its BuildMind
 * account. No caller-supplied user id, no access-token forwarding into Supabase.
 * Require an active grant on every call, so revocation takes effect immediately. */
export async function findMcpPrincipal(db: SupabaseClient, identity: VerifiedIdentity): Promise<McpPrincipal | null> {
  try {
    const { data, error } = await db.from("chatgpt_mcp_grants")
      .select("user_id,granted_at")
      .eq("issuer", identity.issuer)
      .eq("subject", identity.subject)
      .eq("client_id", identity.clientId)
      .is("revoked_at", null)
      .maybeSingle();
    if (error || typeof data?.user_id !== "string" || !uuid.test(data.user_id) ||
      typeof data.granted_at !== "string" || !Number.isFinite(Date.parse(data.granted_at)) ||
      !Number.isFinite(identity.issuedAt) || identity.issuedAt * 1000 < Date.parse(data.granted_at)) return null;
    if (identity.familyHash) {
      // The SDK issues self-contained JWTs. Family revocation/rotation must be
      // checked in the same authoritative store, not inferred from signature.
      if (!/^[a-f0-9]{64}$/.test(identity.familyHash) || !uuid.test(identity.subject)) return null;
      const family = await db.rpc("mcp_issuer_family_active", {
        p_issuer: identity.issuer, p_family_hash: identity.familyHash,
        p_subject: identity.subject, p_client_id: identity.clientId,
      });
      if (family.error || family.data !== true) return null;
    }
    // A token minted before explicit account consent cannot become active
    // retroactively. Refresh/reconnect after consent is required.
    return { userId: data.user_id };
  } catch { return null; }
}
