-- Cleanup must never delete an unbounded batch (LIMIT NULL is unlimited) or
-- cascade an arbitrary number of child objects while deleting family markers.
-- No new scheduler. Existing issuer remains default-off.
CREATE OR REPLACE FUNCTION public.mcp_issuer_prune_expired(p_issuer text,p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer; families integer;
BEGIN
  IF p_issuer IS NULL OR char_length(p_issuer) NOT BETWEEN 1 AND 512
    OR p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN RETURN 0; END IF;
  WITH candidates AS (
    SELECT o.issuer,o.model,o.object_hash FROM public.chatgpt_mcp_issuer_objects o
      WHERE o.issuer=p_issuer AND o.expires_at<clock_timestamp()-interval '1 day'
      ORDER BY o.expires_at,o.model,o.object_hash LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.chatgpt_mcp_issuer_objects o USING candidates c
    WHERE o.issuer=c.issuer AND o.model=c.model AND o.object_hash=c.object_hash;
  GET DIAGNOSTICS n=ROW_COUNT;
  -- Retain tombstones beyond all token TTLs; remove a family marker only once
  -- its payloads are already gone. Both deletes share the same row budget.
  IF n<p_limit THEN
    WITH candidates AS (
      SELECT f.issuer,f.family_hash FROM public.chatgpt_mcp_issuer_families f
        WHERE f.issuer=p_issuer AND f.expires_at<clock_timestamp()-interval '2 days'
          AND NOT EXISTS (SELECT 1 FROM public.chatgpt_mcp_issuer_objects o
            WHERE o.issuer=f.issuer AND o.family_hash=f.family_hash)
        ORDER BY f.expires_at,f.family_hash LIMIT (p_limit-n) FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.chatgpt_mcp_issuer_families f USING candidates c
      WHERE f.issuer=c.issuer AND f.family_hash=c.family_hash;
    GET DIAGNOSTICS families=ROW_COUNT;
    n:=n+families;
  END IF;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.mcp_issuer_prune_expired(text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_issuer_prune_expired(text,integer) TO service_role;
