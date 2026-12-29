import { handleLinkPost } from "@/lib/server/mcp/linkHttp";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;
export function POST(request: Request) { return handleLinkPost(request); }
