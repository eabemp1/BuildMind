-- Additive, default-off Paystack commitment and paid receipt store.
-- No backfill or rewrite of existing subscriptions. Test receipts never project
-- live access. All mutation functions are service-role-only.
CREATE TABLE public.paystack_checkout_commitments (
  reference text PRIMARY KEY CHECK (reference ~ '^bm-[0-9a-f-]{36}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('live','test')),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 320 AND email=lower(btrim(email))),
  plan_code text NOT NULL CHECK (plan_code ~ '^PLN_[A-Za-z0-9]+$'),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency='GHS'),
  reserved_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz,
  last_reconcile_scan_at timestamptz
);
-- An ambiguous initialize must keep the original attempt. Do not automatically
-- release it after a timeout: an already-issued checkout may still be payable.
CREATE UNIQUE INDEX paystack_one_open_checkout ON public.paystack_checkout_commitments(user_id,mode)
  WHERE consumed_at IS NULL;
CREATE TABLE public.paystack_paid_receipts (
  mode text NOT NULL CHECK (mode IN ('live','test')),
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 120),
  transaction_id text NOT NULL CHECK (transaction_id ~ '^[1-9][0-9]{0,19}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  commitment_reference text NOT NULL REFERENCES public.paystack_checkout_commitments(reference) ON DELETE CASCADE,
  customer_code text NOT NULL CHECK (customer_code ~ '^CUS_[A-Za-z0-9]+$'),
  subscription_code text NOT NULL CHECK (subscription_code ~ '^SUB_[A-Za-z0-9]+$'),
  plan_code text NOT NULL CHECK (plan_code ~ '^PLN_[A-Za-z0-9]+$'),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency='GHS'),
  paid_at timestamptz NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  committed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(mode,reference),
  UNIQUE(mode,transaction_id),
  UNIQUE(mode,subscription_code,period_start),
  CHECK(period_start<=paid_at AND paid_at<period_end),
  CHECK(period_end>period_start)
);
CREATE TABLE public.paystack_entitlement_bindings (
  mode text NOT NULL CHECK (mode IN ('live','test')),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  commitment_reference text NOT NULL REFERENCES public.paystack_checkout_commitments(reference) ON DELETE CASCADE,
  customer_code text NOT NULL,
  subscription_code text NOT NULL,
  plan_code text NOT NULL,
  amount_minor integer NOT NULL CHECK (amount_minor>0),
  currency text NOT NULL CHECK (currency='GHS'),
  current_reference text NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  canceled_at timestamptz,
  grace_end timestamptz,
  receipt_revoked_at timestamptz,
  last_reconcile_scan_at timestamptz,
  lifecycle_at timestamptz NOT NULL,
  PRIMARY KEY(mode,user_id),
  UNIQUE(mode,customer_code),
  UNIQUE(mode,subscription_code),
  FOREIGN KEY(mode,current_reference) REFERENCES public.paystack_paid_receipts(mode,reference),
  CHECK(period_end>period_start)
);
CREATE TABLE public.paystack_payment_adjustments (
  mode text NOT NULL CHECK(mode IN ('live','test')),
  kind text NOT NULL CHECK(kind IN ('refund','dispute')),
  event_id text NOT NULL CHECK(length(event_id) BETWEEN 1 AND 120),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reference text NOT NULL,
  transaction_id text NOT NULL CHECK(transaction_id ~ '^[1-9][0-9]{0,19}$'),
  amount_minor integer NOT NULL CHECK(amount_minor>0),
  original_amount_minor integer NOT NULL CHECK(original_amount_minor>=amount_minor),
  customer_code text,
  subscription_code text,
  plan_code text,
  currency text NOT NULL CHECK(currency='GHS'),
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY(mode,kind,event_id)
);
CREATE INDEX paystack_adjustment_tx ON public.paystack_payment_adjustments(mode,transaction_id);
CREATE INDEX paystack_commitments_owner ON public.paystack_checkout_commitments(user_id);
CREATE INDEX paystack_receipts_owner ON public.paystack_paid_receipts(user_id,paid_at DESC);
CREATE INDEX paystack_bindings_owner ON public.paystack_entitlement_bindings(user_id);
CREATE INDEX paystack_adjustment_owner ON public.paystack_payment_adjustments(user_id,occurred_at DESC);
CREATE TABLE public.paystack_lifecycle_receipts (
  mode text NOT NULL CHECK(mode IN ('live','test')),
  event_id text NOT NULL CHECK(length(event_id) BETWEEN 1 AND 180),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subscription_code text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('failure','nonrenew','disable')),
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY(mode,event_id)
);
CREATE INDEX paystack_lifecycle_owner ON public.paystack_lifecycle_receipts(user_id,occurred_at DESC);
-- Durable notification intent, not a sender. No new scheduler/provider calls.
-- Only verified current live receipt commits create rows; pending terminal
-- reversals suppress the exact receipt notice before any future delivery.
CREATE TABLE public.paystack_payment_notice_outbox (
  mode text NOT NULL CHECK(mode='live'),
  reference text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('customer_confirmation','owner_first_paid')),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  suppressed_at timestamptz,
  delivered_at timestamptz,
  PRIMARY KEY(mode,reference,kind),
  FOREIGN KEY(mode,reference) REFERENCES public.paystack_paid_receipts(mode,reference) ON DELETE CASCADE
);
CREATE INDEX paystack_notice_owner ON public.paystack_payment_notice_outbox(user_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['paystack_checkout_commitments','paystack_paid_receipts','paystack_entitlement_bindings','paystack_payment_adjustments','paystack_lifecycle_receipts','paystack_payment_notice_outbox'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role',t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO service_role',t);
  END LOOP;
END $$;

CREATE FUNCTION public.reserve_paystack_checkout(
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
  IF EXISTS(SELECT 1 FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND user_id=p_user_id)
    THEN RETURN 'existing_subscription'; END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_checkout_commitments WHERE mode=p_mode AND user_id=p_user_id AND consumed_at IS NULL)
    THEN RETURN 'existing_attempt'; END IF;
  IF p_mode='live' THEN
    SELECT * INTO s FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
    IF s.user_id IS NOT NULL AND (s.provider IS NOT NULL OR s.plan<>'free') THEN RETURN 'legacy_or_other_provider'; END IF;
  END IF;
  INSERT INTO public.paystack_checkout_commitments(reference,user_id,mode,email,plan_code,amount_minor,currency)
    VALUES(p_reference,p_user_id,p_mode,p_email,p_plan_code,p_amount_minor,p_currency);
  RETURN 'reserved';
END $$;

-- An adjustment counts as terminal only for this exact transaction/ref/amount.
-- Distinct verified processed refunds may total the original amount; a full
-- verified accepted dispute is independently terminal, never double-counted.
CREATE FUNCTION public.paystack_terminal_adjusted(p_mode text,p_tx text,p_ref text,p_amount integer,p_currency text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(sum(amount_minor) FILTER(WHERE kind='refund'),0)>=p_amount
    OR coalesce(bool_or(kind='dispute' AND amount_minor=p_amount),false)
  FROM public.paystack_payment_adjustments
  WHERE mode=p_mode AND transaction_id=p_tx AND reference=p_ref AND original_amount_minor=p_amount AND currency=p_currency;
$$;

CREATE FUNCTION public.apply_paystack_paid(
  p_mode text,p_reference text,p_transaction_id text,p_customer_code text,p_customer_email text,
  p_subscription_code text,p_plan_code text,p_amount_minor integer,p_currency text,
  p_paid_at timestamptz,p_period_start timestamptz,p_period_end timestamptz,
  p_metadata_user_id uuid,p_expected_user_id uuid DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  c public.paystack_checkout_commitments%ROWTYPE;
  b public.paystack_entitlement_bindings%ROWTYPE;
  r public.paystack_paid_receipts%ROWTYPE;
  s public.subscriptions%ROWTYPE;
  target uuid;
  initial boolean;
  reversed boolean;
  affected integer;
  decision text;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('live','test')
    OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 1 AND 120
    OR p_transaction_id IS NULL OR p_transaction_id !~ '^[1-9][0-9]{0,19}$'
    OR p_customer_code IS NULL OR p_customer_code !~ '^CUS_[A-Za-z0-9]+$'
    OR p_subscription_code IS NULL OR p_subscription_code !~ '^SUB_[A-Za-z0-9]+$'
    OR p_plan_code IS NULL OR p_plan_code !~ '^PLN_[A-Za-z0-9]+$'
    OR p_customer_email IS NULL OR p_customer_email<>lower(btrim(p_customer_email))
    OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_currency IS DISTINCT FROM 'GHS'
    OR p_paid_at IS NULL OR p_period_start IS NULL OR p_period_end IS NULL
    OR p_paid_at>now()+interval '5 minutes' OR NOT(p_period_start<=p_paid_at AND p_paid_at<p_period_end)
    OR p_period_end-p_period_start < interval '25 days' OR p_period_end-p_period_start>interval '35 days'
  THEN RETURN 'invalid'; END IF;
  SELECT * INTO c FROM public.paystack_checkout_commitments WHERE reference=p_reference AND mode=p_mode;
  initial := c.reference IS NOT NULL;
  IF initial THEN target:=c.user_id;
  ELSE SELECT * INTO b FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND subscription_code=p_subscription_code; target:=b.user_id; END IF;
  IF target IS NULL THEN RETURN 'unverified'; END IF;
  IF (p_expected_user_id IS NOT NULL AND p_expected_user_id<>target)
    OR (p_metadata_user_id IS NOT NULL AND p_metadata_user_id<>target) THEN RETURN 'ownership_mismatch'; END IF;
  -- Lock one owner's payment lifecycle before checking the reservation/receipt.
  -- Transaction lock also orders a refund arriving before the success event.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||target::text,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-tx:'||p_mode||':'||p_transaction_id,0));
  SELECT * INTO b FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND user_id=target FOR UPDATE;
  IF initial THEN
    SELECT * INTO c FROM public.paystack_checkout_commitments WHERE reference=p_reference AND mode=p_mode FOR UPDATE;
    IF c.user_id IS DISTINCT FROM target OR p_metadata_user_id IS DISTINCT FROM target
      OR c.email<>p_customer_email OR c.plan_code<>p_plan_code OR c.amount_minor<>p_amount_minor OR c.currency<>p_currency
      OR p_paid_at<c.reserved_at-interval '5 minutes' OR p_paid_at>c.reserved_at+interval '24 hours'
    THEN RETURN 'ownership_mismatch'; END IF;
  ELSE
    IF b.user_id IS NULL OR b.subscription_code<>p_subscription_code OR b.customer_code<>p_customer_code
      OR b.plan_code<>p_plan_code OR b.amount_minor<>p_amount_minor OR b.currency<>p_currency THEN RETURN 'ownership_mismatch'; END IF;
    SELECT * INTO c FROM public.paystack_checkout_commitments WHERE reference=b.commitment_reference;
    IF c.email<>p_customer_email THEN RETURN 'ownership_mismatch'; END IF;
  END IF;
  SELECT * INTO r FROM public.paystack_paid_receipts WHERE mode=p_mode AND (reference=p_reference OR transaction_id=p_transaction_id) LIMIT 1;
  IF r.reference IS NOT NULL THEN
    IF r.reference<>p_reference OR r.transaction_id<>p_transaction_id OR r.user_id<>target
      OR r.customer_code<>p_customer_code OR r.subscription_code<>p_subscription_code OR r.plan_code<>p_plan_code
      OR r.amount_minor<>p_amount_minor OR r.currency<>p_currency OR r.paid_at<>p_paid_at
      OR r.period_start<>p_period_start OR r.period_end<>p_period_end THEN RETURN 'ownership_mismatch'; END IF;
    -- Only a still-current, nonterminal live exact receipt can report Builder on a callback replay.
    IF p_mode='live' AND b.current_reference=p_reference AND b.receipt_revoked_at IS NULL AND b.period_end>now()
      AND EXISTS(SELECT 1 FROM public.subscriptions WHERE user_id=target AND provider='paystack'
        AND provider_subscription_id=p_subscription_code AND provider_customer_id=p_customer_code
        AND provider_reference=p_reference AND plan='builder' AND status IN ('active','grace'))
    THEN RETURN 'duplicate_active'; END IF;
    RETURN 'duplicate';
  END IF;
  IF initial AND (c.consumed_at IS NOT NULL OR b.user_id IS NOT NULL) THEN RETURN 'unverified'; END IF;
  IF NOT initial AND (b.canceled_at IS NOT NULL OR p_period_start<b.period_end
      OR p_period_end<=b.period_end OR p_paid_at<b.lifecycle_at)
    THEN RETURN 'stale'; END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_entitlement_bindings WHERE mode=p_mode
      AND (customer_code=p_customer_code OR subscription_code=p_subscription_code) AND user_id<>target)
    THEN RETURN 'ownership_mismatch'; END IF;
  IF p_mode='live' THEN
    SELECT * INTO s FROM public.subscriptions WHERE user_id=target FOR UPDATE;
    IF initial THEN
      IF s.user_id IS NOT NULL AND (s.provider IS NOT NULL OR s.plan<>'free') THEN RETURN 'legacy_or_other_provider'; END IF;
    ELSIF s.user_id IS NULL OR s.provider IS DISTINCT FROM 'paystack'
      OR s.provider_subscription_id IS DISTINCT FROM p_subscription_code
      OR s.provider_customer_id IS DISTINCT FROM p_customer_code OR s.provider_reference IS DISTINCT FROM b.current_reference
      THEN RETURN 'ownership_mismatch'; END IF;
  END IF;
  reversed:=public.paystack_terminal_adjusted(p_mode,p_transaction_id,p_reference,p_amount_minor,p_currency);
  INSERT INTO public.paystack_paid_receipts(mode,reference,transaction_id,user_id,commitment_reference,customer_code,subscription_code,
    plan_code,amount_minor,currency,paid_at,period_start,period_end)
    VALUES(p_mode,p_reference,p_transaction_id,target,c.reference,p_customer_code,p_subscription_code,p_plan_code,p_amount_minor,p_currency,
      p_paid_at,p_period_start,p_period_end);
  IF initial THEN
    UPDATE public.paystack_checkout_commitments SET consumed_at=now() WHERE reference=c.reference;
    INSERT INTO public.paystack_entitlement_bindings(mode,user_id,commitment_reference,customer_code,subscription_code,plan_code,
         amount_minor,currency,current_reference,period_start,period_end,lifecycle_at,receipt_revoked_at)
      VALUES(p_mode,target,c.reference,p_customer_code,p_subscription_code,p_plan_code,p_amount_minor,p_currency,p_reference,
        p_period_start,p_period_end,p_paid_at,CASE WHEN reversed THEN now() END);
  ELSE
    UPDATE public.paystack_entitlement_bindings SET current_reference=p_reference,period_start=p_period_start,period_end=p_period_end,
      lifecycle_at=p_paid_at,grace_end=NULL,receipt_revoked_at=CASE WHEN reversed THEN now() END
      WHERE mode=p_mode AND user_id=target;
  END IF;
  IF p_mode='test' THEN RETURN 'test_recorded'; END IF;
  decision:=CASE WHEN reversed THEN 'revoked' WHEN p_period_end<=now() THEN 'historical' ELSE 'applied' END;
  -- Guard even if another provider concurrently inserted a row after our SELECT.
  -- A conflicting projection aborts the entire receipt + binding transaction.
  INSERT INTO public.subscriptions(user_id,plan,status,provider,provider_subscription_id,provider_customer_id,provider_reference,
      customer_email,amount_minor,currency,current_period_start,current_period_end,grace_period_ends_at,canceled_at)
    VALUES(target,CASE WHEN decision='applied' THEN 'builder' ELSE 'free' END,
      CASE WHEN decision='applied' THEN 'active' ELSE 'canceled' END,'paystack',p_subscription_code,p_customer_code,p_reference,
      c.email,p_amount_minor,p_currency,p_period_start,p_period_end,NULL,NULL)
    ON CONFLICT(user_id) DO UPDATE SET
      plan=excluded.plan,status=excluded.status,provider=excluded.provider,provider_subscription_id=excluded.provider_subscription_id,
      provider_customer_id=excluded.provider_customer_id,provider_reference=excluded.provider_reference,
      customer_email=excluded.customer_email,amount_minor=excluded.amount_minor,currency=excluded.currency,
      current_period_start=excluded.current_period_start,current_period_end=excluded.current_period_end,
      grace_period_ends_at=NULL,canceled_at=excluded.canceled_at
    WHERE (initial AND subscriptions.provider IS NULL AND subscriptions.plan='free')
       OR (NOT initial AND subscriptions.provider='paystack' AND subscriptions.provider_subscription_id=p_subscription_code
           AND subscriptions.provider_customer_id=p_customer_code AND subscriptions.provider_reference=b.current_reference
           AND subscriptions.canceled_at IS NULL);
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>1 THEN RAISE EXCEPTION 'Paystack conflicting entitlement projection' USING ERRCODE='40001'; END IF;
  IF decision='applied' THEN
    INSERT INTO public.paystack_payment_notice_outbox(mode,reference,kind,user_id)
      VALUES('live',p_reference,'customer_confirmation',target);
    IF initial THEN
      INSERT INTO public.paystack_payment_notice_outbox(mode,reference,kind,user_id)
        VALUES('live',p_reference,'owner_first_paid',target);
    END IF;
  END IF;
  RETURN decision;
END $$;

CREATE FUNCTION public.apply_paystack_lifecycle(
  p_mode text,p_subscription_code text,p_customer_code text,p_plan_code text,p_kind text,p_event_id text,
  p_occurred_at timestamptz,p_due_at timestamptz DEFAULT NULL,p_expected_updated_at timestamptz DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.paystack_entitlement_bindings%ROWTYPE; s public.subscriptions%ROWTYPE; ends timestamptz;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('live','test') OR p_kind IS NULL OR p_kind NOT IN ('failure','nonrenew','disable')
    OR p_event_id IS NULL OR length(p_event_id) NOT BETWEEN 1 AND 180 OR p_occurred_at IS NULL OR p_occurred_at>now()+interval '5 minutes'
    OR p_subscription_code IS NULL OR p_customer_code IS NULL OR p_plan_code IS NULL
    OR (p_expected_updated_at IS NOT NULL AND (p_mode<>'live' OR p_kind='failure')) THEN RETURN 'invalid'; END IF;
  SELECT * INTO b FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND subscription_code=p_subscription_code;
  IF b.user_id IS NULL THEN RETURN 'unverified'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||b.user_id::text,0));
  SELECT * INTO b FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND subscription_code=p_subscription_code FOR UPDATE;
  IF b.customer_code IS DISTINCT FROM p_customer_code OR b.plan_code IS DISTINCT FROM p_plan_code THEN RETURN 'ownership_mismatch'; END IF;
  IF p_mode='live' THEN
    SELECT * INTO s FROM public.subscriptions WHERE user_id=b.user_id FOR UPDATE;
    IF s.user_id IS NULL OR s.provider IS DISTINCT FROM 'paystack' OR s.provider_subscription_id IS DISTINCT FROM b.subscription_code
      OR s.provider_customer_id IS DISTINCT FROM b.customer_code OR s.provider_reference IS DISTINCT FROM b.current_reference
    THEN RETURN 'ownership_mismatch'; END IF;
    IF p_expected_updated_at IS NOT NULL AND s.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN 'canonical_changed'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.paystack_lifecycle_receipts WHERE mode=p_mode AND event_id=p_event_id AND user_id=b.user_id
    AND subscription_code=p_subscription_code AND kind=p_kind AND occurred_at=p_occurred_at) THEN RETURN 'duplicate'; END IF;
  IF p_occurred_at<b.lifecycle_at THEN RETURN 'stale'; END IF;
  IF p_kind='failure' THEN
    -- Grace derives from the already-paid end, not callback/processing time.
    IF b.receipt_revoked_at IS NOT NULL OR b.canceled_at IS NOT NULL OR p_due_at IS NULL OR p_due_at<b.period_end OR p_due_at>b.period_end+interval '1 day'
      OR p_occurred_at<p_due_at-interval '5 minutes' OR now()<b.period_end OR now()>=b.period_end+interval '3 days'
    THEN RETURN 'stale'; END IF;
    ends:=b.period_end+interval '3 days';
    UPDATE public.paystack_entitlement_bindings SET grace_end=ends,lifecycle_at=p_occurred_at
      WHERE mode=p_mode AND user_id=b.user_id;
    IF p_mode='live' THEN
      UPDATE public.subscriptions SET status='grace',grace_period_ends_at=ends
        WHERE user_id=b.user_id AND provider='paystack' AND plan='builder' AND canceled_at IS NULL;
    END IF;
  ELSE
    -- Nonrenew/disable never shortens the confirmed paid interval; it only
    -- marks renewal stopped. Access naturally expires via current_period_end.
    UPDATE public.paystack_entitlement_bindings SET canceled_at=coalesce(canceled_at,p_occurred_at),lifecycle_at=p_occurred_at,
      grace_end=NULL WHERE mode=p_mode AND user_id=b.user_id;
    IF p_mode='live' THEN
      IF p_expected_updated_at IS NOT NULL THEN
        -- Authenticated account action: marker-only CAS while the canonical row is locked.
        UPDATE public.subscriptions SET canceled_at=coalesce(canceled_at,p_occurred_at)
          WHERE user_id=b.user_id AND provider='paystack' AND updated_at=p_expected_updated_at;
      ELSE
        UPDATE public.subscriptions SET canceled_at=coalesce(canceled_at,p_occurred_at),grace_period_ends_at=NULL,
          status=CASE WHEN status='grace' THEN 'active' ELSE status END
          WHERE user_id=b.user_id AND provider='paystack';
      END IF;
    END IF;
  END IF;
  INSERT INTO public.paystack_lifecycle_receipts(mode,event_id,user_id,subscription_code,kind,occurred_at)
    VALUES(p_mode,p_event_id,b.user_id,p_subscription_code,p_kind,p_occurred_at);
  RETURN 'applied';
END $$;

-- Adjustment inputs must come from authenticated provider GET evidence,
-- not a user-provided amount/status. A verified initial commitment or exact
-- bound renewal can hold an adjustment tombstone before its paid receipt.
CREATE FUNCTION public.apply_paystack_adjustment(
  p_mode text,p_kind text,p_event_id text,p_reference text,p_transaction_id text,p_currency text,
  p_amount_minor integer,p_original_amount_minor integer,p_occurred_at timestamptz,
  p_subscription_code text DEFAULT NULL,p_customer_code text DEFAULT NULL,p_plan_code text DEFAULT NULL,
  p_customer_email text DEFAULT NULL,p_metadata_user_id uuid DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.paystack_paid_receipts%ROWTYPE; c public.paystack_checkout_commitments%ROWTYPE;
  b public.paystack_entitlement_bindings%ROWTYPE; target uuid; old public.paystack_payment_adjustments%ROWTYPE;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('live','test') OR p_kind IS NULL OR p_kind NOT IN ('refund','dispute')
    OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 1 AND 120
    OR p_transaction_id IS NULL OR p_transaction_id !~ '^[1-9][0-9]{0,19}$'
    OR p_event_id IS NULL OR length(p_event_id) NOT BETWEEN 1 AND 120
    OR p_amount_minor IS NULL OR p_amount_minor<=0 OR p_original_amount_minor IS NULL OR p_original_amount_minor<p_amount_minor
    OR p_currency IS DISTINCT FROM 'GHS' OR p_occurred_at IS NULL OR p_occurred_at>now()+interval '5 minutes' THEN RETURN 'invalid'; END IF;
  SELECT * INTO r FROM public.paystack_paid_receipts WHERE mode=p_mode AND reference=p_reference AND transaction_id=p_transaction_id;
  IF r.user_id IS NOT NULL THEN target:=r.user_id;
  ELSE
    SELECT * INTO c FROM public.paystack_checkout_commitments WHERE mode=p_mode AND reference=p_reference;
    target:=c.user_id;
    IF target IS NULL AND p_subscription_code IS NOT NULL THEN
      SELECT * INTO b FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND subscription_code=p_subscription_code;
      target:=b.user_id;
    END IF;
  END IF;
  IF target IS NULL THEN RETURN 'unverified'; END IF;
  IF p_metadata_user_id IS NOT NULL AND p_metadata_user_id<>target THEN RETURN 'ownership_mismatch'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||target::text,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-tx:'||p_mode||':'||p_transaction_id,0));
  SELECT * INTO r FROM public.paystack_paid_receipts WHERE mode=p_mode AND reference=p_reference AND transaction_id=p_transaction_id;
  IF r.user_id IS NOT NULL THEN
    IF r.user_id<>target OR r.amount_minor<>p_original_amount_minor OR r.currency<>p_currency OR p_occurred_at<r.paid_at
      OR (p_subscription_code IS NOT NULL AND p_subscription_code<>r.subscription_code)
      OR (p_customer_code IS NOT NULL AND p_customer_code<>r.customer_code)
      OR (p_plan_code IS NOT NULL AND p_plan_code<>r.plan_code)
      THEN RETURN 'ownership_mismatch'; END IF;
  ELSE
    SELECT * INTO c FROM public.paystack_checkout_commitments WHERE mode=p_mode AND reference=p_reference;
    IF c.user_id IS NOT NULL THEN
      IF c.user_id IS DISTINCT FROM target OR p_metadata_user_id IS DISTINCT FROM target OR c.email IS DISTINCT FROM p_customer_email
        OR c.amount_minor<>p_original_amount_minor OR c.currency<>p_currency OR p_occurred_at<c.reserved_at
        THEN RETURN 'ownership_mismatch'; END IF;
    ELSE
      -- Full/partial renewal adjustment may arrive before the success receipt.
      -- Exact provider-proven renewal subscription/customer/plan and original
      -- commitment email bind the tombstone without fabricating a paid row.
      SELECT * INTO b FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND user_id=target FOR UPDATE;
      IF b.user_id IS NULL OR b.subscription_code IS DISTINCT FROM p_subscription_code OR b.customer_code IS DISTINCT FROM p_customer_code
        OR b.plan_code IS DISTINCT FROM p_plan_code OR b.amount_minor<>p_original_amount_minor OR b.currency<>p_currency
        OR p_occurred_at<b.period_start THEN RETURN 'ownership_mismatch'; END IF;
      SELECT * INTO c FROM public.paystack_checkout_commitments WHERE reference=b.commitment_reference;
      IF c.user_id IS DISTINCT FROM target OR c.email IS DISTINCT FROM p_customer_email THEN RETURN 'ownership_mismatch'; END IF;
    END IF;
  END IF;
  SELECT * INTO old FROM public.paystack_payment_adjustments WHERE mode=p_mode AND kind=p_kind AND event_id=p_event_id;
  IF old.event_id IS NOT NULL THEN
    IF old.user_id=target AND old.reference=p_reference AND old.transaction_id=p_transaction_id
      AND old.amount_minor=p_amount_minor AND old.original_amount_minor=p_original_amount_minor AND old.currency=p_currency THEN RETURN 'duplicate'; END IF;
    RETURN 'ownership_mismatch';
  END IF;
  INSERT INTO public.paystack_payment_adjustments(mode,kind,event_id,user_id,reference,transaction_id,amount_minor,
    original_amount_minor,currency,occurred_at,customer_code,subscription_code,plan_code)
    VALUES(p_mode,p_kind,p_event_id,target,p_reference,p_transaction_id,p_amount_minor,p_original_amount_minor,p_currency,p_occurred_at,
       coalesce(r.customer_code,p_customer_code),coalesce(r.subscription_code,p_subscription_code),coalesce(r.plan_code,p_plan_code));
  IF NOT public.paystack_terminal_adjusted(p_mode,p_transaction_id,p_reference,p_original_amount_minor,p_currency) THEN RETURN 'partial'; END IF;
  UPDATE public.paystack_payment_notice_outbox SET suppressed_at=coalesce(suppressed_at,p_occurred_at)
    WHERE mode=p_mode AND reference=p_reference AND user_id=target AND delivered_at IS NULL;
  SELECT * INTO b FROM public.paystack_entitlement_bindings WHERE mode=p_mode AND user_id=target FOR UPDATE;
  IF b.current_reference=p_reference AND r.user_id=target THEN
    UPDATE public.paystack_entitlement_bindings SET receipt_revoked_at=coalesce(receipt_revoked_at,p_occurred_at),grace_end=NULL
      WHERE mode=p_mode AND user_id=target;
    IF p_mode='live' THEN
      -- Exact transaction only: refunding an old cycle cannot evict a later paid cycle or Polar account.
      UPDATE public.subscriptions SET plan='free',status='canceled',grace_period_ends_at=NULL
        WHERE user_id=target AND provider='paystack' AND provider_subscription_id=b.subscription_code
          AND provider_customer_id=b.customer_code AND provider_reference=p_reference;
    END IF;
  END IF;
  RETURN 'terminal';
END $$;

CREATE INDEX paystack_pending_scan ON public.paystack_checkout_commitments(mode,last_reconcile_scan_at,reference) WHERE consumed_at IS NULL;
CREATE INDEX paystack_binding_scan ON public.paystack_entitlement_bindings(mode,last_reconcile_scan_at,user_id);
CREATE FUNCTION public.claim_paystack_reconcile_batch(p_mode text,p_test_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE commitments jsonb; bindings jsonb;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('live','test') OR (p_mode='test' AND p_test_user_id IS NULL)
    THEN RAISE EXCEPTION 'Invalid Paystack reconcile mode'; END IF;
  WITH candidates AS (
    SELECT reference FROM public.paystack_checkout_commitments
      WHERE mode=p_mode AND consumed_at IS NULL AND (p_mode='live' OR user_id=p_test_user_id)
      ORDER BY last_reconcile_scan_at NULLS FIRST,reference LIMIT 8 FOR UPDATE SKIP LOCKED
  ), scanned AS (
    UPDATE public.paystack_checkout_commitments c SET last_reconcile_scan_at=clock_timestamp()
      FROM candidates x WHERE c.reference=x.reference RETURNING c.reference,c.user_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('reference',reference,'user_id',user_id)), '[]'::jsonb) INTO commitments FROM scanned;
  WITH candidates AS (
    SELECT user_id FROM public.paystack_entitlement_bindings
      WHERE mode=p_mode AND (p_mode='live' OR user_id=p_test_user_id)
      ORDER BY last_reconcile_scan_at NULLS FIRST,user_id LIMIT 5 FOR UPDATE SKIP LOCKED
  ), scanned AS (
    UPDATE public.paystack_entitlement_bindings b SET last_reconcile_scan_at=clock_timestamp()
      FROM candidates x WHERE b.mode=p_mode AND b.user_id=x.user_id
      RETURNING b.user_id,b.subscription_code,b.customer_code,b.plan_code,b.amount_minor,b.period_end,b.canceled_at,b.receipt_revoked_at
  )
  SELECT coalesce(jsonb_agg(to_jsonb(scanned)), '[]'::jsonb) INTO bindings FROM scanned;
  RETURN jsonb_build_object('commitments',commitments,'bindings',bindings);
END $$;
REVOKE ALL ON FUNCTION public.claim_paystack_reconcile_batch(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_paystack_reconcile_batch(text,uuid) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_paystack_checkout(uuid,text,text,text,text,integer,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.paystack_terminal_adjusted(text,text,text,integer,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.apply_paystack_paid(text,text,text,text,text,text,text,integer,text,timestamptz,timestamptz,timestamptz,uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.apply_paystack_lifecycle(text,text,text,text,text,text,timestamptz,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.apply_paystack_adjustment(text,text,text,text,text,text,integer,integer,timestamptz,text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_paystack_checkout(uuid,text,text,text,text,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_paystack_paid(text,text,text,text,text,text,text,integer,text,timestamptz,timestamptz,timestamptz,uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_paystack_lifecycle(text,text,text,text,text,text,timestamptz,timestamptz,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_paystack_adjustment(text,text,text,text,text,text,integer,integer,timestamptz,text,text,text,text,uuid) TO service_role;
