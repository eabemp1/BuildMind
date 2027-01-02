import { monthlyBudgetCents } from "./openaiBudget";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type VoiceProvider = Readonly<{ key: string; sharedBudget: boolean }>;

/** Never silently fall back to the primary key. Explicit shared mode is
 * restricted to a single allowlisted pilot owner and the existing paid budget. */
export function resolveVoiceReflectionProvider(env: Record<string, string | undefined> = process.env): VoiceProvider | null {
  if (typeof window !== "undefined" || env.VOICE_REFLECTION_PILOT !== "1") return null;
  const primary = env.OPENAI_API_KEY?.trim();
  const dedicated = env.VOICE_REFLECTION_OPENAI_KEY?.trim();
  if (env.VOICE_REFLECTION_USE_PRIMARY_KEY === "1") {
    const owners = (env.VOICE_REFLECTION_PILOT_USERS ?? "").split(",").map(s => s.trim()).filter(Boolean);
    if (owners.length !== 1 || !UUID.test(owners[0]) || !primary || dedicated || env.OPENAI_FIRST !== "on" || !monthlyBudgetCents(env)) return null;
    return { key: primary, sharedBudget: true };
  }
  // A duplicated primary credential must not bypass the shared spending ledger.
  if (!dedicated || dedicated === primary) return null;
  return { key: dedicated, sharedBudget: false };
}
