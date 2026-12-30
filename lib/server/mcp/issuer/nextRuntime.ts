import type { IncomingMessage, ServerResponse } from "node:http";
import { createServerClient, parseCookieHeader, serializeCookieHeader, type CookieOptions } from "@supabase/ssr";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimitAsync } from "@/lib/server/rateLimit";
import { verifyBrowserPrincipal } from "../browserPrincipal";
import { makeIssuerHandler } from "./http";
import { createIssuerProvider } from "./provider";
import { getIssuerRuntime } from "./runtimeConfig";
import { makeIssuerStorage, supabaseIssuerRpc } from "./store";

// The same authoritative browser verification as the existing App Router link
// flow. Cookie changes from Supabase refresh are appended, not overwritten.
async function principal(req: IncomingMessage, res: ServerResponse) {
  if (req.headers.authorization !== undefined) return null;
  try {
    const rawCookies = req.headers.cookie ?? "";
    if (rawCookies.length > 24576) return null;
    const names = rawCookies.split(";").map(s => s.split("=", 1)[0].trim()).filter(Boolean);
    if (new Set(names).size !== names.length) return null;
    const parsed = parseCookieHeader(rawCookies);
    const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookies: {
        getAll: () => parsed,
        setAll: (changes: Array<{ name: string; value: string; options: CookieOptions }>) => {
          const previous = res.getHeader("Set-Cookie");
          const prior = Array.isArray(previous) ? previous.map(String) : previous ? [String(previous)] : [];
          for (const change of changes) {
            const index = parsed.findIndex(c => c.name === change.name);
            if (index >= 0) parsed[index] = { name: change.name, value: change.value };
            else parsed.push({ name: change.name, value: change.value });
          }
          res.setHeader("Set-Cookie", [...prior, ...changes.map(c => serializeCookieHeader(c.name, c.value, { ...c.options, secure: true }))]);
        },
      },
    });
    return await verifyBrowserPrincipal(client);
  } catch { return null; }
}
let handler: ReturnType<typeof makeIssuerHandler> | undefined;
export function getNextIssuerHandler() {
  if (handler) return handler;
  const runtime = getIssuerRuntime();
  if (!runtime) return null;
  try {
    const db = createAdminClient();
    const store = makeIssuerStorage(runtime.storage, supabaseIssuerRpc(db));
    const provider = createIssuerProvider(runtime.policy, store);
    handler = makeIssuerHandler(runtime, {
      provider, principal, subject: store.subject, claim: store.claimInteraction,
      async granted(userId, subject) {
        const { data, error } = await db.from("chatgpt_mcp_grants")
          .select("user_id").eq("user_id", userId).eq("subject", subject)
          .eq("issuer", runtime.policy.issuer).eq("client_id", runtime.policy.mcpClientId)
          .is("revoked_at", null).maybeSingle();
        return !error && data?.user_id === userId;
      },
      // Shared endpoint-wide limit protects anonymous entry points independent
      // of attacker-supplied forwarding headers. Authenticated interactions
      // also have a distinct account-level budget.
      async rate(key) {
        return (await rateLimitAsync("mcp-issuer:" + key, key === "global" ? 120 : 30, 60_000, { failClosed: true })).ok;
      },
    });
    return handler;
  } catch { return null; }
}
