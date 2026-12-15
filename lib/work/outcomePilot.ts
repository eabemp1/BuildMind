// Server-side policy. Only pass its boolean decision to client components.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function workOutcomePilotEnabledFor(userId: string | undefined): boolean {
  if (process.env.WORK_OUTCOME_LINEAGE !== "1" || !userId || !UUID.test(userId)) return false;
  const ids = (process.env.WORK_OUTCOME_PILOT_USERS ?? "").split(",").map(id => id.trim().toLowerCase());
  return ids.every(id => UUID.test(id)) && ids.includes(userId.toLowerCase());
}
