/** Preview billing requires its own trusted HTTPS database origin and explicit Sandbox. */
export function hasPolarSandboxPreview(): boolean {
  if (process.env.POLAR_SERVER?.trim() !== "sandbox") return false;
  const actual = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const expected = process.env.POLAR_SANDBOX_SUPABASE_ORIGIN?.trim();
  if (!actual || !expected) return false;
  try {
    const origin = new URL(actual);
    return origin.protocol === "https:" &&
      !origin.username && !origin.password && origin.pathname === "/" &&
      !origin.search && !origin.hash && origin.origin === expected;
  } catch {
    return false;
  }
}

/** The existing staging authorization does not activate any live Polar path. */
export function hasPolarLiveBilling(): boolean {
  return process.env.VERCEL_ENV === "production" &&
    process.env.POLAR_SERVER?.trim() === "production" &&
    process.env.POLAR_LIVE_BILLING === "1";
}
