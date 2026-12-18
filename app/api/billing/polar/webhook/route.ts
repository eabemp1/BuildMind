// Polar billing is on a release hold until the replacement projection
// and its database prerequisites can be enabled together. Do not acknowledge
// events as processed while this endpoint is inactive.
export function POST(): Response {
  return new Response(null, {
    status: 503,
    headers: { "Cache-Control": "no-store" },
  });
}
