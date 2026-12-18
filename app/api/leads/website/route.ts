import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { rateLimitAsync } from "@/lib/server/rateLimit";
import { importCustomerWebsite, normalizeCustomerWebsite } from "@/lib/leads/website";

export const runtime = "nodejs";
export const maxDuration = 15;

export async function POST(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return NextResponse.json({ ok: false }, { status: 415 });
  }
  const { website } = await request.json().then((body: unknown) =>
    body && typeof body === "object" && "website" in body ? body : { website: null },
  ).catch(() => ({ website: null }));
  if (!normalizeCustomerWebsite(website)) return NextResponse.json({ ok: false }, { status: 400 });
  const limit = await rateLimitAsync(`find-customers-website:${user.userId}`, 10, 60 * 60 * 1000, { failClosed: true });
  if (!limit.ok) return NextResponse.json({ ok: false }, { status: 429 });
  const result = await importCustomerWebsite(website);
  return result ? NextResponse.json({ ok: true, ...result }) : NextResponse.json({ ok: false }, { status: 422 });
}
