// The portal's domain challenge is intentionally public. Never commit the
// challenge token; configure it only when domain verification is requested.
export const dynamic = "force-dynamic";
export function GET() {
  const token = process.env.BUILDMIND_OPENAI_DOMAIN_CHALLENGE;
  const headers = { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" };
  if (!token || !/^[!-~]{1,512}$/.test(token)) return new Response(null, { status: 404, headers });
  return new Response(token, { headers });
}
