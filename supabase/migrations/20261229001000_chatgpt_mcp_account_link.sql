-- Server-only one-time OAuth account-link state. No raw OAuth tokens, PKCE
-- verifier, nonce, session id or browser state are stored here.
CREATE TABLE IF NOT EXISTS public.chatgpt_mcp_link_attempts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  state_hash text NOT NULL CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  session_hash text NOT NULL CHECK (session_hash ~ '^[a-f0-9]{64}$'),
  issuer text NOT NULL CHECK (char_length(issuer) BETWEEN 1 AND 512),
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 256),
  link_client_id text NOT NULL CHECK (char_length(link_client_id) BETWEEN 1 AND 256),
  phase text NOT NULL CHECK (phase IN ('started', 'exchanging', 'verified')),
  subject text CHECK (subject IS NULL OR char_length(subject) BETWEEN 1 AND 256),
  expires_at timestamptz NOT NULL,
  CHECK ((phase = 'verified') = (subject IS NOT NULL))
);
ALTER TABLE public.chatgpt_mcp_link_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chatgpt_mcp_link_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.chatgpt_mcp_link_attempts TO service_role;

-- All lifecycle transitions serialize by owner; one in-flight attempt per
-- account. Each function is invoker-security and callable only by service_role.
CREATE OR REPLACE FUNCTION public.begin_chatgpt_mcp_link(
  p_user_id uuid, p_state_hash text, p_session_hash text, p_issuer text,
  p_client_id text, p_link_client_id text, p_expires_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_user_id IS NULL OR p_expires_at IS NULL OR p_expires_at <= clock_timestamp()
     OR p_expires_at > clock_timestamp() + interval '10 minutes' THEN RETURN false; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 117052));
  INSERT INTO public.chatgpt_mcp_link_attempts(user_id,state_hash,session_hash,issuer,client_id,link_client_id,phase,subject,expires_at)
  VALUES(p_user_id,p_state_hash,p_session_hash,p_issuer,p_client_id,p_link_client_id,'started',NULL,p_expires_at)
  ON CONFLICT (user_id) DO UPDATE SET state_hash=excluded.state_hash, session_hash=excluded.session_hash,
    issuer=excluded.issuer, client_id=excluded.client_id, link_client_id=excluded.link_client_id,
    phase='started', subject=NULL, expires_at=excluded.expires_at;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_chatgpt_mcp_link(
  p_user_id uuid, p_state_hash text, p_session_hash text, p_issuer text, p_client_id text, p_link_client_id text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 117052));
  UPDATE public.chatgpt_mcp_link_attempts SET phase='exchanging'
    WHERE user_id=p_user_id AND state_hash=p_state_hash AND session_hash=p_session_hash
      AND issuer=p_issuer AND client_id=p_client_id AND link_client_id=p_link_client_id
      AND phase='started' AND expires_at>clock_timestamp();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_chatgpt_mcp_link(
  p_user_id uuid, p_state_hash text, p_session_hash text, p_issuer text, p_client_id text,
  p_link_client_id text, p_subject text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 1 AND 256 THEN RETURN false; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 117052));
  UPDATE public.chatgpt_mcp_link_attempts SET phase='verified', subject=p_subject
    WHERE user_id=p_user_id AND state_hash=p_state_hash AND session_hash=p_session_hash
      AND issuer=p_issuer AND client_id=p_client_id AND link_client_id=p_link_client_id
      AND phase='exchanging' AND expires_at>clock_timestamp();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_chatgpt_mcp_link(
  p_user_id uuid, p_state_hash text, p_session_hash text, p_issuer text, p_client_id text, p_link_client_id text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  attempt public.chatgpt_mcp_link_attempts%ROWTYPE;
  grant_row public.chatgpt_mcp_grants%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 117052));
  SELECT * INTO attempt FROM public.chatgpt_mcp_link_attempts
    WHERE user_id=p_user_id AND state_hash=p_state_hash AND session_hash=p_session_hash
      AND issuer=p_issuer AND client_id=p_client_id AND link_client_id=p_link_client_id
      AND phase='verified' AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Consume the verified identity proof exactly once, even on conflict.
  DELETE FROM public.chatgpt_mcp_link_attempts WHERE user_id=p_user_id;
  -- Only one active subject for this owner/issuer/client. Don't silently
  -- switch the owner's external identity.
  IF EXISTS (SELECT 1 FROM public.chatgpt_mcp_grants
    WHERE user_id=p_user_id AND issuer=attempt.issuer AND client_id=attempt.client_id
      AND subject<>attempt.subject AND revoked_at IS NULL) THEN RETURN false; END IF;
  INSERT INTO public.chatgpt_mcp_grants(issuer,subject,client_id,user_id,granted_at)
  VALUES(attempt.issuer,attempt.subject,attempt.client_id,p_user_id,clock_timestamp())
  ON CONFLICT (issuer,subject,client_id) DO NOTHING;
  SELECT * INTO grant_row FROM public.chatgpt_mcp_grants
    WHERE issuer=attempt.issuer AND subject=attempt.subject AND client_id=attempt.client_id FOR UPDATE;
  -- Never take over another account. Never reactivate a revoked mapping:
  -- the AS must first implement and verify revocation/rotation of old refresh
  -- families and fresh issuance before this may be relaxed in a later release.
  RETURN FOUND AND grant_row.user_id=p_user_id AND grant_row.revoked_at IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_chatgpt_mcp_link(
  p_user_id uuid, p_state_hash text, p_session_hash text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 117052));
  DELETE FROM public.chatgpt_mcp_link_attempts
    WHERE user_id=p_user_id AND state_hash=p_state_hash AND session_hash=p_session_hash;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_chatgpt_mcp_links(p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_user_id IS NULL THEN RETURN false; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 117052));
  DELETE FROM public.chatgpt_mcp_link_attempts WHERE user_id=p_user_id;
  UPDATE public.chatgpt_mcp_grants SET revoked_at=clock_timestamp()
    WHERE user_id=p_user_id AND revoked_at IS NULL;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_chatgpt_mcp_link(uuid,text,text,text,text,text,timestamptz),
  public.claim_chatgpt_mcp_link(uuid,text,text,text,text,text),
  public.verify_chatgpt_mcp_link(uuid,text,text,text,text,text,text),
  public.approve_chatgpt_mcp_link(uuid,text,text,text,text,text),
  public.cancel_chatgpt_mcp_link(uuid,text,text),
  public.revoke_chatgpt_mcp_links(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_chatgpt_mcp_link(uuid,text,text,text,text,text,timestamptz),
  public.claim_chatgpt_mcp_link(uuid,text,text,text,text,text),
  public.verify_chatgpt_mcp_link(uuid,text,text,text,text,text,text),
  public.approve_chatgpt_mcp_link(uuid,text,text,text,text,text),
  public.cancel_chatgpt_mcp_link(uuid,text,text),
  public.revoke_chatgpt_mcp_links(uuid) TO service_role;
