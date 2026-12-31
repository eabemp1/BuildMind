BEGIN;

-- Release candidate only: one irreversible reservation until provider-verified
-- recovery/terminal expiry is qualified. No application runtime, live flag,
-- or receipt projector is changed by this migration. Do not apply in production
-- until existing provider sessions are inventoried and both callers are wired.
CREATE TABLE public.polar_checkout_commitments (
  attempt_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('live','test')),
  product_id uuid NOT NULL,
  amount_minor integer NOT NULL CHECK (amount_minor=3900),
  currency text NOT NULL CHECK (currency='USD'),
  checkout_id uuid UNIQUE,
  reserved_at timestamptz NOT NULL DEFAULT now(),
  bound_at timestamptz,
  UNIQUE(user_id,mode),
  CHECK ((checkout_id IS NULL) = (bound_at IS NULL))
);
ALTER TABLE public.polar_checkout_commitments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.polar_checkout_commitments FROM PUBLIC, anon, authenticated, service_role;

-- Share the existing Paystack owner lock. Also take the existing Polar owner
-- lock before inspecting the canonical row. Same lock order for each attempt;
-- do not make network calls inside a transaction.
CREATE FUNCTION public.reserve_polar_checkout(
  p_user_id uuid,p_attempt_id uuid,p_email text,p_mode text,p_product_id uuid,
  p_amount_minor integer,p_currency text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.subscriptions%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_attempt_id IS NULL OR p_product_id IS NULL
     OR p_email IS NULL OR length(p_email) NOT BETWEEN 3 AND 320 OR p_email<>lower(btrim(p_email))
     OR p_mode IS NULL OR p_mode NOT IN ('live','test')
     OR p_amount_minor IS DISTINCT FROM 3900 OR p_currency IS DISTINCT FROM 'USD'
     OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id AND lower(btrim(email))=p_email)
  THEN RETURN 'invalid'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||p_user_id::text,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-user:'||p_user_id::text,0));
  IF EXISTS(SELECT 1 FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND user_id=p_user_id)
  THEN RETURN 'existing_subscription'; END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_checkout_commitments WHERE mode=p_mode AND user_id=p_user_id AND consumed_at IS NULL)
     OR EXISTS(SELECT 1 FROM public.polar_checkout_commitments WHERE mode=p_mode AND user_id=p_user_id)
  THEN RETURN 'existing_attempt'; END IF;
  SELECT * INTO s FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
  IF s.user_id IS NOT NULL AND (s.provider IS NOT NULL OR s.plan IS DISTINCT FROM 'free' OR s.status IS DISTINCT FROM 'free')
  THEN RETURN 'legacy_or_other_provider'; END IF;
  INSERT INTO public.polar_checkout_commitments(attempt_id,user_id,mode,product_id,amount_minor,currency)
    VALUES(p_attempt_id,p_user_id,p_mode,p_product_id,p_amount_minor,p_currency)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'existing_attempt'; END IF;
  RETURN 'reserved';
END $$;

-- After a verified provider create response, attach the returned checkout id.
-- No new session on ambiguous failure and no reassignment or cross-owner bind.
CREATE FUNCTION public.bind_polar_checkout(
  p_user_id uuid,p_attempt_id uuid,p_mode text,p_product_id uuid,p_checkout_id uuid
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.polar_checkout_commitments%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_attempt_id IS NULL OR p_product_id IS NULL OR p_checkout_id IS NULL
     OR p_mode IS NULL OR p_mode NOT IN ('live','test') THEN RETURN 'invalid'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||p_user_id::text,0));
  SELECT * INTO c FROM public.polar_checkout_commitments WHERE attempt_id=p_attempt_id FOR UPDATE;
  IF c.attempt_id IS NULL OR c.user_id<>p_user_id OR c.mode<>p_mode OR c.product_id<>p_product_id
  THEN RETURN 'ownership_mismatch'; END IF;
  IF c.checkout_id IS NOT NULL THEN
    IF c.checkout_id=p_checkout_id THEN RETURN 'duplicate'; END IF;
    RETURN 'ownership_mismatch';
  END IF;
  BEGIN
    UPDATE public.polar_checkout_commitments SET checkout_id=p_checkout_id,bound_at=now() WHERE attempt_id=p_attempt_id;
  EXCEPTION WHEN unique_violation THEN RETURN 'ownership_mismatch';
  END;
  RETURN 'bound';
END $$;

REVOKE EXECUTE ON FUNCTION public.reserve_polar_checkout(uuid,uuid,text,text,uuid,integer,text),
    public.bind_polar_checkout(uuid,uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_polar_checkout(uuid,uuid,text,text,uuid,integer,text),
    public.bind_polar_checkout(uuid,uuid,text,uuid,uuid) TO service_role;

-- Keep the original Paystack reservation logic, same role/ACL, and add the
-- symmetric Polar attempt check under the exact same existing owner lock.
CREATE OR REPLACE FUNCTION public.reserve_paystack_checkout(
  p_user_id uuid,p_reference text,p_email text,p_mode text,p_plan_code text,p_amount_minor integer,p_currency text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.subscriptions%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_reference IS NULL OR p_reference !~ '^bm-[0-9a-f-]{36}$'
      OR p_email IS NULL OR p_email<>lower(btrim(p_email)) OR p_mode IS NULL OR p_mode NOT IN ('live','test')
      OR p_plan_code IS NULL OR p_plan_code !~ '^PLN_[A-Za-z0-9]+$'
      OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_currency IS DISTINCT FROM 'GHS'
      OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id AND lower(btrim(email))=p_email)
  THEN RETURN 'invalid'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||p_user_id::text,0));
  IF EXISTS(SELECT 1 FROM public.polar_checkout_commitments WHERE mode=p_mode AND user_id=p_user_id)
    THEN RETURN 'existing_attempt'; END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND user_id=p_user_id)
    THEN RETURN 'existing_subscription'; END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_checkout_commitments WHERE mode=p_mode AND user_id=p_user_id AND consumed_at IS NULL)
    THEN RETURN 'existing_attempt'; END IF;
  IF p_mode='live' THEN
    SELECT * INTO s FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
    IF s.user_id IS NOT NULL AND (s.provider IS NOT NULL OR s.plan IS DISTINCT FROM 'free' OR s.status IS DISTINCT FROM 'free') THEN RETURN 'legacy_or_other_provider'; END IF;
  END IF;
  INSERT INTO public.paystack_checkout_commitments(reference,user_id,mode,email,plan_code,amount_minor,currency)
    VALUES(p_reference,p_user_id,p_mode,p_email,p_plan_code,p_amount_minor,p_currency);
  RETURN 'reserved';
END $$;
REVOKE EXECUTE ON FUNCTION public.reserve_paystack_checkout(uuid,text,text,text,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_paystack_checkout(uuid,text,text,text,text,integer,text) TO service_role;

COMMIT;
