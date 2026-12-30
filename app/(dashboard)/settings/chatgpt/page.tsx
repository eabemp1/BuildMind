import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getBrowserPrincipal } from "@/lib/server/mcp/browserPrincipal";
import { getConnectionOrigin, getLinkConfig, LINK_COOKIE, LINK_ENDPOINT } from "@/lib/server/mcp/linkConfig";
import { readAttempt } from "@/lib/server/mcp/linkProof";
import { makeLinkStore } from "@/lib/server/mcp/linkStore";
import { createAdminClient } from "@/lib/supabase/admin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const messages: Record<string, string> = {
  connected: "Connection approved. Reconnect in ChatGPT so a new access token is issued after this consent.",
  disconnected: "BuildMind has revoked further reads from connected ChatGPT accounts.",
  cancelled: "Connection cancelled. No new access was granted.",
  connection_failed: "The connection could not be verified. Please start again, or contact support.",
};
function Action({ intent, label }: { intent: string; label: string }) {
  return (
    <form method="post" action={LINK_ENDPOINT}>
      <input type="hidden" name="intent" value={intent} />
      <button type="submit" style={{ border: "1px solid var(--bm-border)", borderRadius: 10, background: "var(--bm-bg3)", color: "var(--bm-text1)", padding: "12px 18px", cursor: "pointer", fontWeight: 600 }}>{label}</button>
    </form>
  );
}
export default async function ChatGptConnectionPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const origin = getConnectionOrigin();
  if (!origin) notFound();
  const principal = await getBrowserPrincipal();
  if (!principal) redirect("/auth/login");
  const store = makeLinkStore(createAdminClient());
  const config = getLinkConfig();
  const query = await searchParams;
  let state: { active: boolean; revoked: boolean } | null = null;
  let verified = false;
  try {
    state = await store.status(principal);
    if (config) {
      const attempt = await readAttempt((await cookies()).get(LINK_COOKIE)?.value ?? null, principal, config);
      verified = !!attempt && await store.verified(attempt);
    }
  } catch { /* fail closed and show unavailable without exposing details */ }
  const statusMessage = typeof query.status === "string" && Object.hasOwn(messages, query.status) &&
    (query.status !== "connected" || state?.active === true) &&
    (query.status !== "disconnected" || state?.active === false) ? messages[query.status] : null;
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "28px 16px", color: "var(--bm-text1)" }}>
      <Link href="/settings?tab=integrations">Back to connected apps</Link>
      <h1 style={{ fontSize: 28, margin: "20px 0 12px" }}>ChatGPT connection</h1>
      <p>Connect your existing BuildMind account only if you want ChatGPT to read the project information you request. This does not change your BuildMind login or subscription.</p>
      {statusMessage && <p role="status">{statusMessage}</p>}
      <section style={{ border: "1px solid var(--bm-border)", borderRadius: 14, background: "var(--bm-bg2)", padding: 18, margin: "18px 0" }}>
        <h2>What can be shared</h2>
        <ul>
          <li>Project names and stages.</li>
          <li>Saved Today action, rationale, time estimate and saved date.</li>
          <li>Stage readiness, evidence gaps, milestone/task counts and reflection confidence summaries.</li>
        </ul>
        <p>No messages, payments, project edits, raw reflection notes or credentials. Project names and saved recommendations can contain sensitive text; information already returned to ChatGPT is subject to that service's settings.</p>
      </section>
      {!state ? <p role="alert">Connection service unavailable. Please try again later.</p> : (
        <>
          <p><strong>{state.active ? "Connected" : "Not connected"}</strong></p>
          {verified && config ? (
            <section aria-label="Confirm connection">
              <h2>Approve read-only access?</h2>
              <p>Your connection identity has been verified. Approving creates a BuildMind grant for the verified identity. No grant is created unless you approve.</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                <Action intent="approve" label="Approve read-only access" />
                <Action intent="cancel" label="Cancel connection" />
              </div>
            </section>
          ) : config && !state.active ? (
            <section>
              {state.revoked && <p>A previously disconnected identity cannot be reactivated until old authorization refresh credentials are safely invalidated.</p>}
              <Action intent="begin" label="Verify your connection identity" />
            </section>
          ) : !config && !state.active ? <p>New connections are not yet available.</p> : null}
          {state.active && <section style={{ marginTop: 24 }}>
            <h2>Disconnect ChatGPT</h2>
            <p>Stop future BuildMind reads for all of your connected ChatGPT identities. This does not delete any information already shared elsewhere.</p>
            <Action intent="disconnect" label="Disconnect ChatGPT" />
          </section>}
        </>
      )}
    </main>
  );
}
