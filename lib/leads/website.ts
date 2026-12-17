import { Resolver } from "node:dns/promises";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";
import { factsFromDigest } from "@/lib/break/domain";
import { digestHtml } from "@/lib/pageReader";

const MAX_HTML_BYTES = 250_000;
const TIMEOUT_MS = 6000;
const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) blocked.addSubnet(address, prefix);

export function normalizeCustomerWebsite(raw: unknown): URL | null {
  if (typeof raw !== "string") return null;
  const input = raw.trim();
  if (!input || input.length > 240 || /[\s\\]/.test(input)) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    if (isIP(host) || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/.test(host)
      || /\.(?:localhost|local|internal|home|lan)$/.test(host)) return null;
    return new URL(`https://${host}/`);
  } catch { return null; }
}

async function readPublicHomepage(url: URL): Promise<string> {
  // Pin TLS to the checked DNS address rather than resolving again at connect time.
  // No redirects, cookies, third-party search, or model calls are permitted.
  const resolver = new Resolver({ timeout: 2500, tries: 1 });
  const addresses = await resolver.resolve4(url.hostname);
  if (!addresses.length || addresses.some((address) => isIP(address) !== 4 || blocked.check(address))) return "";
  return new Promise((resolve, reject) => {
    const req = get(url, {
      agent: false,
      family: 4,
      lookup: (_host, _options, callback) => callback(null, addresses[0], 4),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "BuildMindWebsiteImport/1.0" },
    }, (response) => {
      if (response.statusCode !== 200 || !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) {
        response.destroy();
        resolve("");
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("error", reject);
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_HTML_BYTES) { response.destroy(); resolve(""); return; }
        chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("error", reject);
  });
}

export async function importCustomerWebsite(raw: unknown, read = readPublicHomepage): Promise<{ name: string; description: string } | null> {
  const url = normalizeCustomerWebsite(raw);
  if (!url) return null;
  try {
    const html = await read(url);
    if (!html) return null;
    const digest = digestHtml(url.href, html);
    // Reuse Break My Startup's literal (non-model) extraction.
    const name = (digest.title || digest.headings[0] || "").trim().slice(0, 80);
    const description = factsFromDigest(digest).idea;
    return name || description ? { name, description } : null;
  } catch { return null; }
}
