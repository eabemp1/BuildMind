BEGIN;

-- Separate one-time ledger: never model a MoMo payment as a provider subscription.
ALTER TABLE public.subscriptions DROP CONSTRAINT subscriptions_provider_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_provider_check
  CHECK(provider IN ('paystack','stripe','polar','paystack_momo'));
CREATE TABLE public.paystack_momo_commitments (
  reference text PRIMARY KEY CHECK(reference ~ '^bm-momo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK(mode IN ('test','live')),
  email text NOT NULL CHECK(length(email) BETWEEN 3 AND 320 AND email=lower(btrim(email))),
  catalog_plan_code text NOT NULL CHECK(catalog_plan_code ~ '^PLN_[A-Za-z0-9]+$'),
  amount_minor integer NOT NULL CHECK(amount_minor>0),
  currency text NOT NULL CHECK(currency='GHS'),
  offer text NOT NULL DEFAULT 'builder_calendar_month' CHECK(offer='builder_calendar_month'),
  reserved_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz,
  hosted_url text CHECK(hosted_url ~ '^https://checkout[.]paystack[.]com/[A-Za-z0-9_-]{5,200}$'),
  bound_at timestamptz,
  UNIQUE(mode,hosted_url),
  CHECK((hosted_url IS NULL)=(bound_at IS NULL))
);
CREATE UNIQUE INDEX paystack_momo_one_open ON public.paystack_momo_commitments(mode,user_id) WHERE consumed_at IS NULL;
CREATE INDEX paystack_momo_commitments_owner ON public.paystack_momo_commitments(user_id);
CREATE TABLE public.paystack_momo_receipts (
  mode text NOT NULL CHECK(mode IN ('live','test')),
  reference text NOT NULL REFERENCES public.paystack_momo_commitments(reference) ON DELETE CASCADE,
  transaction_id text NOT NULL CHECK(transaction_id ~ '^[1-9][0-9]{0,19}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_code text NOT NULL CHECK(customer_code ~ '^CUS_[A-Za-z0-9]+$'),
  amount_minor integer NOT NULL CHECK(amount_minor>0),
  currency text NOT NULL CHECK(currency='GHS'),
  paid_at timestamptz NOT NULL,
  period_end timestamptz NOT NULL CHECK(period_end>paid_at),
  revoked_at timestamptz,
  PRIMARY KEY(mode,reference), UNIQUE(mode,transaction_id),
  CHECK(revoked_at IS NULL OR revoked_at>=paid_at)
);
CREATE INDEX paystack_momo_receipts_owner ON public.paystack_momo_receipts(mode,user_id,period_end DESC);
CREATE INDEX paystack_momo_receipts_customer ON public.paystack_momo_receipts(mode,customer_code);
CREATE TABLE public.paystack_momo_adjustments (
  mode text NOT NULL CHECK(mode IN ('live','test')),
  kind text NOT NULL CHECK(kind IN ('refund','dispute')),
  event_id text NOT NULL CHECK(event_id ~ '^[1-9][0-9]{0,19}$'),
  reference text NOT NULL REFERENCES public.paystack_momo_commitments(reference) ON DELETE CASCADE,
  transaction_id text NOT NULL CHECK(transaction_id ~ '^[1-9][0-9]{0,19}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_code text NOT NULL CHECK(customer_code ~ '^CUS_[A-Za-z0-9]+$'),
  amount_minor integer NOT NULL CHECK(amount_minor>0),
  original_amount_minor integer NOT NULL CHECK(original_amount_minor>=amount_minor),
  currency text NOT NULL CHECK(currency='GHS'),
  paid_at timestamptz NOT NULL,
  occurred_at timestamptz NOT NULL CHECK(occurred_at>=paid_at),
  PRIMARY KEY(mode,kind,event_id)
);
CREATE INDEX paystack_momo_adjustments_tx ON public.paystack_momo_adjustments(mode,transaction_id,reference);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['paystack_momo_commitments','paystack_momo_receipts','paystack_momo_adjustments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO service_role',t);
  END LOOP;
END $$;

-- Same lock as both existing provider reservations, including both directions.
-- Existing card and Polar reservations are preserved, with ingress fenced by a
-- new trigger rather than rewriting their proven projectors.
CREATE FUNCTION public.guard_momo_against_other_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||NEW.user_id::text,0));
  IF EXISTS(SELECT 1 FROM public.paystack_momo_commitments WHERE mode=NEW.mode AND user_id=NEW.user_id AND consumed_at IS NULL)
     OR EXISTS(SELECT 1 FROM public.paystack_momo_receipts WHERE mode=NEW.mode AND user_id=NEW.user_id AND revoked_at IS NULL AND period_end>now())
  THEN RAISE EXCEPTION 'MoMo checkout or paid period already exists' USING ERRCODE='40001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_momo_against_card BEFORE INSERT ON public.paystack_checkout_commitments
  FOR EACH ROW EXECUTE FUNCTION public.guard_momo_against_other_checkout();
CREATE TRIGGER guard_momo_against_polar BEFORE INSERT ON public.polar_checkout_commitments
  FOR EACH ROW EXECUTE FUNCTION public.guard_momo_against_other_checkout();

CREATE FUNCTION public.reserve_paystack_momo(
  p_user_id uuid,p_reference text,p_email text,p_mode text,p_catalog_plan_code text,p_amount_minor integer,p_currency text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.subscriptions%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_reference IS NULL OR p_reference !~ '^bm-momo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR p_email IS NULL OR p_email<>lower(btrim(p_email)) OR length(p_email) NOT BETWEEN 3 AND 320
    OR p_mode IS NULL OR p_mode NOT IN ('live','test') OR p_catalog_plan_code IS NULL OR p_catalog_plan_code !~ '^PLN_[A-Za-z0-9]+$'
    OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_currency IS DISTINCT FROM 'GHS'
    OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id AND lower(btrim(email))=p_email)
  THEN RETURN 'invalid'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||p_user_id::text,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-user:'||p_user_id::text,0));
  IF EXISTS(SELECT 1 FROM public.paystack_checkout_commitments WHERE mode=p_mode AND user_id=p_user_id AND consumed_at IS NULL)
     OR EXISTS(SELECT 1 FROM public.polar_checkout_commitments WHERE mode=p_mode AND user_id=p_user_id)
     OR EXISTS(SELECT 1 FROM public.paystack_momo_commitments WHERE mode=p_mode AND user_id=p_user_id AND consumed_at IS NULL)
  THEN RETURN 'existing_attempt'; END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND user_id=p_user_id)
     OR EXISTS(SELECT 1 FROM public.paystack_momo_receipts WHERE mode=p_mode AND user_id=p_user_id AND revoked_at IS NULL AND period_end>now())
  THEN RETURN 'existing_subscription'; END IF;
  IF p_mode='live' THEN
    SELECT * INTO s FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
    -- Renew only after exact prior MoMo period expires or its verified full
    -- reversal; never overwrite legacy, card, Polar, or unverified access.
    IF s.user_id IS NOT NULL AND NOT (
       (s.provider IS NULL AND s.plan='free' AND s.status='free') OR
       (s.provider='paystack_momo' AND s.provider_subscription_id IS NULL AND EXISTS(
         SELECT 1 FROM public.paystack_momo_receipts r WHERE r.mode='live' AND r.user_id=p_user_id
         AND r.reference=s.provider_reference AND r.customer_code=s.provider_customer_id
         AND r.period_end=s.current_period_end AND r.paid_at=s.current_period_start
         AND (r.revoked_at IS NOT NULL OR r.period_end<=now()))))
    THEN RETURN 'legacy_or_other_provider'; END IF;
  END IF;
  INSERT INTO public.paystack_momo_commitments(reference,user_id,mode,email,catalog_plan_code,amount_minor,currency)
  VALUES(p_reference,p_user_id,p_mode,p_email,p_catalog_plan_code,p_amount_minor,p_currency);
  RETURN 'reserved';
END $$;

-- Bind once before disclosing a hosted URL. A previously issued, unconsumed
-- session may be resumed by the exact owner, never replaced by a new attempt.
CREATE FUNCTION public.bind_paystack_momo_checkout(p_user_id uuid,p_reference text,p_mode text,p_hosted_url text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.paystack_momo_commitments%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_reference IS NULL OR p_mode IS NULL OR p_mode NOT IN ('live','test')
    OR p_hosted_url IS NULL OR p_hosted_url !~ '^https://checkout[.]paystack[.]com/[A-Za-z0-9_-]{5,200}$'
    THEN RETURN 'invalid'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||p_user_id::text,0));
  SELECT * INTO c FROM public.paystack_momo_commitments WHERE mode=p_mode AND reference=p_reference FOR UPDATE;
  IF c.user_id IS DISTINCT FROM p_user_id OR c.consumed_at IS NOT NULL THEN RETURN 'ownership_mismatch'; END IF;
  IF c.hosted_url IS NOT NULL THEN RETURN CASE WHEN c.hosted_url=p_hosted_url THEN 'duplicate' ELSE 'ownership_mismatch' END; END IF;
  UPDATE public.paystack_momo_commitments SET hosted_url=p_hosted_url,bound_at=now() WHERE reference=p_reference;
  RETURN 'bound';
END $$;

-- Defense in depth for recurring receipt collisions: both paths share the
-- native transaction lock and customer lock before checking either ledger.
CREATE FUNCTION public.guard_momo_receipt_collision() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-tx:'||NEW.mode||':'||NEW.transaction_id,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-customer:'||NEW.mode||':'||NEW.customer_code,0));
  IF EXISTS(SELECT 1 FROM public.paystack_momo_receipts WHERE mode=NEW.mode AND
       (transaction_id=NEW.transaction_id OR reference=NEW.reference OR (customer_code=NEW.customer_code AND user_id<>NEW.user_id)))
     OR EXISTS(SELECT 1 FROM public.paystack_momo_adjustments WHERE mode=NEW.mode AND
       (transaction_id=NEW.transaction_id OR reference=NEW.reference OR (customer_code=NEW.customer_code AND user_id<>NEW.user_id)))
  THEN RAISE EXCEPTION 'Cross-kind Paystack receipt collision' USING ERRCODE='40001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_momo_recurring_receipt BEFORE INSERT ON public.paystack_paid_receipts
  FOR EACH ROW EXECUTE FUNCTION public.guard_momo_receipt_collision();

-- One authoritative, service-only projector. For MoMo charge, the server
-- authenticates the signed event and re-verifies the exact transaction. For
-- adjustment, it validates the signed refund/dispute and authoritative reads.
-- A full verified refund arriving before success produces only a revoked
-- receipt. No grant may be made from browser callback or initialization.
CREATE FUNCTION public.apply_paystack_momo_event(
  p_mode text,p_reference text,p_transaction_id text,p_customer_code text,p_customer_email text,
  p_amount_minor integer,p_currency text,p_paid_at timestamptz,p_metadata_user_id uuid,
  p_kind text,p_event_id text,p_adjusted_minor integer,p_occurred_at timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.paystack_momo_commitments%ROWTYPE; r public.paystack_momo_receipts%ROWTYPE;
  a public.paystack_momo_adjustments%ROWTYPE; s public.subscriptions%ROWTYPE;
  period_end_at timestamptz; terminal boolean; affected integer; previous_ref text;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('test','live') OR p_reference IS NULL OR p_reference !~ '^bm-momo-[0-9a-f-]{36}$'
    OR p_transaction_id IS NULL OR p_transaction_id !~ '^[1-9][0-9]{0,19}$'
    OR p_customer_code IS NULL OR p_customer_code !~ '^CUS_[A-Za-z0-9]+$'
    OR p_customer_email IS NULL OR p_customer_email<>lower(btrim(p_customer_email)) OR p_metadata_user_id IS NULL
    OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_currency IS DISTINCT FROM 'GHS'
    OR p_paid_at IS NULL OR p_paid_at>now()+interval '5 minutes' OR p_occurred_at IS NULL OR p_occurred_at<p_paid_at OR p_occurred_at>now()+interval '5 minutes'
    OR p_kind IS NULL OR p_kind NOT IN ('charge','refund','dispute')
    OR (p_kind='charge' AND (p_event_id IS NOT NULL OR p_adjusted_minor IS NOT NULL OR p_occurred_at<>p_paid_at))
    OR (p_kind<>'charge' AND (p_event_id IS NULL OR p_event_id !~ '^[1-9][0-9]{0,19}$' OR p_adjusted_minor IS NULL OR p_adjusted_minor<=0 OR p_adjusted_minor>p_amount_minor))
  THEN RETURN 'invalid'; END IF;
  SELECT * INTO c FROM public.paystack_momo_commitments WHERE mode=p_mode AND reference=p_reference;
  IF c.user_id IS NULL OR c.user_id<>p_metadata_user_id THEN RETURN 'ownership_mismatch'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||c.user_id::text,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-tx:'||p_mode||':'||p_transaction_id,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-customer:'||p_mode||':'||p_customer_code,0));
  SELECT * INTO c FROM public.paystack_momo_commitments WHERE mode=p_mode AND reference=p_reference FOR UPDATE;
  IF c.user_id IS DISTINCT FROM p_metadata_user_id OR c.email IS DISTINCT FROM p_customer_email OR c.amount_minor<>p_amount_minor OR c.currency<>p_currency
    OR p_paid_at<c.reserved_at-interval '5 minutes' OR p_paid_at>c.reserved_at+interval '24 hours'
  THEN RETURN 'ownership_mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_paid_receipts WHERE mode=p_mode AND
       (transaction_id=p_transaction_id OR reference=p_reference OR (customer_code=p_customer_code AND user_id<>c.user_id)))
     OR EXISTS(SELECT 1 FROM public.paystack_payment_adjustments WHERE mode=p_mode AND
       (transaction_id=p_transaction_id OR reference=p_reference))
     OR EXISTS(SELECT 1 FROM public.paystack_momo_receipts WHERE mode=p_mode AND
       ((transaction_id=p_transaction_id AND reference<>p_reference) OR (customer_code=p_customer_code AND user_id<>c.user_id)))
     OR EXISTS(SELECT 1 FROM public.paystack_momo_adjustments WHERE mode=p_mode AND
       ((transaction_id=p_transaction_id AND reference<>p_reference) OR (reference=p_reference AND
         (transaction_id<>p_transaction_id OR customer_code<>p_customer_code OR original_amount_minor<>p_amount_minor OR paid_at<>p_paid_at))
        OR (customer_code=p_customer_code AND user_id<>c.user_id)))
  THEN RETURN 'ownership_mismatch'; END IF;
  SELECT * INTO r FROM public.paystack_momo_receipts WHERE mode=p_mode AND reference=p_reference FOR UPDATE;
  IF r.reference IS NOT NULL AND (r.transaction_id<>p_transaction_id OR r.customer_code<>p_customer_code OR r.user_id<>c.user_id
       OR r.amount_minor<>p_amount_minor OR r.paid_at<>p_paid_at)
  THEN RETURN 'ownership_mismatch'; END IF;
  IF p_kind='charge' AND r.reference IS NOT NULL THEN
    IF p_mode='test' THEN RETURN 'test_recorded'; END IF;
    IF r.revoked_at IS NULL AND r.period_end>now() AND EXISTS(
      SELECT 1 FROM public.subscriptions WHERE user_id=c.user_id AND provider='paystack_momo' AND
      provider_reference=p_reference AND provider_customer_id=p_customer_code AND current_period_end=r.period_end
      AND plan='builder' AND status='active')
    THEN RETURN 'duplicate_active'; END IF;
    RETURN 'duplicate';
  END IF;
  IF p_kind<>'charge' THEN
    SELECT * INTO a FROM public.paystack_momo_adjustments WHERE mode=p_mode AND kind=p_kind AND event_id=p_event_id;
    IF a.event_id IS NOT NULL THEN
      IF a.reference=p_reference AND a.transaction_id=p_transaction_id AND a.user_id=c.user_id AND a.amount_minor=p_adjusted_minor
        AND a.original_amount_minor=p_amount_minor AND a.paid_at=p_paid_at AND a.customer_code=p_customer_code AND a.occurred_at=p_occurred_at
      THEN RETURN 'duplicate'; END IF;
      RETURN 'ownership_mismatch';
    END IF;
    INSERT INTO public.paystack_momo_adjustments(mode,kind,event_id,reference,transaction_id,user_id,customer_code,amount_minor,original_amount_minor,currency,paid_at,occurred_at)
     VALUES(p_mode,p_kind,p_event_id,p_reference,p_transaction_id,c.user_id,p_customer_code,p_adjusted_minor,p_amount_minor,p_currency,p_paid_at,p_occurred_at);
  END IF;
  SELECT coalesce(sum(amount_minor) FILTER(WHERE kind='refund'),0)>=p_amount_minor OR
    coalesce(bool_or(kind='dispute' AND amount_minor=p_amount_minor),false) INTO terminal
  FROM public.paystack_momo_adjustments
  WHERE mode=p_mode AND reference=p_reference AND transaction_id=p_transaction_id AND original_amount_minor=p_amount_minor;
  IF p_kind<>'charge' AND NOT terminal THEN RETURN 'partial'; END IF;
  IF r.reference IS NOT NULL THEN
    UPDATE public.paystack_momo_receipts SET revoked_at=coalesce(revoked_at,p_occurred_at) WHERE mode=p_mode AND reference=p_reference;
    IF p_mode='live' THEN
      UPDATE public.subscriptions SET plan='free',status='canceled',grace_period_ends_at=NULL
      WHERE user_id=c.user_id AND provider='paystack_momo' AND provider_subscription_id IS NULL AND provider_reference=p_reference
        AND provider_customer_id=p_customer_code AND current_period_start=p_paid_at AND current_period_end=r.period_end;
    END IF;
    RETURN 'terminal';
  END IF;
  IF c.consumed_at IS NOT NULL THEN RETURN 'unverified'; END IF;
  -- UTC calendar month, PostgreSQL month-end clamp (Jan 31 -> Feb 28/29), not
  -- 30 days and not webhook arrival. Never extend on replay.
  period_end_at:=((p_paid_at AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC';
  IF NOT terminal AND EXISTS(SELECT 1 FROM public.paystack_momo_receipts WHERE mode=p_mode AND user_id=c.user_id AND
    revoked_at IS NULL AND period_end>p_paid_at AND paid_at<period_end_at)
  THEN RETURN 'existing_subscription'; END IF;
  IF NOT terminal AND p_mode='live' AND period_end_at>now() THEN
    SELECT * INTO s FROM public.subscriptions WHERE user_id=c.user_id FOR UPDATE;
    IF s.user_id IS NOT NULL THEN
      IF NOT ((s.provider IS NULL AND s.plan='free' AND s.status='free') OR
        (s.provider='paystack_momo' AND s.provider_subscription_id IS NULL AND EXISTS(
          SELECT 1 FROM public.paystack_momo_receipts old WHERE old.mode='live' AND old.user_id=c.user_id
           AND old.reference=s.provider_reference AND old.customer_code=s.provider_customer_id AND old.period_end=s.current_period_end
           AND old.paid_at=s.current_period_start AND (old.revoked_at IS NOT NULL OR old.period_end<=p_paid_at))))
      THEN RETURN 'legacy_or_other_provider'; END IF;
      previous_ref:=s.provider_reference;
    END IF;
  END IF;
  INSERT INTO public.paystack_momo_receipts(mode,reference,transaction_id,user_id,customer_code,amount_minor,currency,paid_at,period_end,revoked_at)
    VALUES(p_mode,p_reference,p_transaction_id,c.user_id,p_customer_code,p_amount_minor,p_currency,p_paid_at,period_end_at,CASE WHEN terminal THEN p_occurred_at END);
  UPDATE public.paystack_momo_commitments SET consumed_at=now() WHERE reference=c.reference;
  IF terminal THEN RETURN 'revoked'; END IF;
  IF p_mode='test' THEN RETURN 'test_recorded'; END IF;
  IF period_end_at<=now() THEN RETURN 'historical'; END IF;
  INSERT INTO public.subscriptions(user_id,plan,status,provider,provider_subscription_id,provider_customer_id,provider_reference,
      customer_email,amount_minor,currency,current_period_start,current_period_end,grace_period_ends_at,canceled_at)
    VALUES(c.user_id,'builder','active','paystack_momo',NULL,p_customer_code,p_reference,c.email,p_amount_minor,p_currency,p_paid_at,period_end_at,NULL,NULL)
    ON CONFLICT(user_id) DO UPDATE SET plan='builder',status='active',provider='paystack_momo',provider_subscription_id=NULL,
      provider_customer_id=excluded.provider_customer_id,provider_reference=excluded.provider_reference,customer_email=excluded.customer_email,
      amount_minor=excluded.amount_minor,currency=excluded.currency,current_period_start=excluded.current_period_start,current_period_end=excluded.current_period_end,
      grace_period_ends_at=NULL,canceled_at=NULL
    WHERE (subscriptions.provider IS NULL AND subscriptions.plan='free' AND subscriptions.status='free') OR
      (subscriptions.provider='paystack_momo' AND subscriptions.provider_reference=previous_ref AND subscriptions.provider_subscription_id IS NULL);
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>1 THEN RAISE EXCEPTION 'Conflicting MoMo entitlement projection' USING ERRCODE='40001'; END IF;
  RETURN 'applied';
END $$;

-- This canonical one-time row cannot be fabricated by another ordinary
-- service-role billing writer. Independent account eligibility fields remain
-- editable, matching the existing Polar guard.
CREATE FUNCTION public.guard_momo_subscription_write() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE owner_name name;
BEGIN
  IF NEW.provider IS DISTINCT FROM 'paystack_momo' AND (TG_OP='INSERT' OR OLD.provider IS DISTINCT FROM 'paystack_momo') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['is_founding_member','trial_ends_at','updated_at'])=
       (to_jsonb(OLD)-ARRAY['is_founding_member','trial_ends_at','updated_at']) THEN RETURN NEW; END IF;
  SELECT pg_get_userbyid(proowner) INTO owner_name FROM pg_catalog.pg_proc
    WHERE oid='public.apply_paystack_momo_event(text,text,text,text,text,integer,text,timestamptz,uuid,text,text,integer,timestamptz)'::regprocedure;
  IF owner_name IS NULL OR current_user<>owner_name THEN RAISE EXCEPTION 'MoMo entitlement requires receipt projector' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_momo_subscription_write BEFORE INSERT OR UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.guard_momo_subscription_write();
REVOKE EXECUTE ON FUNCTION public.reserve_paystack_momo(uuid,text,text,text,text,integer,text),
 public.bind_paystack_momo_checkout(uuid,text,text,text),
 public.apply_paystack_momo_event(text,text,text,text,text,integer,text,timestamptz,uuid,text,text,integer,timestamptz),
 public.guard_momo_against_other_checkout(),public.guard_momo_receipt_collision(),public.guard_momo_subscription_write()
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_paystack_momo(uuid,text,text,text,text,integer,text),
 public.bind_paystack_momo_checkout(uuid,text,text,text),
 public.apply_paystack_momo_event(text,text,text,text,text,integer,text,timestamptz,uuid,text,text,integer,timestamptz)
 TO service_role;
COMMIT;
