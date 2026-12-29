import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimitAsync } from "@/lib/server/rateLimit";
import { allowedRequest, authChallenge, getMcpConfig, type McpConfig } from "./config";
import { bearerToken, findMcpPrincipal, verifyMcpIdentity } from "./auth";
import { makeMcpData, type McpData } from "./data";
import { serveMcp } from "./server";

const MAX_BYTES = 16 * 1024;
export const noStore = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
function response(message: string, status: number, headers: Record<string, string> = {}) {
  return Response.json({ error: message }, { status, headers: { ...noStore, ...headers } });
}
async function boundedBody(request: Request): Promise<unknown> {
  const stated = request.headers.get("content-length");
  if (stated !== null && (!/^\d+$/.test(stated) || Number(stated) > MAX_BYTES)) throw new RangeError();
  if (!request.body) throw new SyntaxError();
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0, content = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new RangeError();
      }
      content += decoder.decode(value, { stream: true });
    }
    return JSON.parse(content + decoder.decode());
  } finally { reader.releaseLock(); }
}

type Dependencies = {
  authorize: (token: string, config: McpConfig) => Promise<{ data: McpData } | "limited" | null>;
};
const dependencies: Dependencies = {
  async authorize(token, config) {
    const identity = await verifyMcpIdentity(token, config);
    if (!identity) return null;
    const db = createAdminClient();
    const principal = await findMcpPrincipal(db, identity);
    if (!principal) return null;
    // Existing distributed atomic Supabase rate limiter, no new service.
    const limit = await rateLimitAsync(`mcp-read:${principal.userId}`, 30, 60_000, { failClosed: true });
    if (!limit.ok) return "limited";
    return { data: makeMcpData(db, principal) };
  },
};

export async function handleMcpPost(request: Request, config = getMcpConfig(), deps: Dependencies = dependencies) {
  if (!config) return response("Not found.", 404);
  if (!allowedRequest(request, config)) return response("Forbidden origin or host.", 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return response("Content-Type must be application/json.", 415);
  }
  let body: unknown;
  try { body = await boundedBody(request); }
  catch (error) { return response(error instanceof RangeError ? "Request exceeds 16 KiB." : "Invalid JSON.", error instanceof RangeError ? 413 : 400); }
  // No batches (each HTTP operation has exactly one auth decision).
  if (!body || typeof body !== "object" || Array.isArray(body)) return response("Expected one JSON-RPC message.", 400);
  const message = body as Record<string, unknown>;
  // Only control-plane methods are public. Reject invalid method shapes early.
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") return response("Invalid JSON-RPC message.", 400);
  let data: McpData | null = null;
  if (message.method === "tools/call") {
    const token = bearerToken(request.headers.get("authorization"));
    if (!token) return response("BuildMind account connection required.", 401, { "WWW-Authenticate": authChallenge(config) });
    try {
      const authorized = await deps.authorize(token, config);
      if (authorized === "limited") return response("Rate limit exceeded; try again later.", 429, { "Retry-After": "60" });
      if (!authorized) return response("Invalid or revoked BuildMind account connection.", 401, { "WWW-Authenticate": authChallenge(config, "invalid_token") });
      data = authorized.data;
    } catch {
      return response("BuildMind authorization is temporarily unavailable.", 503);
    }
  }
  const publicMethods = new Set(["initialize", "notifications/initialized", "notifications/cancelled", "ping", "tools/list"]);
  if (message.method !== "tools/call" && !publicMethods.has(message.method)) return response("Unsupported MCP method.", 400);
  try {
    const result = await serveMcp(request, body, config, data);
    const headers = new Headers(result.headers);
    for (const [key, value] of Object.entries(noStore)) headers.set(key, value);
    return new Response(result.body, { status: result.status, headers });
  } catch {
    return response("BuildMind MCP is temporarily unavailable.", 503);
  }
}
