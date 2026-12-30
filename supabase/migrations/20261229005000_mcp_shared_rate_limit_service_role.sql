-- MCP shares the existing atomic limiter. All application RPC callers use
-- createAdminClient (service_role); anon/authenticated access is not a
-- supported API. Prevent arbitrary clients exhausting or resetting counters,
-- including the new MCP global and per-user buckets. Preserve the existing
-- function signature, implementation, valid server behavior and scheduler.
ALTER TABLE public.ip_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ip_rate_limits FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.ip_rate_limits TO service_role;
REVOKE ALL ON FUNCTION public.rate_limit_check_and_increment(text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_check_and_increment(text,integer,integer) TO service_role;
-- Existing SECURITY DEFINER function uses an unqualified table identifier;
-- prevent a temporary relation from shadowing the intended public table.
ALTER FUNCTION public.rate_limit_check_and_increment(text,integer,integer)
  SET search_path TO pg_catalog,public,pg_temp;
