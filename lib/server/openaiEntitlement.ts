/**
 * Paid model admission. Never trust a caller-provided user id, local-storage
 * plan, user_metadata, trial access, an admin flag, or a client header.
 * Only a verified Supabase session and a current provider-backed paid period
 * can spend the OpenAI budget. Unknown/expired/grace/legacy rows fail closed.
 */
type PaidRow = { plan?: unknown; status?: unknown; provider?: unknown;
  provider_reference?: unknown; current_period_start?: unknown; current_period_end?: unknown };

export function hasCurrentPaidPeriod(row: PaidRow | null | undefined, now = Date.now()): boolean {
  if (!row || row.plan !== "builder" || row.status !== "active" ||
      (row.provider !== "paystack" && row.provider !== "polar" && row.provider !== "paystack_momo") ||
      typeof row.provider_reference !== "string" || !row.provider_reference.trim() ||
      typeof row.current_period_start !== "string" || typeof row.current_period_end !== "string") return false;
  const start = Date.parse(row.current_period_start);
  const end = Date.parse(row.current_period_end);
  return Number.isFinite(start) && Number.isFinite(end) && start <= now && now < end && start < end;
}

export async function canUsePaidOpenAI(): Promise<boolean> {
  if (typeof window !== "undefined") return false;
  const signal = AbortSignal.timeout(2500);
  let onAbort: (() => void) | undefined;
  try {
    const deadline = new Promise<boolean>(resolve => {
      onAbort = () => resolve(false);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const check = async (): Promise<boolean> => {
      const [{ headers }, { createClient }, { createAdminClient }] = await Promise.all([
        import("next/headers"), import("@/lib/supabase/server"), import("@/lib/supabase/admin"),
      ]);
      const requestHeaders = await headers();
      const authorization = requestHeaders.get("authorization");
      const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (authorization && !bearer) return false;
      const supabase = await createClient();
      // getUser verifies the credential with Supabase Auth. Do not use
      // getSession or accept user IDs/plan claims from request input.
      const { data, error } = bearer ? await supabase.auth.getUser(bearer) : await supabase.auth.getUser();
      if (error || !data?.user?.id || signal.aborted) return false;
      const result = await createAdminClient().from("subscriptions")
        .select("plan,status,provider,provider_reference,current_period_start,current_period_end")
        .eq("user_id", data.user.id).abortSignal(signal).maybeSingle();
      return !result.error && !signal.aborted && hasCurrentPaidPeriod(result.data as PaidRow | null);
    };
    return await Promise.race([check(), deadline]);
  } catch { return false; }
  finally { if (onAbort) signal.removeEventListener("abort", onAbort); }
}
