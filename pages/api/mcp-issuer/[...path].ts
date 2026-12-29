import type { NextApiRequest, NextApiResponse } from "next";

// The certified provider consumes the original Node HTTP stream. App Router
// Web Requests and Next's JSON body parser would break this protocol.
export const config = { api: { bodyParser: false, externalResolver: true } };
export default async function issuer(req: NextApiRequest, res: NextApiResponse) {
  // Keep the certified OAuth provider/crypto/store out of memory when the
  // integration is disabled. The actual runtime still validates every flag,
  // secret, issuer, request host and TLS boundary before serving.
  if (process.env.BUILDMIND_MCP_FIRST_PARTY_ISSUER_ENABLED !== "1") {
    res.setHeader("Cache-Control", "private, no-store");
    res.status(404).end();
    return;
  }
  const { getNextIssuerHandler } = await import("@/lib/server/mcp/issuer/nextRuntime");
  const handler = getNextIssuerHandler();
  if (!handler) {
    res.setHeader("Cache-Control", "private, no-store");
    res.status(404).end();
    return;
  }
  await handler(req, res);
}
