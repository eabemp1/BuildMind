import { getMcpIssuerConfig, validLinkEnvironment, type McpConfig } from "./config";
export const LINK_PAGE = "/settings/chatgpt";
export const LINK_ENDPOINT = "/api/mcp/connect";
export const LINK_CALLBACK = "/api/mcp/connect/callback";
export const LINK_COOKIE = "__Host-bm-mcp-link";
export const LINK_TTL_SECONDS = 300;
export const LINK_RESPONSE_HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export type LinkConfig = {
  mcp: McpConfig;
  origin: string;
  redirectUri: string;
  linkClientId: string;
  linkClientSecret: string;
  cookieKey: Uint8Array;
};

export function getConnectionOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    const url = new URL(env.BUILDMIND_MCP_RESOURCE ?? "");
    if (url.protocol !== "https:" || url.pathname !== "/api/mcp" ||
      url.username || url.password || url.search || url.hash || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
    return url.origin;
  } catch { return null; }
}
export function getLinkConfig(env: NodeJS.ProcessEnv = process.env): LinkConfig | null {
  if (env.BUILDMIND_MCP_ACCOUNT_LINK_ENABLED !== "1" || env.BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED !== "1") return null;
  const mcp = getMcpIssuerConfig(env);
  const origin = getConnectionOrigin(env);
  const linkClientId = env.BUILDMIND_MCP_LINK_CLIENT_ID;
  const linkClientSecret = env.BUILDMIND_MCP_LINK_CLIENT_SECRET;
  const cookieSecret = env.BUILDMIND_MCP_LINK_COOKIE_KEY;
  if (!mcp || !origin || !linkClientId || !linkClientSecret || !cookieSecret ||
      !validLinkEnvironment(env, mcp.clientId)) return null;
  const cookieKey = Buffer.from(cookieSecret, "base64url");
  if (cookieKey.length !== 32 || cookieKey.toString("base64url") !== cookieSecret) return null;
  return { mcp, origin, redirectUri: origin + LINK_CALLBACK, linkClientId, linkClientSecret, cookieKey };
}
export function validConnectionRequest(request: Request, origin: string, post: boolean) {
  const host = (request.headers.get("host") ?? new URL(request.url).host).toLowerCase();
  if (host !== new URL(origin).host.toLowerCase() || request.headers.has("authorization")) return false;
  // No CORS and no ambient OAuth bearer as a website session. A form POST
  // must have the exact same origin; a GET only receives the OAuth response.
  return !post || request.headers.get("origin") === origin;
}
