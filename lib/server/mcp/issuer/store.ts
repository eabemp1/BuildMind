import { createHash, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Adapter, AdapterPayload } from "oidc-provider";
import { errors } from "oidc-provider";
import type { SupabaseClient } from "@supabase/supabase-js";

export const familyDigest = (value: string) => createHash("sha256").update("family\0" + value).digest("hex");
const objectDigest = (value: string) => createHash("sha256").update("object\0" + value).digest("hex");
const uidDigest = (value: string) => createHash("sha256").update("uid\0" + value).digest("hex");
const models = new Set(["Session", "Interaction", "Grant", "AuthorizationCode", "RefreshToken", "AccessToken", "ReplayDetection"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type IssuerStorage = {
  issuer: string;
  mcpClientId: string;
  linkClientId: string;
  encryptionKey: Uint8Array;
};
type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Stored = { payload_cipher: string; object_hash: string; consumed_at: string | null };

function aad(issuer: string, model: string, id: string) {
  return Buffer.from(JSON.stringify([issuer, model, id]));
}
function encrypt(payload: AdapterPayload, key: Uint8Array, context: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(context);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}
function decrypt(encoded: string, key: Uint8Array, context: Buffer): AdapterPayload {
  const raw = Buffer.from(encoded, "base64url");
  if (raw.length < 29 || raw.length > 25000) throw new Error("Invalid issuer storage record");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAAD(context);
  decipher.setAuthTag(raw.subarray(12, 28));
  const data = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid issuer storage record");
  return data;
}
function subjectOf(payload: AdapterPayload) {
  // An interaction before login may have no owner: its short-lived state is
  // encrypted, and any resulting account-bound objects require a mapped subject.
  const subject = payload.accountId ?? payload.session?.accountId;
  if (subject !== undefined && !uuid.test(subject)) throw new Error("Invalid issuer account");
  return subject ?? null;
}
export function supabaseIssuerRpc(db: SupabaseClient): Rpc {
  return async (name, args) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new Error("Issuer storage unavailable");
    return data;
  };
}
export function makeIssuerStorage(config: IssuerStorage, rpc: Rpc) {
  if (config.encryptionKey.length !== 32 || config.mcpClientId === config.linkClientId) throw new Error("Invalid issuer storage config");
  const args = (model: string, id: string) => ({
    p_issuer: config.issuer, p_model: model,
    p_object_hash: model === "Grant" ? familyDigest(id) : objectDigest(id),
  });
  const factory = (model: string): Adapter => {
    // Unsupported/disabled features fail closed rather than writing arbitrary
    // objects or silently relying on the SDK's in-memory production adapter.
    const assertModel = () => { if (!models.has(model)) throw new Error("Unsupported issuer storage model"); };
    async function find(objectHash: string | null, uidHash: string | null) {
      if (model === "Client") return undefined; // only statically registered clients
      assertModel();
      const rows = await rpc("mcp_issuer_find", { p_issuer: config.issuer, p_model: model, p_object_hash: objectHash, p_uid_hash: uidHash });
      if (!Array.isArray(rows) || rows.length > 1) throw new Error("Issuer storage unavailable");
      if (!rows.length) return undefined;
      const row = rows[0] as Stored;
      const payload = decrypt(row.payload_cipher, config.encryptionKey, aad(config.issuer, model, row.object_hash));
      // Atomic DB consume is authoritative, never reset by encrypted payload.
      if (row.consumed_at) payload.consumed = Math.floor(Date.parse(row.consumed_at) / 1000);
      return payload;
    }
    return {
      async upsert(id, payload, expiresIn) {
        assertModel();
        if (!Number.isSafeInteger(expiresIn) || expiresIn! <= 0 || expiresIn! > 86400) throw new Error("Invalid issuer TTL");
        const idArgs = args(model, id);
        const family = model === "Grant" ? familyDigest(id) : payload.grantId ? familyDigest(payload.grantId) : null;
        const clientId = payload.clientId ?? null;
        if (clientId && clientId !== config.mcpClientId && clientId !== config.linkClientId) throw new Error("Unregistered issuer client");
        const cipher = encrypt(payload, config.encryptionKey, aad(config.issuer, model, idArgs.p_object_hash));
        const ok = await rpc("mcp_issuer_upsert", {
          ...idArgs, p_cipher: cipher, p_uid_hash: payload.uid ? uidDigest(payload.uid) : null,
          p_family_hash: family, p_subject: subjectOf(payload), p_client_id: clientId,
          p_requires_consent: clientId ? clientId === config.mcpClientId : null,
          p_expires_at: new Date(Date.now() + expiresIn! * 1000).toISOString(),
        });
        if (ok !== true) throw new errors.InvalidGrant("issuer state unavailable");
      },
      find: id => find(args(model, id).p_object_hash, null),
      findByUid: uid => find(null, uidDigest(uid)),
      async findByUserCode() { throw new Error("Device authorization disabled"); },
      async consume(id) {
        assertModel();
        if (await rpc("mcp_issuer_consume", args(model, id)) !== true) {
          // Database compare-and-set loser has already revoked the family.
          throw new errors.InvalidGrant("authorization credential already used or unavailable");
        }
      },
      async destroy(id) {
        assertModel();
        if (await rpc("mcp_issuer_destroy", args(model, id)) !== true) throw new Error("Issuer storage unavailable");
      },
      async revokeByGrantId(grantId) {
        assertModel();
        if (await rpc("mcp_issuer_revoke_family", { p_issuer: config.issuer, p_family_hash: familyDigest(grantId) }) !== true) throw new Error("Issuer revocation unavailable");
      },
    };
  };
  return {
    adapter: factory,
    async claimInteraction(uid: string, resume: boolean) {
      return await rpc("mcp_issuer_claim_interaction", {
        p_issuer: config.issuer, p_object_hash: objectDigest(uid), p_resume: resume,
      }) === true;
    },
    async subject(userId: string) {
      const result = await rpc("mcp_issuer_subject", { p_user_id: userId });
      if (typeof result !== "string" || !uuid.test(result)) throw new Error("Issuer account unavailable");
      return result;
    },
    async accountActive(subject: string) {
      if (!uuid.test(subject)) return false;
      return await rpc("mcp_issuer_account_active", { p_subject: subject }) === true;
    },
    async familyActive(familyHash: string, subject: string, clientId: string) {
      if (!/^[a-f0-9]{64}$/.test(familyHash) || !uuid.test(subject) || clientId !== config.mcpClientId) return false;
      return await rpc("mcp_issuer_family_active", {
        p_issuer: config.issuer, p_family_hash: familyHash, p_subject: subject, p_client_id: clientId,
      }) === true;
    },
  };
}
