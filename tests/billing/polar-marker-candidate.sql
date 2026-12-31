-- Candidate only: exact verified Polar renewal scheduling marker, no entitlement projection.
-- Caller must independently authenticate upstream owner and scheduling readback, and
-- supply authoritative provider modification time (never local time or client text).
BEGIN;
CREATE FUNCTION public.apply_polar_verified_schedule_marker(
  p_user_id uuid, p_subscription_id text, p_customer_id text, p_product_id text,
  p_expected_updated_at timestamptz, p_expected_period_end timestamptz,
  p_provider_modified_at timestamptz, p_cancel boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE s public.subscriptions%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR coalesce(length(p_subscription_id),0) NOT BETWEEN 1 AND 200
    OR coalesce(length(p_customer_id),0) NOT BETWEEN 1 AND 200
    OR coalesce(length(p_product_id),0) NOT BETWEEN 1 AND 200
    OR p_expected_updated_at IS NULL OR NOT pg_catalog.isfinite(p_expected_updated_at)
    OR p_expected_period_end IS NULL OR NOT pg_catalog.isfinite(p_expected_period_end)
    OR p_provider_modified_at IS NULL OR NOT pg_catalog.isfinite(p_provider_modified_at)
    OR p_provider_modified_at > pg_catalog.now() + interval '5 minutes'
    OR p_cancel IS NULL THEN RETURN 'invalid'; END IF;
  -- Same lock order as signed Polar projector. No competing receipt or stale marker overwrite.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-sub:'||p_subscription_id,0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('polar-user:'||p_user_id::text,0));
  SELECT * INTO s FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
  IF s.user_id IS NULL OR s.provider IS DISTINCT FROM 'polar'
    OR s.provider_subscription_id IS DISTINCT FROM p_subscription_id
    OR s.provider_customer_id IS DISTINCT FROM p_customer_id
    OR s.polar_product_id IS DISTINCT FROM p_product_id
    OR s.polar_paid_at IS NULL
    OR s.plan IS DISTINCT FROM 'builder' OR s.status IS DISTINCT FROM 'active'
    OR s.current_period_start IS NULL OR s.current_period_end IS NULL
    OR NOT pg_catalog.isfinite(s.current_period_start) OR NOT pg_catalog.isfinite(s.current_period_end)
    OR s.current_period_start > pg_catalog.now() OR s.current_period_end <= pg_catalog.now()
    OR s.current_period_end <= s.current_period_start
    OR s.current_period_end IS DISTINCT FROM p_expected_period_end
    OR EXISTS(SELECT 1 FROM public.polar_entitlement_receipts
      WHERE subscription_id=p_subscription_id AND customer_id=p_customer_id
        AND product_id=p_product_id AND event_kind='subscription.revoked')
  THEN RETURN 'ownership_or_lifecycle_mismatch'; END IF;
  IF s.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN 'stale'; END IF;
  IF p_provider_modified_at < s.current_period_start
    OR (s.polar_lifecycle_at IS NOT NULL AND p_provider_modified_at <= s.polar_lifecycle_at)
    OR p_provider_modified_at >= s.current_period_end THEN RETURN 'stale'; END IF;
  IF NOT p_cancel AND s.canceled_at IS NULL THEN RETURN 'stale'; END IF;
  UPDATE public.subscriptions SET canceled_at=CASE WHEN p_cancel THEN coalesce(s.canceled_at,p_provider_modified_at) ELSE NULL END,
    polar_lifecycle_at=p_provider_modified_at
  WHERE user_id=p_user_id AND provider='polar' AND provider_subscription_id=p_subscription_id
    AND provider_customer_id=p_customer_id AND polar_product_id=p_product_id AND updated_at=p_expected_updated_at;
  IF NOT FOUND THEN RETURN 'stale'; END IF;
  RETURN 'applied';
END
$fn$;
REVOKE ALL ON FUNCTION public.apply_polar_verified_schedule_marker(uuid,text,text,text,timestamptz,timestamptz,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_polar_verified_schedule_marker(uuid,text,text,text,timestamptz,timestamptz,timestamptz,boolean) TO service_role;
COMMIT;
