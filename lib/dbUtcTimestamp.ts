/** Legacy BuildMind timestamp-without-time-zone values are stored as UTC.
 * Preserve the original precision, and never let the server's local timezone
 * silently shift a database revision or an evidence timestamp. */
export function dbUtcTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(v) ? v + "Z" : v;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(instant) || !Number.isFinite(Date.parse(instant))) return null;
  return instant;
}
