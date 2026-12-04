/**
 * Evidence-first Discovery is off unless NEXT_PUBLIC_DISCOVERY_ENABLED is exactly "1".
 * Off means: no entry points, the pages and APIs answer 404, and nothing about existing projects changes.
 * Turning it off later loses no data: explorations stay stored and are simply not shown.
 */
export function discoveryEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_DISCOVERY_ENABLED === "1";
}
