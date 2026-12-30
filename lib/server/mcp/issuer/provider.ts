import Provider, { errors, interactionPolicy, type Configuration, type JWKS } from "oidc-provider";
import type { EventEmitter } from "node:events";
import { MCP_SCOPE } from "../config";
import { familyDigest, type makeIssuerStorage } from "./store";

export type IssuerPolicy = {
  issuer: string;
  resource: string;
  mcpClientId: string;
  mcpRedirectUri: string;
  linkClientId: string;
  linkRedirectUri: string;
  linkClientSecret: string;
  jwks: JWKS;
  cookieKeys: string[];
};
type Stored = ReturnType<typeof makeIssuerStorage>;
const maxTokenAge = 300;
const maxFamilyAge = 86400;

function secureUri(value: string, fixture: boolean) {
  try {
    const u = new URL(value);
    return (u.protocol === "https:" || (fixture && u.protocol === "http:" && u.hostname === "127.0.0.1")) &&
      !u.username && !u.password && !u.hash && !u.search;
  } catch { return false; }
}
export function validateIssuerPolicy(config: IssuerPolicy, loopbackFixture = false) {
  for (const url of [config.issuer, config.resource, config.mcpRedirectUri, config.linkRedirectUri]) {
    if (!secureUri(url, loopbackFixture)) throw new Error("Issuer configuration invalid");
  }
  const issuer = new URL(config.issuer);
  const resource = new URL(config.resource);
  const link = new URL(config.linkRedirectUri);
  if (issuer.origin !== resource.origin || issuer.pathname !== "/api/mcp-issuer" ||
      resource.pathname !== "/api/mcp" || link.origin !== resource.origin || link.pathname !== "/api/mcp/connect/callback" ||
      config.issuer !== issuer.href || config.mcpClientId === config.linkClientId ||
      !config.mcpClientId || !config.linkClientId || config.mcpClientId.length > 256 || config.linkClientId.length > 256 ||
      !config.linkClientSecret || config.linkClientSecret.length < 32 ||
      !config.cookieKeys.length || config.cookieKeys.some(k => k.length < 43) ||
      !config.jwks.keys.length || config.jwks.keys.length > 4) throw new Error("Issuer configuration invalid");
  if (!loopbackFixture) {
    const callback = new URL(config.mcpRedirectUri);
    if (callback.origin !== "https://chatgpt.com" ||
        !(callback.pathname === "/connector_platform_oauth_redirect" || /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(callback.pathname))) {
      throw new Error("Issuer registration invalid");
    }
  }
  const kids = new Set<string>();
  for (const key of config.jwks.keys) {
    // The provider SDK requires private JWKs and publishes only public parts.
    // The first key is active; older/new keys may coexist solely during a
    // controlled rotation, with distinct kid values and a fixed active key.
    const k = key as Record<string, unknown>;
    if (k.kty !== "RSA" || k.alg !== "RS256" || k.use !== "sig" ||
      typeof k.kid !== "string" || !k.kid || kids.has(k.kid) ||
      typeof k.n !== "string" || Buffer.from(k.n, "base64url").length < 256 ||
      !["e", "d", "p", "q", "dp", "dq", "qi"].every(part => typeof k[part] === "string" && !!k[part]) ||
      "key_ops" in k) throw new Error("Issuer signing configuration invalid");
    kids.add(k.kid);
  }
}

/** Certified protocol implementation. Native interactions are independently
 * verified by the application adapter; never trust a provider session alone. */
export function createIssuerProvider(policy: IssuerPolicy, store: Stored, loopbackFixture = false) {
  validateIssuerPolicy(policy, loopbackFixture);
  const activeKid = policy.jwks.keys[0].kid;
  const interactionRules = interactionPolicy.base();
  interactionRules.get("login")!.checks.add(new interactionPolicy.Check(
    "buildmind_native_session", "BuildMind sign-in must be confirmed",
    ctx => !ctx.oidc.result?.login,
  ));
  interactionRules.get("consent")!.checks.add(new interactionPolicy.Check(
    "buildmind_explicit_consent", "BuildMind access must be explicitly approved",
    ctx => !ctx.oidc.result?.consent,
  ));
  const config: Configuration = {
    adapter: name => store.adapter(name),
    jwks: policy.jwks,
    clients: [
      {
        client_id: policy.mcpClientId, client_name: "BuildMind ChatGPT connection",
        redirect_uris: [policy.mcpRedirectUri], grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"], token_endpoint_auth_method: "none", subject_type: "public",
        id_token_signed_response_alg: "RS256",
      },
      {
        client_id: policy.linkClientId, client_name: "BuildMind identity proof",
        client_secret: policy.linkClientSecret, redirect_uris: [policy.linkRedirectUri],
        grant_types: ["authorization_code"], response_types: ["code"],
        token_endpoint_auth_method: "client_secret_basic", subject_type: "public",
        id_token_signed_response_alg: "RS256",
      },
    ],
    clientDefaults: { id_token_signed_response_alg: "RS256" },
    responseTypes: ["code"],
    clientBasedCORS: () => false,
    subjectTypes: ["public"],
    scopes: ["openid", "offline_access"],
    claims: { openid: ["sub"] },
    cookies: {
      keys: policy.cookieKeys,
      names: { session: "bm_oidc_session", interaction: "bm_oidc_interaction", resume: "bm_oidc_resume" },
      short: { secure: !loopbackFixture, httpOnly: true, sameSite: "lax" },
      long: { path: "/api/mcp-issuer", secure: !loopbackFixture, httpOnly: true, sameSite: "lax" },
    },
    // Never permit implicit or no-PKCE exchange, even for the confidential proof client.
    pkce: { required: () => true },
    ttl: {
      AccessToken: maxTokenAge, IdToken: maxTokenAge, AuthorizationCode: 90,
      Session: 900, Interaction: 300, Grant: maxFamilyAge, RefreshToken: maxFamilyAge,
    },
    clockTolerance: 0,
    rotateRefreshToken: true,
    revokeGrantPolicy: () => true,
    issueRefreshToken: (_ctx, client, source) => client.clientId === policy.mcpClientId &&
      source.scopes.has("offline_access"),
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      userinfo: { enabled: false },
      introspection: { enabled: false },
      revocation: {
        enabled: true,
        allowedPolicy: (_ctx, client, token) => client.clientId === token.clientId,
      },
      resourceIndicators: {
        enabled: true,
        async getResourceServerInfo(_ctx, resource, client) {
          if (resource !== policy.resource || client.clientId !== policy.mcpClientId) throw new errors.InvalidTarget();
          return { scope: MCP_SCOPE, audience: policy.resource, accessTokenTTL: maxTokenAge,
            accessTokenFormat: "jwt", jwt: { sign: { alg: "RS256", kid: activeKid } } };
        },
        defaultResource: (_ctx, client) => {
          if (client.clientId === policy.mcpClientId) throw new errors.InvalidTarget();
          return undefined;
        },
        useGrantedResource: (_ctx, _source) => false,
      },
    },
    routes: { authorization: "/authorize", token: "/token", revocation: "/revoke", jwks: "/jwks" },
    interactions: {
      policy: interactionRules,
      url: (_ctx, interaction) => new URL(policy.issuer).pathname + "/interaction/" + interaction.uid,
    },
    // Every authorization gets a fresh consent family; never resurrect or
    // silently reuse a provider-session grant from an earlier browser session.
    async loadExistingGrant(ctx) {
      const id = ctx.oidc.result?.consent?.grantId;
      return id ? ctx.oidc.provider.Grant.find(id) : undefined;
    },
    async renderError(ctx) {
      ctx.type = "html";
      ctx.body = "<!doctype html><html lang='en'><meta charset='utf-8'><title>BuildMind connection</title><p>The connection could not be completed. Please restart it.</p></html>";
    },
    async findAccount(_ctx, accountId) {
      return await store.accountActive(accountId) ? { accountId, async claims() { return { sub: accountId }; } } : undefined;
    },
    async extraTokenClaims(_ctx, token) {
      if (token.kind !== "AccessToken" || token.clientId !== policy.mcpClientId) return undefined;
      if (token.aud !== policy.resource || !token.scopes.has(MCP_SCOPE) || !token.grantId || !token.accountId) throw new errors.InvalidGrant("resource binding unavailable");
      const hash = familyDigest(token.grantId);
      if (!await store.familyActive(hash, token.accountId, token.clientId)) throw new errors.InvalidGrant("authorization no longer active");
      // An opaque digest, never a bearer credential or internal owner ID. MCP
      // resource checks this active family on every access, including JWT reuse.
      return { bm_grant_family: hash };
    },
  };
  const provider = new Provider(policy.issuer, config);
  // The SDK discovers OIDC scopes from its static OIDC scope config. The
  // resource scope is separately configured by RFC 8707; advertise it here
  // without incorrectly treating it as an OIDC identity scope. The mounted
  // browser flow supports only authorization-code query redirects.
  provider.use(async (ctx, next) => {
    await next();
    if (["/.well-known/openid-configuration", "/.well-known/oauth-authorization-server"].includes(ctx.path) &&
        ctx.status === 200 && ctx.body && typeof ctx.body === "object") {
      ctx.body = { ...ctx.body, scopes_supported: ["openid", "offline_access", MCP_SCOPE], response_modes_supported: ["query"] };
    }
  });
  // Never print Koa/OAuth request context or credential-bearing errors.
  (provider as unknown as EventEmitter).on("error", () => undefined);
  return provider;
}
