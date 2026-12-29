-- A browser interaction and the corresponding resume each have one winner
-- across app replicas. A failed or interrupted claim requires a fresh flow.
ALTER TABLE public.chatgpt_mcp_issuer_objects
  ADD COLUMN IF NOT EXISTS interaction_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS interaction_resumed_at timestamptz;
CREATE OR REPLACE FUNCTION public.mcp_issuer_claim_interaction(p_issuer text,p_object_hash text,p_resume boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF p_resume IS NULL THEN RETURN false; END IF;
  IF p_resume THEN
    UPDATE public.chatgpt_mcp_issuer_objects SET interaction_resumed_at=clock_timestamp()
      WHERE issuer=p_issuer AND model='Interaction' AND object_hash=p_object_hash AND expires_at>clock_timestamp()
      AND interaction_claimed_at IS NOT NULL AND interaction_resumed_at IS NULL;
  ELSE
    UPDATE public.chatgpt_mcp_issuer_objects SET interaction_claimed_at=clock_timestamp()
      WHERE issuer=p_issuer AND model='Interaction' AND object_hash=p_object_hash AND expires_at>clock_timestamp()
      AND interaction_claimed_at IS NULL;
  END IF;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_issuer_claim_interaction(text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_issuer_claim_interaction(text,text,boolean) TO service_role;
