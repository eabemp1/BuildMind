import * as oidc from "openid-client";
import { EncryptJWT, jwtDecrypt } from "jose";
import { createHash } from "node:crypto";
import { z } from "zod";
import { LINK_TTL_SECONDS, type LinkConfig } from "./linkConfig";

export type BrowserPrincipal = { userId: string; sessionId: string };
const randomValue = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);
const cookieSchema = z.strictObject({
  userId: z.string().uuid(), sessionId: z.string().uuid(),
  state: randomValue, verifier: randomValue, nonce: randomValue,
  issuer: z.string(), clientId: z.string(), linkClientId: z.string(),
  exp: z.number().int(), iat: z.number().int(),
});
export type LinkAttempt = z.infer<typeof cookieSchema>;
export function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export async function createAttempt(principal: BrowserPrincipal, config: LinkConfig, now = new Date()) {
  const iat = Math.floor(now.getTime() / 1000);
  const attempt: LinkAttempt = {
    ...principal, state: oidc.randomState(), verifier: oidc.randomPKCECodeVerifier(), nonce: oidc.randomNonce(),
    issuer: config.mcp.issuer, clientId: config.mcp.clientId, linkClientId: config.linkClientId,
    iat, exp: iat + LINK_TTL_SECONDS,
  };
  const cookie = await new EncryptJWT(attempt).setProtectedHeader({ alg: "dir", enc: "A256GCM", typ: "bm-mcp-link" })
    .encrypt(config.cookieKey);
  return { attempt, cookie };
}
export async function readAttempt(cookie: string | null, principal: BrowserPrincipal, config: LinkConfig, now = new Date()) {
  if (!cookie || cookie.length > 4096) return null;
  try {
    const { payload, protectedHeader } = await jwtDecrypt(cookie, config.cookieKey, {
      keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
      requiredClaims: ["iat", "exp"], currentDate: now, maxTokenAge: LINK_TTL_SECONDS,
    });
    if (protectedHeader.typ !== "bm-mcp-link") return null;
    const parsed = cookieSchema.safeParse(payload);
    if (!parsed.success) return null;
    const a = parsed.data;
    return a.userId === principal.userId && a.sessionId === principal.sessionId &&
      a.issuer === config.mcp.issuer && a.clientId === config.mcp.clientId &&
      a.linkClientId === config.linkClientId && a.exp - a.iat === LINK_TTL_SECONDS ? a : null;
  } catch { return null; }
}

function sameIssuerEndpoint(endpoint: unknown, config: LinkConfig) {
  if (typeof endpoint !== "string") return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && url.origin === new URL(config.mcp.issuer).origin &&
      !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
export function validateIssuerMetadata(meta: oidc.ServerMetadata, config: LinkConfig) {
  return meta.issuer === config.mcp.issuer &&
    sameIssuerEndpoint(meta.authorization_endpoint, config) &&
    sameIssuerEndpoint(meta.token_endpoint, config) &&
    meta.jwks_uri === config.mcp.jwks.href &&
    meta.code_challenge_methods_supported?.includes("S256") === true &&
    meta.response_types_supported?.includes("code") === true &&
    meta.subject_types_supported?.includes("public") === true &&
    meta.id_token_signing_alg_values_supported?.some(alg => alg === "RS256" || alg === "ES256") === true &&
    meta.token_endpoint_auth_methods_supported?.includes("client_secret_basic") === true;
}
export async function discoverLinkProvider(config: LinkConfig, customFetch?: oidc.CustomFetch) {
  // The provider is deployment config, never a model/user-controlled URL.
  const provider = await oidc.discovery(new URL(config.mcp.issuer), config.linkClientId, {
    redirect_uris: [config.redirectUri], token_endpoint_auth_method: "client_secret_basic",
    response_types: ["code"], grant_types: ["authorization_code"], subject_type: "public",
    id_token_signed_response_alg: "RS256",
  }, oidc.ClientSecretBasic(config.linkClientSecret), {
    timeout: 5,
    execute: [oidc.enableNonRepudiationChecks],
    ...(customFetch ? { [oidc.customFetch]: customFetch } : {}),
  });
  if (!validateIssuerMetadata(provider.serverMetadata(), config)) throw new Error("Link issuer configuration is unavailable");
  // Restrict ID-token algorithm explicitly via client metadata; allow only the
  // configured RS256 link identity. The independent MCP access-token verifier
  // accepts its explicitly allowed asymmetric algorithms (RS256/ES256).
  if (!provider.serverMetadata().id_token_signing_alg_values_supported?.includes("RS256")) {
    throw new Error("Link issuer signing configuration is unavailable");
  }
  return provider;
}
export async function buildLinkAuthorization(attempt: LinkAttempt, config: LinkConfig, provider?: oidc.Configuration) {
  const issuer = provider ?? await discoverLinkProvider(config);
  return oidc.buildAuthorizationUrl(issuer, {
    redirect_uri: config.redirectUri,
    scope: "openid",
    response_type: "code",
    prompt: "login",
    max_age: String(LINK_TTL_SECONDS),
    nonce: attempt.nonce,
    state: attempt.state,
    code_challenge_method: "S256",
    code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier),
  });
}

/** Reconstruct the exact registered callback URI rather than trusting proxy
 * forwarding or a browser-supplied redirect URL. Only single code/state accepted. */
export function canonicalCallback(requestUrl: string, config: LinkConfig, attempt: LinkAttempt) {
  const incoming = new URL(requestUrl);
  if (incoming.pathname !== new URL(config.redirectUri).pathname || incoming.search.length > 8192) return null;
  const params = incoming.searchParams;
  if (params.has("error") || params.getAll("code").length !== 1 || params.getAll("state").length !== 1 ||
      params.get("state") !== attempt.state || !params.get("code") || params.get("code")!.length > 2048 ||
      params.getAll("iss").length > 1 || (params.has("iss") && params.get("iss") !== config.mcp.issuer)) return null;
  const callback = new URL(config.redirectUri);
  callback.search = incoming.search;
  return callback;
}
export async function proveIssuerSubject(callback: URL, attempt: LinkAttempt, config: LinkConfig, provider?: oidc.Configuration) {
  const issuer = provider ?? await discoverLinkProvider(config);
  const tokens = await oidc.authorizationCodeGrant(issuer, callback, {
    pkceCodeVerifier: attempt.verifier, expectedState: attempt.state, expectedNonce: attempt.nonce,
    idTokenExpected: true, maxAge: LINK_TTL_SECONDS,
  });
  // SDK checks token response, JWT signature, nonce, issuer, expiration and
  // client audience. Keep only the subject (never retain tokens, log or return
  // them). Public subject equivalence to resource access token is an issuer
  // registration + staging gate, not inferred from an email or user-supplied id.
  const claims = tokens.claims();
  if (!claims || claims.iss !== config.mcp.issuer || claims.aud !== config.linkClientId ||
      typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 256 ||
      (claims.azp !== undefined && claims.azp !== config.linkClientId)) throw new Error("Identity proof rejected");
  return claims.sub;
}
