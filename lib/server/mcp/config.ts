/** Disabled unless a separately verified, resource-bound OAuth issuer and
 * explicit app grant flow are configured. Never accept ambient cookies or the
 * existing Supabase session JWTs as MCP credentials. */
export const MCP_SCOPE = "buildmind:read";
export const MCP_PATH = "/api/mcp";
export const MCP_METADATA_PATH = "/.well-known/oauth-protected-resource/api/mcp";
export type McpConfig = {
  resource: string;
  metadata: string;
  issuer: string;
  jwks: URL;
  clientId: string;
  allowedOrigins: ReadonlySet<string>;
};

function secureUrl(value: string | undefined): URL | null {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.search && !url.hash ? url : null;
  } catch { return null; }
}
export function getMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig | null {
  if (env.BUILDMIND_MCP_ENABLED !== "1" || env.BUILDMIND_MCP_ISSUER_ISOLATED !== "1") return null;
  const resource = secureUrl(env.BUILDMIND_MCP_RESOURCE);
  const issuer = secureUrl(env.BUILDMIND_MCP_ISSUER);
  const jwks = secureUrl(env.BUILDMIND_MCP_JWKS_URL);
  const supabase = secureUrl(env.NEXT_PUBLIC_SUPABASE_URL);
  const clientId = env.BUILDMIND_MCP_CLIENT_ID;
  // Fail closed if the existing server-side DB auth/rate limit path is unavailable.
  // Supabase session/OAuth JWTs may unlock other existing web/API surfaces;
  // this version only accepts a resource issuer isolated from that identity server.
  if (!resource || resource.pathname !== MCP_PATH || !issuer || !jwks ||
      jwks.origin !== issuer.origin || !supabase || issuer.origin === supabase.origin ||
      !env.SUPABASE_SERVICE_ROLE_KEY || !clientId || clientId.length > 256 ||
      /\s/.test(clientId)) return null;
  const allowedOrigins = new Set([resource.origin, "https://chatgpt.com"]);
  return {
    resource: resource.href,
    metadata: new URL(MCP_METADATA_PATH, resource).href,
    issuer: issuer.href.replace(/\/$/, ""),
    jwks,
    clientId,
    allowedOrigins,
  };
}
export function protectedResourceMetadata(config: McpConfig) {
  return {
    resource: config.resource,
    authorization_servers: [config.issuer],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
  };
}
export function authChallenge(config: McpConfig, error?: "invalid_token" | "insufficient_scope") {
  return `Bearer resource_metadata="${config.metadata}", scope="${MCP_SCOPE}"${error ? `, error="${error}"` : ""}`;
}
export function allowedRequest(request: Request, config: McpConfig) {
  const host = (request.headers.get("host") ?? new URL(request.url).host).toLowerCase();
  const origin = request.headers.get("origin");
  return host === new URL(config.resource).host.toLowerCase() &&
    (!origin || config.allowedOrigins.has(origin));
}
