BEGIN;

-- Additive correction: preserve the earlier migration and existing receipts.
-- Polar's terminal subscription.revoked event ends that exact subscription;
-- unlike cancel/resume, it cannot be superseded by event delivery order.
CREATE OR REPLACE FUNCTION public.apply_polar_entitlement(
  p_event_id text, p_order_id text, p_event_kind text, p_reason text,
  p_occurred_at timestamptz, p_user_id uuid, p_subscription_id text, p_customer_id text,
  p_product_id text, p_period_start timestamptz, p_period_end timestamptz,
  p_amount_minor integer, p_currency text, p_founding boolean
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  current_row public.subscriptions%ROWTYPE;
  changed integer;
  is_paid boolean := p_event_kind = 'order.paid';
  is_first boolean;
BEGIN
  IF p_event_id IS NULL OR length(btrim(p_event_id)) NOT BETWEEN 1 AND 200
     OR p_subscription_id IS NULL OR length(btrim(p_subscription_id)) NOT BETWEEN 1 AND 200
     OR p_customer_id IS NULL OR length(btrim(p_customer_id)) NOT BETWEEN 1 AND 200
     OR p_product_id IS NULL OR length(btrim(p_product_id)) NOT BETWEEN 1 AND 200
     OR p_user_id IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
     OR coalesce(p_event_kind,'') NOT IN ('order.paid','subscription.canceled','subscription.uncanceled','subscription.revoked')
  THEN RETURN 'invalid'; END IF;
  IF is_paid THEN
    IF p_order_id IS NULL OR length(btrim(p_order_id)) NOT BETWEEN 1 AND 200
       OR coalesce(p_reason,'') NOT IN ('subscription_create','subscription_cycle')
       OR p_amount_minor IS NULL OR p_amount_minor <= 0 OR coalesce(p_currency,'') !~ '^[A-Z]{3}$'
       OR p_period_start IS NULL OR p_period_end IS NULL
       OR NOT isfinite(p_period_start) OR NOT isfinite(p_period_end) OR p_period_end <= p_period_start
       OR p_occurred_at < p_period_start OR p_occurred_at >= p_period_end
    THEN RETURN 'invalid'; END IF;
  ELSIF p_order_id IS NOT NULL OR p_reason IS NOT NULL OR p_period_start IS NOT NULL OR p_period_end IS NOT NULL
     OR p_amount_minor IS NOT NULL OR p_currency IS NOT NULL
  THEN RETURN 'invalid'; END IF;

  -- All Polar writes take these locks in this order, including before a user has a row.
  PERFORM pg_advisory_xact_lock(hashtextextended('polar-sub:' || p_subscription_id, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('polar-user:' || p_user_id::text, 0));
  IF EXISTS (SELECT FROM public.polar_entitlement_receipts
             WHERE event_id=p_event_id OR (p_order_id IS NOT NULL AND order_id=p_order_id))
  THEN RETURN 'duplicate'; END IF;
  IF EXISTS (SELECT FROM public.subscriptions WHERE provider='polar'
       AND provider_subscription_id=p_subscription_id AND user_id<>p_user_id)
  THEN RETURN 'ownership_mismatch'; END IF;

  IF is_paid AND EXISTS (
    SELECT FROM public.polar_entitlement_receipts
      WHERE event_kind='subscription.revoked' AND subscription_id=p_subscription_id
        AND customer_id=p_customer_id AND product_id=p_product_id
  ) THEN RETURN 'ownership_mismatch'; END IF;

  SELECT * INTO current_row FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
  is_first := current_row.user_id IS NULL OR (current_row.provider IS NULL AND current_row.plan='free');
  IF is_first THEN
    IF p_event_kind='subscription.revoked' THEN
      -- Record terminal evidence even if delivery beats the first paid callback.
      INSERT INTO public.polar_entitlement_receipts(event_id,order_id,event_kind,user_id,subscription_id,customer_id,product_id,occurred_at)
      VALUES(p_event_id,NULL,p_event_kind,p_user_id,p_subscription_id,p_customer_id,p_product_id,p_occurred_at)
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS changed = ROW_COUNT;
      IF changed=0 THEN RETURN 'duplicate'; END IF;
      RETURN 'applied';
    END IF;
    IF NOT is_paid OR p_reason <> 'subscription_create' THEN RETURN 'awaiting_first_order'; END IF;
  ELSE
    IF current_row.provider IS DISTINCT FROM 'polar'
       OR current_row.provider_subscription_id IS DISTINCT FROM p_subscription_id
       OR current_row.provider_customer_id IS DISTINCT FROM p_customer_id
    THEN RETURN 'ownership_mismatch'; END IF;
    IF current_row.polar_paid_at IS NULL OR current_row.polar_product_id IS NULL
    THEN RETURN 'legacy_unverified'; END IF;
    IF current_row.polar_product_id IS DISTINCT FROM p_product_id OR current_row.status='canceled'
    THEN RETURN 'ownership_mismatch'; END IF;
    IF is_paid THEN
      -- Renewal cannot rewind time, overlap the existing period or change currency.
      IF p_occurred_at <= current_row.polar_paid_at
         OR p_period_start < current_row.current_period_end
         OR p_period_end <= current_row.current_period_end THEN RETURN 'stale'; END IF;
      IF p_reason <> 'subscription_cycle' OR current_row.currency IS DISTINCT FROM p_currency
      THEN RETURN 'ownership_mismatch'; END IF;
    ELSE
      -- A terminal revocation of the exact subscription is irreversible. A
      -- delayed authenticated terminal event must not be discarded against a
      -- newer paid-period or ordinary cancellation/resume watermark. Identity
      -- and legacy baseline checks above still apply.
      IF p_event_kind <> 'subscription.revoked' AND (
         p_occurred_at < current_row.current_period_start
         OR (current_row.polar_lifecycle_at IS NOT NULL AND p_occurred_at <= current_row.polar_lifecycle_at)
      ) THEN RETURN 'stale'; END IF;
      IF p_event_kind='subscription.uncanceled' AND p_occurred_at >= current_row.current_period_end
      THEN RETURN 'stale'; END IF;
    END IF;
  END IF;

  INSERT INTO public.polar_entitlement_receipts(event_id,order_id,event_kind,user_id,subscription_id,customer_id,product_id,occurred_at)
  VALUES(p_event_id,p_order_id,p_event_kind,p_user_id,p_subscription_id,p_customer_id,p_product_id,p_occurred_at)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed = 0 THEN RETURN 'duplicate'; END IF;

  IF is_paid THEN
    INSERT INTO public.subscriptions(user_id,plan,status,provider,provider_subscription_id,
      provider_customer_id,provider_reference,current_period_start,current_period_end,polar_paid_at,
      polar_product_id,amount_minor,currency,is_founding_member)
    VALUES(p_user_id,'builder','active','polar',p_subscription_id,p_customer_id,p_order_id,
       p_period_start,p_period_end,p_occurred_at,p_product_id,p_amount_minor,p_currency,coalesce(p_founding,false))
    ON CONFLICT(user_id) DO UPDATE SET plan='builder',status='active',provider='polar',
      provider_subscription_id=excluded.provider_subscription_id,provider_customer_id=excluded.provider_customer_id,
      provider_reference=excluded.provider_reference,current_period_start=excluded.current_period_start,
      current_period_end=excluded.current_period_end,polar_paid_at=excluded.polar_paid_at,
      polar_product_id=excluded.polar_product_id,amount_minor=excluded.amount_minor,currency=excluded.currency,
      is_founding_member=coalesce(subscriptions.is_founding_member,false) OR excluded.is_founding_member,
      grace_period_ends_at=NULL,
      canceled_at=CASE WHEN subscriptions.provider='polar' THEN subscriptions.canceled_at ELSE NULL END
    WHERE (subscriptions.provider IS NULL AND subscriptions.plan='free')
       OR (subscriptions.provider='polar' AND subscriptions.provider_subscription_id=p_subscription_id
           AND subscriptions.provider_customer_id=p_customer_id AND subscriptions.status <> 'canceled');
  ELSE
    UPDATE public.subscriptions SET
      plan=CASE WHEN p_event_kind='subscription.revoked' THEN 'free' ELSE plan END,
      status=CASE WHEN p_event_kind='subscription.revoked' THEN 'canceled' ELSE status END,
      grace_period_ends_at=CASE WHEN p_event_kind='subscription.revoked' THEN NULL ELSE grace_period_ends_at END,
      canceled_at=CASE WHEN p_event_kind='subscription.uncanceled' THEN NULL ELSE p_occurred_at END,
      polar_lifecycle_at=greatest(polar_lifecycle_at,p_occurred_at)
    WHERE user_id=p_user_id AND provider='polar' AND provider_subscription_id=p_subscription_id
         AND provider_customer_id=p_customer_id AND polar_product_id=p_product_id;
  END IF;

  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 1 THEN
    RAISE EXCEPTION 'Protected Polar entitlement changed concurrently' USING ERRCODE='40001';
  END IF;
  RETURN 'applied';
END
$fn$;

-- CREATE OR REPLACE preserves ownership/ACL; reassert only the original service
-- role grant, and leave the original trigger and ledger unchanged.
REVOKE EXECUTE ON FUNCTION public.apply_polar_entitlement(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_polar_entitlement(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean)
  TO service_role;
COMMIT;
