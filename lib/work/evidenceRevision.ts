export type ReviewedEvidence = {
  kind: string; status: string; note: string; source: string | null; source_date: string | null;
};

/** Same private review snapshot in the browser and server. Do not send the original note as part of Work. */
export async function evidenceRevision(row: ReviewedEvidence): Promise<string> {
  const input = JSON.stringify([row.kind, row.status, row.note, row.source ?? "", row.source_date]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
