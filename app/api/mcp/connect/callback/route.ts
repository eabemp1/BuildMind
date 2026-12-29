import { getLinkConfig, LINK_RESPONSE_HEADERS } from "@/lib/server/mcp/linkConfig";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;
export async function GET(request: Request) {
  const config = getLinkConfig();
  if (!config) return new Response(null, { status: 404, headers: LINK_RESPONSE_HEADERS });
  const { handleLinkCallback } = await import("@/lib/server/mcp/linkHttp");
  return handleLinkCallback(request, config);
}
