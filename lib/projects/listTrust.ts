/** The last owner-scoped successful list is allowed for viewing, never for authorizing new work. */
export function projectListTrust(input: {
  hasData: boolean; isLoading: boolean; isFetching: boolean; isError: boolean;
  projectCount: number; planVerified: boolean; maxProjects: number;
}) {
  const fresh = input.hasData && !input.isLoading && !input.isFetching && !input.isError;
  const unlimited = input.maxProjects === -1 || input.maxProjects === Infinity;
  const limitKnown = fresh && input.planVerified;
  return {
    fresh,
    status: fresh ? "ready" as const : input.hasData ? "stale" as const : input.isLoading || input.isFetching ? "loading" as const : "unavailable" as const,
    confirmedEmpty: fresh && input.projectCount === 0,
    limitKnown,
    canCreate: limitKnown && (unlimited || input.projectCount < input.maxProjects),
    atLimit: limitKnown && !unlimited && input.projectCount >= input.maxProjects,
  };
}

export type ProjectHealth = "completed" | "healthy" | "at-risk" | "stalled" | "unknown";
export function deriveProjectHealth(
  s: { tasksCompleted?: number | null; tasksTotal?: number | null },
  engagement: "healthy" | "at-risk" | "stalled" | undefined,
): ProjectHealth {
  if (typeof s.tasksTotal === "number" && s.tasksTotal > 0 && s.tasksCompleted === s.tasksTotal) return "completed";
  return engagement ?? "unknown";
}
