/**
 * Host-independent BuildMind environment backup.
 * Standard compact JWE (RSA-OAEP-256 / A256GCM); only explicit app variables.
 * No secrets are printed. Keep output and keys outside any source checkout.
 */
import { createCipheriv, createDecipheriv, createPublicKey, createPrivateKey,
  generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, constants } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CURRENT = Object.freeze([
  'ADMIN_USER_IDS','OPENROUTER_API_KEY','OPENROUTER_MODEL','INBOUND_EMAIL_DOMAIN',
  'RESEND_API_KEY','RESEND_WEBHOOK_SECRET','TAVILY_API_KEY','BM_JOB_PATHS','BM_SINGLE_SCHEDULER',
  'PAYSTACK_BUILDER_PLAN_CODE','PAYSTACK_FOUNDING_PLAN_CODE','OPENAI_API_KEY',
  'DISCOVERY_LIVE_RESEARCH','DISCOVERY_SEARCH_DAILY_CAP','NEXT_PUBLIC_API_BASE_URL',
  'NEXT_PUBLIC_DISCOVERY_ENABLED','OPENAI_FIRST','AGENT_MOUNT_PREFIX','DATABASE_URL',
  'ENABLE_WEEKLY_REPORT_CRON','GROQ_MODEL','JWT_SECRET','NEXT_PUBLIC_ADMIN_USER_ID',
  'NEXT_PUBLIC_PAYSTACK_AMOUNT_BUILDER','NEXT_PUBLIC_PAYSTACK_PLAN_BUILDER',
  'NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY','NEXT_PUBLIC_POSTHOG_HOST','NEXT_PUBLIC_POSTHOG_KEY',
  'NEXT_PUBLIC_VAPID_PUBLIC_KEY','PAYSTACK_AMOUNT_BUILDER','PAYSTACK_SECRET_KEY','SECRET_KEY',
  'SLOWAPI_DEFAULT_LIMIT','VAPID_PRIVATE_KEY','VAPID_SUBJECT','BM_JOBS','CRON_SECRET',
  'GROQ_API_KEY','NEXT_PUBLIC_APP_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY',
]);
export const OPTIONAL = Object.freeze([
  'POLAR_ACCESS_TOKEN','POLAR_WEBHOOK_SECRET','POLAR_BUILDER_PRODUCT_ID',
  'POLAR_AFRICA_PRODUCT_ID','POLAR_SERVER','POLAR_LIVE_BILLING',
  'INTEGRATIONS_KEY','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','LINEAR_CLIENT_ID',
  'LINEAR_CLIENT_SECRET','CEREBRAS_API_KEY','CEREBRAS_MODEL','CEREBRAS_REASONING_MODEL',
  'GEMINI_API_KEY','GEMINI_MODEL','GEMINI_FALLBACK_MODELS','GEMINI_PREFERRED',
  'MISTRAL_API_KEY','MISTRAL_MODEL','OPENAI_MODEL','OPENAI_REASONING_MODEL',
  'OPENAI_TIMEOUT_MS','GROQ_REASONING_MODEL','VOICE_REFLECTION_PILOT',
  'VOICE_REFLECTION_OPENAI_KEY','VOICE_REFLECTION_PILOT_USERS','JOURNEY_STUDENT_EMAILS',
  'OWNER_EMAIL','NEXT_PUBLIC_SENTRY_DSN','INBOUND_EMAIL_SECRET',
  'OPENAI_MONTHLY_BUDGET_CENTS','OPENAI_REVIEW','OPENAI_REVIEW_MODEL',
  'OPENAI_EMBEDDINGS','OPENAI_SEARCH','OPENAI_SEARCH_MODEL','OPENAI_SEARCH_DAILY',
  'OPENAI_SEARCH_API_KEY','OPENAI_EMBEDDINGS_API_KEY',
  'PAYSTACK_PAYMENT_PAUSED','OAUTH_STATE_SECRET','NEXTAUTH_SECRET',
  'POLAR_SANDBOX_WEBHOOK_SECRET','POLAR_SANDBOX_SUPABASE_ORIGIN','POLAR_SANDBOX_QA_USER_ID',
]);
const HEADER = { alg: 'RSA-OAEP-256', enc: 'A256GCM', typ: 'buildmind-env+jwe' };
const validName = name => /^[A-Z_][A-Z0-9_]*$/.test(name);
const encode = b => Buffer.from(b).toString('base64url');
const decode = s => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('Invalid JWE encoding');
  const raw = Buffer.from(s, 'base64url');
  if (raw.toString('base64url') !== s) throw new Error('Invalid JWE encoding');
  return raw;
};

export function collect(env, extra = [], strict = false) {
  if (extra.some(n => !validName(n))) throw new Error('Invalid extra variable name');
  const missing = CURRENT.filter(n => typeof env[n] !== 'string');
  if (strict && missing.length) throw new Error('Missing current variables: ' + missing.join(', '));
  const variables = Object.fromEntries([...new Set([...CURRENT, ...OPTIONAL, ...extra])]
    .filter(n => typeof env[n] === 'string').map(n => [n, env[n]]));
  if (!Object.keys(variables).length) throw new Error('No configured app variables found');
  return { variables, missing };
}

export function seal(variables, publicPem) {
  const key = createPublicKey(publicPem);
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 3072)
    throw new Error('Use a 3072-bit or larger RSA public key');
  const header = encode(JSON.stringify(HEADER));
  const cek = randomBytes(32), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cek, iv);
  cipher.setAAD(Buffer.from(header, 'ascii'));
  const plaintext = Buffer.from(JSON.stringify({ schema: 1, createdAt: new Date().toISOString(), variables }));
  try {
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const wrapped = publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, cek);
    return [header, encode(wrapped), encode(iv), encode(ciphertext), encode(cipher.getAuthTag())].join('.');
  } finally { cek.fill(0); plaintext.fill(0); }
}

export function unseal(jwe, privateKey) {
  const pieces = jwe.trim().split('.');
  if (pieces.length !== 5) throw new Error('Invalid encrypted backup');
  const [header, wrapped, iv, encrypted, tag] = pieces;
  const h = JSON.parse(decode(header));
  if (JSON.stringify(h) !== JSON.stringify(HEADER)) throw new Error('Unsupported encrypted backup');
  const ivBytes = decode(iv), tagBytes = decode(tag);
  if (ivBytes.length !== 12 || tagBytes.length !== 16) throw new Error('Invalid encrypted backup');
  const cek = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, decode(wrapped));
  let plaintext;
  try {
    if (cek.length !== 32) throw new Error('Invalid encrypted backup');
    const cipher = createDecipheriv('aes-256-gcm', cek, ivBytes);
    cipher.setAAD(Buffer.from(header, 'ascii'));
    cipher.setAuthTag(tagBytes);
    plaintext = Buffer.concat([cipher.update(decode(encrypted)), cipher.final()]);
    let payload; try { payload = JSON.parse(plaintext); } catch { throw new Error('Invalid backup contents'); }
    if (payload.schema !== 1 || !payload.variables || typeof payload.variables !== 'object' ||
      Array.isArray(payload.variables) || Object.entries(payload.variables).some(([n,v]) => !validName(n) || typeof v !== 'string'))
      throw new Error('Invalid backup contents');
    return payload.variables;
  } finally { cek.fill(0); plaintext?.fill(0); }
}

// Deliberately refuse ambiguous values, instead of silently modifying them.
// JSON always preserves the exact strings. Never use shell sourcing for this file.
export function dotenv(variables) {
  const incompatible = Object.entries(variables).filter(([,v]) => !/^[A-Za-z0-9_.,:/@%+=?&~(){}!*;|\-]*$/.test(v)).map(([n]) => n);
  if (incompatible.length) throw new Error('Use JSON restore for exact values of: ' + incompatible.join(', '));
  return Object.entries(variables).map(([n,v]) => n + '=' + v).join('\n') + '\n';
}

function exclusive(path, text, mode = 0o600) { writeFileSync(path, text, { flag: 'wx', mode }); }
function hidden(prompt) {
  if (!process.stdin.isTTY) throw new Error('Private-key passphrase must be entered on a local interactive terminal');
  return new Promise((resolve, reject) => {
    const stdin = process.stdin; const oldRaw = stdin.isRaw;
    process.stderr.write(prompt); stdin.setEncoding('utf8'); stdin.setRawMode(true); stdin.resume();
    let value = '';
    const cleanup = () => { stdin.off('data', onData); stdin.setRawMode(Boolean(oldRaw)); stdin.pause(); process.stderr.write('\n'); };
    const onData = chunk => {
      for (const c of chunk) {
        if (c === '\u0003') { cleanup(); reject(new Error('Cancelled')); return; }
        if (c === '\r' || c === '\n') { cleanup(); resolve(value); return; }
        if (c === '\u007f' || c === '\b') { value = value.slice(0,-1); continue; }
        if (c >= ' ' && value.length < 1024) value += c;
      }
    }; stdin.on('data', onData);
  });
}
async function main(args) {
  const [command, first, second, third, ...rest] = args;
  if (command === 'keygen' && first && !second) {
    const dir = resolve(first); mkdirSync(dir, { recursive: true, mode: 0o700 });
    const pub = join(dir,'buildmind-backup-public.pem'), priv = join(dir,'buildmind-backup-private.pem');
    if (existsSync(pub) || existsSync(priv)) throw new Error('Key file already exists; refusing overwrite');
    const password = await hidden('New private-key passphrase (at least 12 characters): ');
    if (password.length < 12 || password !== await hidden('Confirm passphrase: ')) throw new Error('Passphrase too short or confirmation differs');
    const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:3072,
      publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:password}});
    exclusive(priv,privateKey); exclusive(pub,publicKey,0o644);
    console.log('Key pair created. Share only buildmind-backup-public.pem; keep private key and passphrase separate.');
  } else if (command === 'backup' && first && second) {
    const flags = [third,...rest].filter(Boolean); const extras=flags.filter(x=>x.startsWith('--include=')).flatMap(x=>x.slice(10).split(','));
    if(flags.some(x=>x!=='--strict-current'&&!x.startsWith('--include='))) throw new Error('Unknown backup option');
    const {variables,missing} = collect(process.env,extras,flags.includes('--strict-current'));
    exclusive(resolve(second),seal(variables,readFileSync(first,'utf8'))+'\n');
    console.log('Encrypted '+Object.keys(variables).length+' app variables; '+missing.length+' current names absent. No plaintext written.');
  } else if (command === 'restore' && first && second && third && rest.every(x => x==='--dotenv') && rest.length<=1) {
    const passphrase = await hidden('Private-key passphrase: ');
    const key = createPrivateKey({key:readFileSync(second),passphrase});
    const variables=unseal(readFileSync(first,'utf8'),key);
    exclusive(resolve(third),rest.includes('--dotenv')?dotenv(variables):JSON.stringify(variables,null,2)+'\n');
    console.log('Restored '+Object.keys(variables).length+' variables to a new LOCAL file. Import privately, then remove the plaintext.');
  } else {
    throw new Error('Usage: keygen <local-key-directory> | backup <public.pem> <backup.jwe> [--strict-current] [--include=NAME,...] | restore <backup.jwe> <private.pem> <local-output.json> [--dotenv]');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(e=>{console.error(e instanceof Error ? e.message : 'Backup operation failed'); process.exitCode=1;});
}
