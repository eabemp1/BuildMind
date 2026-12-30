-- Monotonic paid OpenAI admission ledger, one row per UTC calendar month.
-- No founder data, tokens, prompts, or secrets are stored.
CREATE TABLE IF NOT EXISTS public.openai_monthly_budget (
  month_start date PRIMARY KEY,
  reserved_micro_usd bigint NOT NULL CHECK (reserved_micro_usd >= 0)
);
ALTER TABLE public.openai_monthly_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.openai_monthly_budget FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.openai_monthly_budget TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_openai_monthly_budget(
    p_limit_micro_usd bigint, p_amount_micro_usd bigint
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_month date := pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', pg_catalog.now()))::date;
BEGIN
  -- Both quantities come only from trusted app configuration and estimated
  -- request bounds. An absent/zero/invalid limit, oversize call or invalid
  -- amount fails closed. Bound bigint additions far below overflow.
  IF p_limit_micro_usd IS NULL OR p_amount_micro_usd IS NULL
    OR p_limit_micro_usd < 1 OR p_limit_micro_usd > 10000000000
    OR p_amount_micro_usd < 1 OR p_amount_micro_usd > p_limit_micro_usd THEN
    RETURN false;
  END IF;
  INSERT INTO public.openai_monthly_budget AS ledger (month_start, reserved_micro_usd)
    VALUES (v_month, p_amount_micro_usd)
    ON CONFLICT (month_start) DO UPDATE SET
      reserved_micro_usd = ledger.reserved_micro_usd + EXCLUDED.reserved_micro_usd
      WHERE ledger.reserved_micro_usd <= p_limit_micro_usd - EXCLUDED.reserved_micro_usd;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_openai_monthly_budget(bigint,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_openai_monthly_budget(bigint,bigint) TO service_role;
