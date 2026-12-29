import { handleMcpPost, noStore } from "@/lib/server/mcp/http";
import { allowedRequest, getMcpConfig } from "@/lib/server/mcp/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

export function POST(request: Request) { return handleMcpPost(request); }
function unsupported(request: Request) {
  const config = getMcpConfig();
  if (!config) return new Response(null, { status: 404, headers: noStore });
  if (!allowedRequest(request, config)) return new Response(null, { status: 403, headers: noStore });
  // Stateless, JSON-response mode: no persistent SSE session or background service.
  return new Response(null, { status: 405, headers: { ...noStore, Allow: "POST" } });
}
export const GET = unsupported;
export const DELETE = unsupported;
