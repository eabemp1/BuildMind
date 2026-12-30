import { getConnectionOrigin, LINK_RESPONSE_HEADERS } from "@/lib/server/mcp/linkConfig";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;
export async function POST(request: Request) {
  const origin = getConnectionOrigin();
  if (!origin) return new Response(null, { status: 404, headers: LINK_RESPONSE_HEADERS });
  // Disconnect remains available even if the issuer/link flag is disabled.
  const { handleLinkPost } = await import("@/lib/server/mcp/linkHttp");
  return handleLinkPost(request, origin);
}
