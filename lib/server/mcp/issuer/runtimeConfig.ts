import type { IssuerPolicy } from "./provider";
import type { IssuerStorage } from "./store";

export const ISSUER_PATH = "/api/mcp-issuer";
export const ISSUER_DISCOVERY_PATH = "/.well-known/oauth-authorization-server" + ISSUER_PATH;
export const ISSUER_OIDC_DISCOVERY_PATH = "/.well-known/openid-configuration" + ISSUER_PATH;
export type IssuerRuntime = { policy: IssuerPolicy; storage: IssuerStorage; csrfKey: Uint8Array; trustHttpsProxy: boolean };

function key(value: string | undefined) {
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === 32 && bytes.toString("base64url") === value ? bytes : null;
}

// Separate release gate for first-party runtime. A public MCP resource is
// still gated independently by the resource and account-link configuration.
export function getIssuerRuntime(env: NodeJS.ProcessEnv = process.env): IssuerRuntime | null {
  if (env.BUILDMIND_MCP_FIRST_PARTY_ISSUER_ENABLED !== "1" ||
      env.BUILDMIND_MCP_ISSUER_ISOLATED !== "1" ||
      env.BUILDMIND_MCP_ACCOUNT_LINK_ENABLED !== "1" ||
      env.BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED !== "1" ||
      !env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const issuer = new URL(env.BUILDMIND_MCP_ISSUER ?? "");
    const resource = new URL(env.BUILDMIND_MCP_RESOURCE ?? "");
    const supabase = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
    if (issuer.protocol !== "https:" || issuer.href !== env.BUILDMIND_MCP_ISSUER ||
        issuer.pathname !== ISSUER_PATH || issuer.origin !== resource.origin ||
        resource.href !== issuer.origin + "/api/mcp" || supabase.protocol !== "https:" ||
        supabase.origin === issuer.origin ||
        issuer.href !== issuer.origin + ISSUER_PATH ||
        env.BUILDMIND_MCP_JWKS_URL !== issuer.href + "/jwks") return null;
    const mcpClientId = env.BUILDMIND_MCP_CLIENT_ID;
    const linkClientId = env.BUILDMIND_MCP_LINK_CLIENT_ID;
    const linkClientSecret = env.BUILDMIND_MCP_LINK_CLIENT_SECRET;
    const redirect = env.BUILDMIND_MCP_CLIENT_REDIRECT_URI;
    if (!mcpClientId || !linkClientId || mcpClientId === linkClientId ||
        [mcpClientId, linkClientId].some(id => id.length > 256 || /\s/.test(id)) ||
        !linkClientSecret || linkClientSecret.length < 32 || linkClientSecret.length > 1024 ||
        !redirect || !/^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/.test(redirect)) return null;
    const storageKey = key(env.BUILDMIND_MCP_ISSUER_STORE_KEY);
    const csrfKey = key(env.BUILDMIND_MCP_ISSUER_CSRF_KEY);
    const linkKey = key(env.BUILDMIND_MCP_LINK_COOKIE_KEY);
    const cookieKeys = JSON.parse(env.BUILDMIND_MCP_ISSUER_COOKIE_KEYS_JSON ?? "null") as unknown;
    const jwks = JSON.parse(env.BUILDMIND_MCP_ISSUER_JWKS_JSON ?? "null") as IssuerPolicy["jwks"];
    if (!storageKey || !csrfKey || !linkKey || !Array.isArray(cookieKeys) ||
        cookieKeys.length < 1 || cookieKeys.length > 3 ||
        !cookieKeys.every((v): v is string => typeof v === "string" && !!key(v)) ||
        !jwks || !Array.isArray(jwks.keys) || jwks.keys.length < 1 || jwks.keys.length > 4) return null;
    const kids = new Set<string>();
    for (const entry of jwks.keys) {
      if (!entry || typeof entry !== "object") return null;
      const k = entry as Record<string, unknown>;
      if (k.kty !== "RSA" || k.alg !== "RS256" || k.use !== "sig" ||
          typeof k.kid !== "string" || !k.kid || kids.has(k.kid) ||
          typeof k.n !== "string" || Buffer.from(k.n, "base64url").length < 256 ||
          !["e", "d", "p", "q", "dp", "dq", "qi"].every(part => typeof k[part] === "string" && !!k[part]) ||
          "key_ops" in k) return null;
      kids.add(k.kid);
    }
    const secrets = [storageKey, csrfKey, linkKey].map(k => k.toString("base64url")).concat(cookieKeys, linkClientSecret);
    if (new Set(secrets).size !== secrets.length) return null;
    return {
      policy: { issuer: issuer.href, resource: resource.href, mcpClientId, mcpRedirectUri: redirect, linkClientId,
        linkClientSecret, linkRedirectUri: issuer.origin + "/api/mcp/connect/callback", jwks, cookieKeys },
      storage: { issuer: issuer.href, mcpClientId, linkClientId, encryptionKey: storageKey },
      csrfKey, trustHttpsProxy: env.BUILDMIND_MCP_ISSUER_HTTPS_PROXY_VERIFIED === "1",
    };
  } catch { return null; }
}
