-- Isolated, server-only durable store for a proposed same-runtime OIDC issuer.
-- No Supabase session token or plaintext OAuth secret is persisted. Production
-- mount is deliberately not enabled by this migration.
CREATE TABLE IF NOT EXISTS public.chatgpt_mcp_issuer_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  subject uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  UNIQUE(user_id,subject)
);
CREATE TABLE IF NOT EXISTS public.chatgpt_mcp_issuer_families (
  issuer text NOT NULL CHECK (char_length(issuer) BETWEEN 1 AND 512),
  family_hash text NOT NULL CHECK (family_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid NOT NULL,
  subject uuid NOT NULL,
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 256),
  requires_consent boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (issuer, family_hash),
  UNIQUE(issuer,family_hash,user_id),
  FOREIGN KEY(user_id,subject) REFERENCES public.chatgpt_mcp_issuer_accounts(user_id,subject) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chatgpt_mcp_issuer_families_owner_idx ON public.chatgpt_mcp_issuer_families(user_id);
CREATE TABLE IF NOT EXISTS public.chatgpt_mcp_issuer_objects (
  issuer text NOT NULL,
  model text NOT NULL CHECK (model IN ('Session','Interaction','Grant','AuthorizationCode','RefreshToken','AccessToken','ReplayDetection')),
  object_hash text NOT NULL CHECK (object_hash ~ '^[a-f0-9]{64}$'),
  payload_cipher text NOT NULL CHECK (char_length(payload_cipher) BETWEEN 16 AND 32768),
  uid_hash text CHECK (uid_hash IS NULL OR uid_hash ~ '^[a-f0-9]{64}$'),
  family_hash text CHECK (family_hash IS NULL OR family_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  PRIMARY KEY (issuer, model, object_hash),
  CHECK (family_hash IS NULL OR user_id IS NOT NULL),
  FOREIGN KEY (issuer,family_hash,user_id) REFERENCES public.chatgpt_mcp_issuer_families(issuer,family_hash,user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chatgpt_mcp_issuer_objects_family_idx ON public.chatgpt_mcp_issuer_objects(issuer,family_hash);
CREATE INDEX IF NOT EXISTS chatgpt_mcp_issuer_objects_expiry_idx ON public.chatgpt_mcp_issuer_objects(issuer,expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS chatgpt_mcp_issuer_objects_uid_idx ON public.chatgpt_mcp_issuer_objects(issuer,model,uid_hash) WHERE uid_hash IS NOT NULL;
ALTER TABLE public.chatgpt_mcp_issuer_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatgpt_mcp_issuer_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatgpt_mcp_issuer_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chatgpt_mcp_issuer_accounts,public.chatgpt_mcp_issuer_families,public.chatgpt_mcp_issuer_objects FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.chatgpt_mcp_issuer_accounts,public.chatgpt_mcp_issuer_families,public.chatgpt_mcp_issuer_objects TO service_role;

-- Provably stable public subject across the two fixed clients. Call ONLY after
-- existing native BuildMind browser session verification; no anonymous linking.
CREATE OR REPLACE FUNCTION public.mcp_issuer_subject(p_user_id uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE result uuid;
BEGIN
  IF p_user_id IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,117052));
  INSERT INTO public.chatgpt_mcp_issuer_accounts(user_id) VALUES(p_user_id)
    ON CONFLICT(user_id) DO NOTHING;
  SELECT subject INTO result FROM public.chatgpt_mcp_issuer_accounts WHERE user_id=p_user_id;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.mcp_issuer_account_active(p_subject uuid)
RETURNS boolean LANGUAGE sql SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.chatgpt_mcp_issuer_accounts WHERE subject=p_subject);
$$;

-- Grant ID and token ID digests are indexed; the opaque SDK payload is
-- authenticated-encrypted by the adapter. A grant family is capped at its
-- original expiry and can never be restored after a tombstone.
CREATE OR REPLACE FUNCTION public.mcp_issuer_upsert(
  p_issuer text,p_model text,p_object_hash text,p_cipher text,p_uid_hash text,
  p_family_hash text,p_subject uuid,p_client_id text,p_requires_consent boolean,p_expires_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  owner_id uuid;
  fam public.chatgpt_mcp_issuer_families%ROWTYPE;
BEGIN
  IF p_expires_at IS NULL OR p_expires_at<=clock_timestamp()
    OR p_expires_at>clock_timestamp()+interval '25 hours' THEN RETURN false; END IF;
  IF p_subject IS NOT NULL THEN
    SELECT user_id INTO owner_id FROM public.chatgpt_mcp_issuer_accounts WHERE subject=p_subject;
    IF owner_id IS NULL THEN RETURN false; END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text,117052));
  END IF;
  IF p_family_hash IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_issuer || ':' || p_family_hash,117053));
    IF p_model='Grant' THEN
      IF p_subject IS NULL OR owner_id IS NULL OR p_client_id IS NULL OR p_requires_consent IS NULL
        OR p_family_hash<>p_object_hash THEN RETURN false; END IF;
      IF p_requires_consent AND NOT EXISTS (
        SELECT 1 FROM public.chatgpt_mcp_grants g WHERE g.user_id=owner_id AND g.subject=p_subject::text
          AND g.issuer=p_issuer AND g.client_id=p_client_id AND g.revoked_at IS NULL
      ) THEN RETURN false; END IF;
      INSERT INTO public.chatgpt_mcp_issuer_families(issuer,family_hash,user_id,subject,client_id,requires_consent,expires_at)
        VALUES(p_issuer,p_family_hash,owner_id,p_subject,p_client_id,p_requires_consent,
          LEAST(p_expires_at,clock_timestamp()+interval '24 hours'))
        ON CONFLICT(issuer,family_hash) DO NOTHING;
    END IF;
    SELECT * INTO fam FROM public.chatgpt_mcp_issuer_families WHERE issuer=p_issuer AND family_hash=p_family_hash FOR UPDATE;
    IF NOT FOUND OR fam.revoked_at IS NOT NULL OR fam.expires_at<=clock_timestamp()
      OR (p_subject IS NOT NULL AND fam.subject<>p_subject)
      OR (p_client_id IS NOT NULL AND fam.client_id<>p_client_id)
      OR (owner_id IS NOT NULL AND owner_id<>fam.user_id)
      OR (p_requires_consent IS NOT NULL AND fam.requires_consent<>p_requires_consent)
      THEN RETURN false; END IF;
    IF fam.requires_consent AND NOT EXISTS (
      SELECT 1 FROM public.chatgpt_mcp_grants g WHERE g.user_id=fam.user_id AND g.subject=fam.subject::text
        AND g.issuer=fam.issuer AND g.client_id=fam.client_id AND g.revoked_at IS NULL AND g.granted_at<=fam.created_at
    ) THEN RETURN false; END IF;
    owner_id:=fam.user_id;
    p_expires_at:=LEAST(p_expires_at,fam.expires_at);
  ELSIF p_model IN ('Grant','AuthorizationCode','RefreshToken','AccessToken') AND p_client_id IS NOT NULL THEN
    -- Provider may issue a non-resource OIDC opaque link-client access token
    -- but it must still have a grant family; no family-less tokens persist.
    RETURN false;
  END IF;
  INSERT INTO public.chatgpt_mcp_issuer_objects(issuer,model,object_hash,payload_cipher,uid_hash,family_hash,user_id,expires_at)
    VALUES(p_issuer,p_model,p_object_hash,p_cipher,p_uid_hash,p_family_hash,owner_id,p_expires_at)
    ON CONFLICT(issuer,model,object_hash) DO UPDATE SET
      payload_cipher=excluded.payload_cipher,uid_hash=excluded.uid_hash,
      user_id=COALESCE(excluded.user_id,chatgpt_mcp_issuer_objects.user_id),expires_at=excluded.expires_at
    WHERE chatgpt_mcp_issuer_objects.consumed_at IS NULL
      AND chatgpt_mcp_issuer_objects.family_hash IS NOT DISTINCT FROM excluded.family_hash
      AND (chatgpt_mcp_issuer_objects.user_id IS NULL OR
           chatgpt_mcp_issuer_objects.user_id IS NOT DISTINCT FROM excluded.user_id);
  RETURN FOUND;
END;
$$;

-- Lookup returns no plaintext and no raw token/identifier: adapter decrypts
-- using the separately configured AES key with authenticated object context.
CREATE OR REPLACE FUNCTION public.mcp_issuer_find(
  p_issuer text,p_model text,p_object_hash text,p_uid_hash text
) RETURNS TABLE(payload_cipher text,object_hash text,consumed_at timestamptz) LANGUAGE sql SET search_path='' AS $$
  SELECT o.payload_cipher,o.object_hash,o.consumed_at FROM public.chatgpt_mcp_issuer_objects o
  LEFT JOIN public.chatgpt_mcp_issuer_families f ON f.issuer=o.issuer AND f.family_hash=o.family_hash
  WHERE o.issuer=p_issuer AND o.model=p_model AND o.expires_at>clock_timestamp()
    AND ((p_object_hash IS NOT NULL AND o.object_hash=p_object_hash)
      OR (p_object_hash IS NULL AND p_uid_hash IS NOT NULL AND o.uid_hash=p_uid_hash))
    AND (o.family_hash IS NULL OR (f.revoked_at IS NULL AND f.expires_at>clock_timestamp()));
$$;

-- Atomically consume codes/refresh credentials. A concurrent CAS loser
-- revokes the entire family within the same transaction and removes payloads.
-- A later upsert cannot resurrect the tombstone.
CREATE OR REPLACE FUNCTION public.mcp_issuer_consume(p_issuer text,p_model text,p_object_hash text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE row_obj public.chatgpt_mcp_issuer_objects%ROWTYPE;
BEGIN
  SELECT * INTO row_obj FROM public.chatgpt_mcp_issuer_objects WHERE issuer=p_issuer AND model=p_model AND object_hash=p_object_hash;
  IF NOT FOUND OR row_obj.family_hash IS NULL OR p_model NOT IN ('AuthorizationCode','RefreshToken') THEN RETURN false; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_issuer || ':' || row_obj.family_hash,117053));
  SELECT * INTO row_obj FROM public.chatgpt_mcp_issuer_objects WHERE issuer=p_issuer AND model=p_model AND object_hash=p_object_hash FOR UPDATE;
  IF NOT FOUND OR row_obj.expires_at<=clock_timestamp() THEN RETURN false; END IF;
  IF row_obj.consumed_at IS NOT NULL THEN
    UPDATE public.chatgpt_mcp_issuer_families SET revoked_at=COALESCE(revoked_at,clock_timestamp())
      WHERE issuer=p_issuer AND family_hash=row_obj.family_hash;
    DELETE FROM public.chatgpt_mcp_issuer_objects WHERE issuer=p_issuer AND family_hash=row_obj.family_hash;
    RETURN false;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.chatgpt_mcp_issuer_families WHERE issuer=p_issuer AND family_hash=row_obj.family_hash
    AND revoked_at IS NULL AND expires_at>clock_timestamp()) THEN RETURN false; END IF;
  UPDATE public.chatgpt_mcp_issuer_objects SET consumed_at=clock_timestamp() WHERE issuer=p_issuer AND model=p_model AND object_hash=p_object_hash;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.mcp_issuer_revoke_family(p_issuer text,p_family_hash text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_issuer || ':' || p_family_hash,117053));
  UPDATE public.chatgpt_mcp_issuer_families SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE issuer=p_issuer AND family_hash=p_family_hash;
  DELETE FROM public.chatgpt_mcp_issuer_objects WHERE issuer=p_issuer AND family_hash=p_family_hash;
  RETURN true;
END;
$$;
CREATE OR REPLACE FUNCTION public.mcp_issuer_destroy(p_issuer text,p_model text,p_object_hash text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE family_id text;
BEGIN
  SELECT family_hash INTO family_id FROM public.chatgpt_mcp_issuer_objects WHERE issuer=p_issuer AND model=p_model AND object_hash=p_object_hash;
  IF family_id IS NOT NULL AND p_model IN ('Grant','RefreshToken','AuthorizationCode') THEN
    RETURN public.mcp_issuer_revoke_family(p_issuer,family_id);
  END IF;
  DELETE FROM public.chatgpt_mcp_issuer_objects WHERE issuer=p_issuer AND model=p_model AND object_hash=p_object_hash;
  RETURN true;
END;
$$;

-- JWT access tokens are self-contained in oidc-provider. The signed family hash
-- must be checked on EVERY resource read; signature alone does not prove live
-- consent, family status or the continued existence of the account.
CREATE OR REPLACE FUNCTION public.mcp_issuer_family_active(
  p_issuer text,p_family_hash text,p_subject uuid,p_client_id text
) RETURNS boolean LANGUAGE sql SET search_path='' AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.chatgpt_mcp_issuer_families f
    JOIN public.chatgpt_mcp_issuer_accounts a ON a.user_id=f.user_id AND a.subject=f.subject
    JOIN public.chatgpt_mcp_grants g ON g.user_id=a.user_id AND g.subject=a.subject::text
      AND g.issuer=f.issuer AND g.client_id=f.client_id
    WHERE f.issuer=p_issuer AND f.family_hash=p_family_hash AND f.subject=p_subject
      AND f.client_id=p_client_id AND f.requires_consent AND f.revoked_at IS NULL
      AND f.expires_at>clock_timestamp() AND g.revoked_at IS NULL AND g.granted_at<=f.created_at
  );
$$;

-- Existing disconnect stays backward compatible but now revokes all local
-- issuer families as well as application grants and pending link attempts.
CREATE OR REPLACE FUNCTION public.revoke_chatgpt_mcp_links(p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE fam record;
BEGIN
  IF p_user_id IS NULL THEN RETURN false; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,117052));
  DELETE FROM public.chatgpt_mcp_link_attempts WHERE user_id=p_user_id;
  UPDATE public.chatgpt_mcp_grants SET revoked_at=clock_timestamp() WHERE user_id=p_user_id AND revoked_at IS NULL;
  FOR fam IN SELECT issuer,family_hash FROM public.chatgpt_mcp_issuer_families WHERE user_id=p_user_id AND revoked_at IS NULL ORDER BY issuer,family_hash LOOP
    PERFORM public.mcp_issuer_revoke_family(fam.issuer,fam.family_hash);
  END LOOP;
  RETURN true;
END;
$$;
-- Bounded maintenance helper for an already-authorized future issuer job.
-- Keep family tombstones past maximum token lifetime; no new scheduler here.
CREATE OR REPLACE FUNCTION public.mcp_issuer_prune_expired(p_issuer text,p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer;
BEGIN
  IF p_limit<1 OR p_limit>500 THEN RETURN 0; END IF;
  DELETE FROM public.chatgpt_mcp_issuer_objects o WHERE (o.issuer,o.model,o.object_hash) IN (
    SELECT t.issuer,t.model,t.object_hash FROM public.chatgpt_mcp_issuer_objects t
    WHERE t.issuer=p_issuer AND t.expires_at<clock_timestamp()-interval '1 day'
    ORDER BY t.expires_at LIMIT p_limit
  );
  GET DIAGNOSTICS n=ROW_COUNT;
  -- Only delete expired family markers after additional maximum TTL + margin.
  DELETE FROM public.chatgpt_mcp_issuer_families f WHERE (f.issuer,f.family_hash) IN (
    SELECT t.issuer,t.family_hash FROM public.chatgpt_mcp_issuer_families t
    WHERE t.issuer=p_issuer AND t.expires_at<clock_timestamp()-interval '2 days'
    ORDER BY t.expires_at LIMIT p_limit
  );
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_issuer_subject(uuid),public.mcp_issuer_account_active(uuid),
  public.mcp_issuer_upsert(text,text,text,text,text,text,uuid,text,boolean,timestamptz),
  public.mcp_issuer_find(text,text,text,text),public.mcp_issuer_consume(text,text,text),
  public.mcp_issuer_destroy(text,text,text),public.mcp_issuer_revoke_family(text,text),
  public.mcp_issuer_family_active(text,text,uuid,text),public.mcp_issuer_prune_expired(text,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_issuer_subject(uuid),public.mcp_issuer_account_active(uuid),
  public.mcp_issuer_upsert(text,text,text,text,text,text,uuid,text,boolean,timestamptz),
  public.mcp_issuer_find(text,text,text,text),public.mcp_issuer_consume(text,text,text),
  public.mcp_issuer_destroy(text,text,text),public.mcp_issuer_revoke_family(text,text),
  public.mcp_issuer_family_active(text,text,uuid,text),public.mcp_issuer_prune_expired(text,integer)
  TO service_role;
