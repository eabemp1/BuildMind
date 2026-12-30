# Portable BuildMind environment recovery

The deployment container, database, payment accounts and domain are independent
responsibilities. This procedure backs up **configuration**, not database contents,
provider accounts, DNS or subscription entitlement state. It doesn't rotate keys,
start a checkout or contact any network service.

## 1. Generate an owner-controlled backup key (once)

On your trusted laptop with Node.js 22+, in the repository run:

```powershell
node deploy/portable/env-backup.mjs keygen "$env:USERPROFILE\BuildMind-Backup-Keys"
```

Choose a strong private-key passphrase and store it separately from the key.
Only send `buildmind-backup-public.pem` to the deployment operator. The encrypted
private key must never be shared, copied into a hosting environment, emailed or
committed. Retain a second safe copy of the encrypted private key so the backup
can still be recovered if the laptop fails. Windows users should ensure the key
directory is accessible only to their account (Unix modes alone do not set Windows ACLs).

## 2. Export the configured production environment from the actual runtime

Use the production container's authorized terminal, with the verified owner's
public key file. Run the script from an audited copy of this repository:

```bash
node deploy/portable/env-backup.mjs backup /path/to/owner-public.pem /tmp/buildmind-config.jwe --strict-current
```

The command reads the 42 explicitly inventoried variables and any supported optional
ones from the current process environment. The encrypted compact JWE (RSA-OAEP-256,
A256GCM) contains the original values and names. It does not export platform/system
credentials, unrelated environment variables, or any plaintext, and does not print
values. A missing baseline name stops the export; resolve the inventory before
declaring it complete. When you add a previously unknown application variable,
update the inventory or pass `--include=EXTRA_VAR,ANOTHER_VAR` and verify completeness.

Copy only the ciphertext file to the owner's secure private backup location. Verify
its integrity by decrypting it **locally**; confirm the expected names and count
without printing values. Remove the remote temporary ciphertext once the owner
confirms their backup was saved. Repeat after each credential or settings change;
date each backup, keep the last known-good copy and never overwrite files.

Hostless's dashboard export may omit write-only values; use the authenticated
runtime procedure to include those values without displaying them. Do not run
`env`, paste raw secrets into chat, or write a raw .env file on the server.

## 3. Restore privately to another host

On the laptop with the private key and the new encrypted backup:

```powershell
node deploy/portable/env-backup.mjs restore "$env:USERPROFILE\BuildMind-Backup\buildmind-config.jwe" "$env:USERPROFILE\BuildMind-Backup-Keys\buildmind-backup-private.pem" "$env:USERPROFILE\BuildMind-Backup\restore.json"
```

This creates a new local plaintext JSON map suitable for an authenticated
provider's bulk import or individual secret settings; the tool refuses to overwrite
files. Add `--dotenv` and use a .env output filename to create a conservative
unquoted dotenv file instead. The script refuses values with ambiguous dotenv
syntax; use the JSON map for such values. Never source the resulting file in a shell.
Import credentials as write-only server runtime secrets, not build arguments.
Remove the temporary plaintext output once the import is complete; keep the
encrypted original. Do not save it in a synced/shared folder or repository.

Before building, configure the matching public build arguments in
`deploy/portable/Dockerfile` (Next.js embeds NEXT_PUBLIC_* values at build time).
Use the same app origin, Supabase project and API providers if this is a hosting
migration, and adjust only host-specific settings such as the scheduler or ports.
Review-apps should use distinct sandbox credentials and must never use the
production database or payment credentials.

## 4. Migration acceptance and rollback

1. Run the target container privately and verify the expected config names,
   /api/health, homepage, authentication, admin access, credentials and safe AI fallback.
2. Verify payment configuration without a real purchase. A migrated Polar key
   alone does not authorize enabling international checkout; the separate billing
   release gates must pass.
3. Run test/background jobs on an isolated test account; ensure only one production
   scheduler is active. Never run duplicate production notifications.
4. Test HTTPS and the custom domain on the new platform before changing DNS.
5. Retain the old deployment and encrypted backup until the new deployment passes
   smoke checks; switch website traffic only, leave email DNS undisturbed. Verify
   the previous deployment can be safely reactivated without duplicate jobs or
   unqualified billing routes.
6. Keep provider account recovery, DNS records, and separate database backups.
   Encryption keys backing stored integration tokens must be carried unchanged;
   do not generate replacements unless the consequences are understood.

The current backup inventory intentionally excludes host-level credentials and
includes optional future provider variables only where present. Its presence is
not proof that integrations are configured or working.

## Tests

```bash
node --test deploy/portable/env-backup.test.mjs
```

Tests use only invented fixture values and generated temporary keys.
