BEGIN;
-- First paid orders must match the durable, provider-returned checkout identity.
-- This wrapper executes the existing projector in the same transaction while
-- retaining the shared owner lock. Legacy exact receipt replays remain no-ops;
-- ambiguous/unbound new orders remain retryable, never a new entitlement.
CREATE FUNCTION public.apply_polar_committed_first_order(
  p_event_id text,p_order_id text,p_event_kind text,p_reason text,p_occurred_at timestamptz,
  p_user_id uuid,p_subscription_id text,p_customer_id text,p_product_id text,
  p_period_start timestamptz,p_period_end timestamptz,p_amount_minor integer,p_currency text,p_founding boolean,
  p_mode text,p_checkout_id text,p_quote_verified boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE c public.polar_checkout_commitments%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_event_kind IS DISTINCT FROM 'order.paid'
    OR p_reason IS DISTINCT FROM 'subscription_create'
    OR p_mode IS NULL OR p_mode NOT IN ('live','test')
  THEN RETURN 'invalid'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||p_user_id::text,0));
  -- Original provider receipt is authoritative for already-applied historical
  -- orders. This does not manufacture a commitment or regrant access.
  IF EXISTS (SELECT 1 FROM public.polar_entitlement_receipts r
      WHERE r.order_id=p_order_id AND r.event_kind='order.paid'
        AND r.user_id=p_user_id AND r.subscription_id=p_subscription_id
        AND r.customer_id=p_customer_id AND r.product_id=p_product_id)
  THEN RETURN 'duplicate'; END IF;
  SELECT * INTO c FROM public.polar_checkout_commitments
    WHERE user_id=p_user_id AND mode=p_mode FOR UPDATE;
  IF c.attempt_id IS NULL OR c.checkout_id IS NULL
     OR c.checkout_id::text IS DISTINCT FROM p_checkout_id
     OR c.product_id::text IS DISTINCT FROM p_product_id
     OR p_quote_verified IS DISTINCT FROM true OR p_currency IS DISTINCT FROM c.currency
     OR p_amount_minor IS NULL OR p_amount_minor<c.amount_minor
  THEN RETURN 'awaiting_checkout_commitment'; END IF;
  RETURN public.apply_polar_entitlement(p_event_id,p_order_id,p_event_kind,p_reason,p_occurred_at,
    p_user_id,p_subscription_id,p_customer_id,p_product_id,p_period_start,p_period_end,p_amount_minor,p_currency,false);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.apply_polar_committed_first_order(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean,text,text,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_polar_committed_first_order(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean,text,text,boolean)
  TO service_role;
COMMIT;
