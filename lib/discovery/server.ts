import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createHash } from "crypto";
import { discoveryEnabled } from "./flag";
import { RESEARCH_RULES } from "./research";

/** Every Discovery route starts here: flag off is a plain 404 (as if the route did not exist), then sign-in. */
export async function discoveryGuard(): Promise<{ res: NextResponse } | { userId: string }> {
  if (!discoveryEnabled()) return { res: NextResponse.json({ ok: false, error: "Not found" }, { status: 404 }) };
  const user = await getRouteUser();
  if (!user) return { res: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }) };
  if (!hasAdminEnv()) return { res: NextResponse.json({ ok: false, error: "Not available." }, { status: 503 }) };
  return { userId: user.userId };
}

/** The key a saved result is stored and found under: the route's assumptions plus the evidence rules version. */
export const researchKey = (fingerprint: string) => createHash("sha1").update(`${fingerprint}|rules${RESEARCH_RULES}`).digest("hex").slice(0, 12);
