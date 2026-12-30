import { allowedRequest, getMcpConfig, protectedResourceMetadata } from "@/lib/server/mcp/config";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  const config = getMcpConfig();
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (!config) return new Response(null, { status: 404, headers });
  if (!allowedRequest(request, config)) return new Response(null, { status: 403, headers });
  return Response.json(protectedResourceMetadata(config), { headers });
}
