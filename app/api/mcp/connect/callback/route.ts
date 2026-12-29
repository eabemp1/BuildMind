import { handleLinkCallback } from "@/lib/server/mcp/linkHttp";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;
export function GET(request: Request) { return handleLinkCallback(request); }
