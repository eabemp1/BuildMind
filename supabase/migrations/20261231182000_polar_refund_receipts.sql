BEGIN;
-- Never treat a refund as a new paid interval; record exact signed cumulative
-- adjustments, including a full refund delivered before its paid event.
CREATE TABLE public.polar_refund_receipts (
  mode text NOT NULL CHECK(mode IN ('live','test')),
  event_id text NOT NULL CHECK(length(event_id) BETWEEN 1 AND 200),
  order_id text NOT NULL CHECK(length(order_id) BETWEEN 1 AND 200),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subscription_id text NOT NULL,customer_id text NOT NULL,product_id text NOT NULL,
  refunded_minor integer NOT NULL CHECK(refunded_minor>=0),
  refunded_tax_minor integer NOT NULL CHECK(refunded_tax_minor>=0),
  original_total_minor integer NOT NULL CHECK(original_total_minor>0),
  full_refund boolean NOT NULL,occurred_at timestamptz NOT NULL,
  PRIMARY KEY(mode,event_id),
  CHECK(refunded_minor::bigint+refunded_tax_minor>0),
  CHECK(refunded_minor::bigint+refunded_tax_minor<=original_total_minor),
  CHECK(NOT full_refund OR refunded_minor::bigint+refunded_tax_minor=original_total_minor)
);
CREATE INDEX polar_full_refund_order ON public.polar_refund_receipts(mode,order_id) WHERE full_refund;
CREATE INDEX polar_refund_owner ON public.polar_refund_receipts(user_id);
ALTER TABLE public.polar_refund_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.polar_refund_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.apply_polar_order_refund(
 p_mode text,p_event_id text,p_order_id text,p_user_id uuid,p_subscription_id text,p_customer_id text,p_product_id text,
 p_refunded_minor integer,p_refunded_tax_minor integer,p_original_total_minor integer,p_full_refund boolean,p_occurred_at timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE r public.polar_entitlement_receipts%ROWTYPE; old public.polar_refund_receipts%ROWTYPE;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('live','test') OR p_event_id IS NULL OR length(p_event_id) NOT BETWEEN 1 AND 200
    OR p_order_id IS NULL OR length(p_order_id) NOT BETWEEN 1 AND 200 OR p_user_id IS NULL
    OR p_subscription_id IS NULL OR length(p_subscription_id) NOT BETWEEN 1 AND 200
    OR p_customer_id IS NULL OR length(p_customer_id) NOT BETWEEN 1 AND 200
    OR p_product_id IS NULL OR length(p_product_id) NOT BETWEEN 1 AND 200
    OR p_refunded_minor IS NULL OR p_refunded_minor<0 OR p_refunded_tax_minor IS NULL OR p_refunded_tax_minor<0
    OR p_original_total_minor IS NULL OR p_original_total_minor<=0 OR p_full_refund IS NULL OR p_occurred_at IS NULL
    OR p_refunded_minor::bigint+p_refunded_tax_minor NOT BETWEEN 1 AND p_original_total_minor
    OR (p_full_refund AND p_refunded_minor::bigint+p_refunded_tax_minor<>p_original_total_minor)
 THEN RETURN 'invalid'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-sub:'||p_subscription_id,0));
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-user:'||p_user_id::text,0));
 SELECT * INTO old FROM public.polar_refund_receipts WHERE mode=p_mode AND event_id=p_event_id;
 IF old.event_id IS NOT NULL THEN
   IF old.order_id=p_order_id AND old.user_id=p_user_id AND old.subscription_id=p_subscription_id AND old.customer_id=p_customer_id AND old.product_id=p_product_id AND old.refunded_minor=p_refunded_minor AND old.refunded_tax_minor=p_refunded_tax_minor AND old.original_total_minor=p_original_total_minor AND old.full_refund=p_full_refund THEN RETURN 'duplicate'; END IF;
   RETURN 'ownership_mismatch';
 END IF;
 SELECT * INTO r FROM public.polar_entitlement_receipts WHERE order_id=p_order_id;
 IF r.event_id IS NOT NULL AND (r.user_id<>p_user_id OR r.subscription_id<>p_subscription_id OR r.customer_id<>p_customer_id OR r.product_id<>p_product_id) THEN RETURN 'ownership_mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM public.subscriptions WHERE provider='polar' AND provider_subscription_id=p_subscription_id AND user_id<>p_user_id)
 THEN RETURN 'ownership_mismatch'; END IF;
 IF p_full_refund AND EXISTS(SELECT 1 FROM public.subscriptions WHERE user_id=p_user_id AND provider='polar' AND provider_subscription_id=p_subscription_id AND provider_customer_id=p_customer_id AND polar_product_id=p_product_id AND provider_reference=p_order_id AND amount_minor IS DISTINCT FROM p_original_total_minor)
 THEN RETURN 'awaiting_checkout_commitment'; END IF;
 INSERT INTO public.polar_refund_receipts(mode,event_id,order_id,user_id,subscription_id,customer_id,product_id,refunded_minor,refunded_tax_minor,original_total_minor,full_refund,occurred_at)
 VALUES(p_mode,p_event_id,p_order_id,p_user_id,p_subscription_id,p_customer_id,p_product_id,p_refunded_minor,p_refunded_tax_minor,p_original_total_minor,p_full_refund,p_occurred_at);
 IF p_full_refund THEN
   -- Only this exact current receipt can remove access. Preserve provider
   -- lifecycle, paid bounds, other cycles and future independently paid orders.
   UPDATE public.subscriptions SET plan='free',grace_period_ends_at=NULL
    WHERE user_id=p_user_id AND provider='polar' AND provider_subscription_id=p_subscription_id AND provider_customer_id=p_customer_id
      AND polar_product_id=p_product_id AND provider_reference=p_order_id AND amount_minor=p_original_total_minor;
   RETURN 'refunded';
 END IF;
 RETURN 'partial';
END $fn$;
CREATE FUNCTION public.apply_polar_paid_after_refund_guard(
 p_event_id text,p_order_id text,p_event_kind text,p_reason text,p_occurred_at timestamptz,
 p_user_id uuid,p_subscription_id text,p_customer_id text,p_product_id text,p_period_start timestamptz,p_period_end timestamptz,
 p_amount_minor integer,p_currency text,p_founding boolean,p_mode text,p_checkout_id text,p_quote_verified boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF p_user_id IS NULL OR p_subscription_id IS NULL OR p_mode IS NULL OR p_mode NOT IN ('live','test') OR p_event_kind IS DISTINCT FROM 'order.paid'
    OR p_reason IS NULL OR p_reason NOT IN ('subscription_create','subscription_cycle') THEN RETURN 'invalid'; END IF;
 -- Exact ordering matches admission + existing projector. No network in locks.
 IF p_reason='subscription_create' THEN PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('paystack-user:'||p_user_id::text,0)); END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-sub:'||p_subscription_id,0));
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-user:'||p_user_id::text,0));
 IF EXISTS(SELECT 1 FROM public.polar_refund_receipts WHERE mode=p_mode AND order_id=p_order_id AND full_refund
       AND user_id=p_user_id AND subscription_id=p_subscription_id AND customer_id=p_customer_id AND product_id=p_product_id)
 THEN RETURN 'refunded'; END IF;
 IF p_reason='subscription_create' THEN
   RETURN public.apply_polar_committed_first_order(p_event_id,p_order_id,p_event_kind,p_reason,p_occurred_at,p_user_id,p_subscription_id,p_customer_id,p_product_id,p_period_start,p_period_end,p_amount_minor,p_currency,false,p_mode,p_checkout_id,p_quote_verified);
 END IF;
 IF p_quote_verified IS DISTINCT FROM true THEN RETURN 'awaiting_checkout_commitment'; END IF;
 RETURN public.apply_polar_entitlement(p_event_id,p_order_id,p_event_kind,p_reason,p_occurred_at,p_user_id,p_subscription_id,p_customer_id,p_product_id,p_period_start,p_period_end,p_amount_minor,p_currency,false);
END $fn$;
REVOKE EXECUTE ON FUNCTION public.apply_polar_order_refund(text,text,text,uuid,text,text,text,integer,integer,integer,boolean,timestamptz),
 public.apply_polar_paid_after_refund_guard(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_polar_order_refund(text,text,text,uuid,text,text,text,integer,integer,integer,boolean,timestamptz),
 public.apply_polar_paid_after_refund_guard(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean,text,text,boolean) TO service_role;
COMMIT;
