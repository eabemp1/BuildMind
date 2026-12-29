import type { NextApiRequest, NextApiResponse } from "next";
import { getNextIssuerHandler } from "@/lib/server/mcp/issuer/nextRuntime";

// The certified provider consumes the original Node HTTP stream. App Router
// Web Requests and Next's JSON body parser would break this protocol.
export const config = { api: { bodyParser: false, externalResolver: true } };
export default async function issuer(req: NextApiRequest, res: NextApiResponse) {
  const handler = getNextIssuerHandler();
  if (!handler) {
    res.setHeader("Cache-Control", "private, no-store");
    res.status(404).end();
    return;
  }
  await handler(req, res);
}
