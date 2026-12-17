import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimitAsync } from "@/lib/server/rateLimit";
import { getPostHogSnapshot, PostHogImport, PostHogSnapshotSchema } from "@/lib/integrations/posthogSnapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const TABLE = "posthog_project_snapshots";
const ProjectID = z.string().uuid();
const Body = PostHogImport.extend({ buildmindProjectId: ProjectID }).strict();

function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

const projectParam = (request: Request) => ProjectID.safeParse(new URL(request.url).searchParams.get("projectId"));
const sameOrigin = (request: Request) => request.headers.get("origin") === new URL(request.url).origin;

async function auth() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  return error || !user ? null : user.id;
}

async function ownerProject(db: ReturnType<typeof createAdminClient>, userId: string, projectId: string) {
  const { data, error } = await db.from("projects").select("id").eq("id", projectId).eq("user_id", userId).maybeSingle();
  if (error) return "unavailable";
  return data?.id === projectId ? "ok" : "not_found";
}

export async function GET(request: Request) {
  const enabled = process.env.POSTHOG_SNAPSHOT_ENABLED === "1";
  try {
    const userId = await auth();
    if (!userId) return enabled ? json({ error: "Sign in first." }, 401) : json({ error: "Not available." }, 404);
    const db = createAdminClient();
    if (!new URL(request.url).searchParams.has("projectId")) {
      if (!enabled) {
        // After rollback, only surface existing snapshots that the user still owns.
        const { data, error } = await db.from(TABLE).select("project:projects!inner(id,name)")
          .eq("user_id", userId).eq("project.user_id", userId).order("updated_at", { ascending: false }).limit(50);
        if (error || !data?.length) return json({ error: "Not available." }, 404);
        return json({ projects: data.map(row => row.project), importsEnabled: false });
      }
      const { data, error } = await db.from("projects").select("id,name").eq("user_id", userId).order("updated_at", { ascending: false }).limit(50);
      return error ? json({ error: "Projects could not be read." }, 503) : json({ projects: data ?? [], importsEnabled: true });
    }
    const p = projectParam(request);
    if (!p.success) return json({ error: "Choose a BuildMind project." }, 400);
    const owner = await ownerProject(db, userId, p.data);
    if (owner !== "ok") return json({ error: owner === "unavailable" ? "Project could not be verified." : "Project not found." }, owner === "unavailable" ? 503 : 404);
    const { data, error } = await db.from(TABLE).select("snapshot").eq("project_id", p.data).eq("user_id", userId).maybeSingle();
    if (error) return json({ error: "Snapshot unavailable." }, 503);
    if (!data) return json({ snapshot: null });
    const snapshot = PostHogSnapshotSchema.safeParse(data.snapshot);
    return snapshot.success ? json({ snapshot: snapshot.data }) : json({ error: "Snapshot unavailable." }, 503);
  } catch { return json({ error: "Snapshot unavailable." }, 503); }
}

export async function POST(request: Request) {
  if (process.env.POSTHOG_SNAPSHOT_ENABLED !== "1") return json({ error: "Not available." }, 404);
  if (!sameOrigin(request)) return json({ error: "Origin is not allowed." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Invalid request." }, 400);
  try {
    const userId = await auth();
    if (!userId) return json({ error: "Sign in first." }, 401);
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "Choose a project, cloud region and dedicated PostHog query key." }, 400);
    const { buildmindProjectId, ...source } = parsed.data;
    const db = createAdminClient();
    const owner = await ownerProject(db, userId, buildmindProjectId);
    if (owner !== "ok") return json({ error: owner === "unavailable" ? "Project could not be verified." : "Project not found." }, owner === "unavailable" ? 503 : 404);
    // Do not call the provider if the snapshot table is unavailable. Also cap fresh
    // successful imports for a project to one every five minutes.
    const current = await db.from(TABLE).select("updated_at").eq("project_id", buildmindProjectId).eq("user_id", userId).maybeSingle();
    if (current.error) return json({ error: "Snapshot storage is not available." }, 503);
    if (current.data && Date.now() - Date.parse(current.data.updated_at) < 300_000) return json({ error: "A snapshot was just imported. Wait five minutes before refreshing." }, 429);
    // Reserve an attempt before touching PostHog, including when the attempt will
    // fail at the provider. The existing RPC serializes admission across instances.
    const budget = await rateLimitAsync(`posthog-snapshot:${userId}:${buildmindProjectId}`, 1, 300_000, { failClosed: true });
    if (!budget.ok) return json({ error: "Import is unavailable or its attempt limit was reached. Try again in five minutes." }, 429);
    const result = await getPostHogSnapshot(source);
    if (!result.ok) {
      return result.error === "denied"
        ? json({ error: "PostHog did not grant access. Check the project ID, cloud region and query:read permission." }, 422)
        : json({ error: "PostHog did not return verified counts. Any existing snapshot was not changed." }, 502);
    }
    const { error } = await db.from(TABLE).upsert({
      user_id: userId, project_id: buildmindProjectId, snapshot: result.snapshot, updated_at: result.snapshot.importedAt,
    }, { onConflict: "user_id,project_id" });
    // No key, provider response, or other request material is written to the database.
    if (error) return json({ error: "Snapshot could not be saved." }, 503);
    return json({ snapshot: result.snapshot });
  } catch { return json({ error: "Snapshot could not be imported." }, 503); }
}

export async function DELETE(request: Request) {
  // Removal remains available after the rollout flag is turned off.
  if (!sameOrigin(request)) return json({ error: "Origin is not allowed." }, 403);
  try {
    const userId = await auth();
    if (!userId) return json({ error: "Sign in first." }, 401);
    const p = projectParam(request);
    if (!p.success) return json({ error: "Choose a BuildMind project." }, 400);
    const db = createAdminClient();
    const owner = await ownerProject(db, userId, p.data);
    if (owner !== "ok") return json({ error: owner === "unavailable" ? "Project could not be verified." : "Project not found." }, owner === "unavailable" ? 503 : 404);
    const { error } = await db.from(TABLE).delete().eq("project_id", p.data).eq("user_id", userId);
    return error ? json({ error: "Snapshot could not be removed." }, 503) : json({ ok: true });
  } catch { return json({ error: "Snapshot could not be removed." }, 503); }
}
