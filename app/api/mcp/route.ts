import { allowedRequest, getMcpConfig, MCP_NO_STORE as noStore } from "@/lib/server/mcp/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

export async function POST(request: Request) {
  const config = getMcpConfig();
  // Default-off installations should not load protocol, JOSE or intelligence
  // modules just because a crawler probes this endpoint.
  if (!config) return Response.json({ error: "Not found." }, { status: 404, headers: noStore });
  const { handleMcpPost } = await import("@/lib/server/mcp/http");
  return handleMcpPost(request, config);
}
function unsupported(request: Request) {
  const config = getMcpConfig();
  if (!config) return new Response(null, { status: 404, headers: noStore });
  if (!allowedRequest(request, config)) return new Response(null, { status: 403, headers: noStore });
  // Stateless, JSON-response mode: no persistent SSE session or background service.
  return new Response(null, { status: 405, headers: { ...noStore, Allow: "POST" } });
}
export const GET = unsupported;
export const DELETE = unsupported;
