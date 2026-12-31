-- Synthetic fixture. No credentials, provider calls or hosted database.
CREATE FUNCTION public.scratch_assert(p_ok boolean, p_name text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',p_name; END IF; RAISE NOTICE 'PASS: %',p_name; END $$;
INSERT INTO auth.users(id) VALUES
 ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002'),('00000000-0000-4000-8000-000000000003');
SET ROLE service_role;
SELECT public.scratch_assert(public.apply_polar_entitlement('event-create','order-create','order.paid','subscription_create','2030-01-31T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false)='applied','first paid uses exact bounds');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-create','order-create','order.paid','subscription_create','2030-01-31T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false)='duplicate','same delivery id');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-repeat','order-create','order.paid','subscription_create','2030-02-15T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false)='duplicate','same paid order under a new delivery id');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-cycle','order-cycle','order.paid','subscription_cycle','2030-02-28T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-02-28T00:00:00Z','2030-03-31T00:00:00Z',100,'USD',false)='applied','distinct paid renewal advances exact period');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-stale','order-stale','order.paid','subscription_cycle','2030-02-15T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false)='stale','older event does not shorten or regrant');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-short','order-short','order.paid','subscription_cycle','2030-03-02T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-03-01T00:00:00Z','2030-03-30T00:00:00Z',100,'USD',false)='stale','later event with older period does not shorten');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-owned','order-owned','order.paid','subscription_create','2030-02-28T00:00:00Z','00000000-0000-4000-8000-000000000002','sub-1','cust-1','sku-builder','2030-02-28T00:00:00Z','2030-03-31T00:00:00Z',100,'USD',false)='ownership_mismatch','a used subscription cannot create another user entitlement');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-bad','order-bad','order.paid','subscription_cycle','2030-03-31T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-03-31T00:00:00Z',NULL,100,'USD',false)='invalid','missing verified period cannot use synthetic 30 days');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-unknown','order-unknown','order.paid','subscription_cycle','2030-03-31T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-unknown','cust-1','sku-builder','2030-03-31T00:00:00Z','2030-04-30T00:00:00Z',100,'USD',false)='ownership_mismatch','mismatched subscription cannot mutate current entitlement');
SELECT public.scratch_assert(public.apply_polar_entitlement('cancel-1',NULL,'subscription.canceled',NULL,'2030-03-10','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder',NULL,NULL,NULL,NULL,false)='applied','schedule cancellation');
SELECT public.scratch_assert(public.apply_polar_entitlement('cancel-old',NULL,'subscription.uncanceled',NULL,'2030-03-09','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder',NULL,NULL,NULL,NULL,false)='stale','old resume ignored');
SELECT public.scratch_assert(public.apply_polar_entitlement('cancel-resume',NULL,'subscription.uncanceled',NULL,'2030-03-12','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder',NULL,NULL,NULL,NULL,false)='applied','new resume applied');
SELECT public.scratch_assert(public.apply_polar_entitlement('cancel-2',NULL,'subscription.canceled',NULL,'2030-03-13','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder',NULL,NULL,NULL,NULL,false)='applied','new cancellation scheduled');
SELECT public.scratch_assert(public.apply_polar_entitlement('old-sku','old-sku','order.paid','subscription_cycle','2030-03-31','00000000-0000-4000-8000-000000000001','sub-1','cust-1','wrong-sku','2030-03-31','2030-04-30',100,'USD',false)='ownership_mismatch','wrong product ignored');
SELECT public.scratch_assert(public.apply_polar_entitlement('lap','lap','order.paid','subscription_cycle','2030-03-30','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-03-30','2030-04-30',100,'USD',false)='stale','overlapping period rejected');
RESET ROLE;
SELECT public.scratch_assert((SELECT canceled_at='2030-03-13Z'::timestamptz AND plan='builder' AND current_period_end='2030-03-31Z'::timestamptz FROM public.subscriptions WHERE provider_subscription_id='sub-1'),'cancellation retains exact paid-through');
SET ROLE service_role;
SELECT public.scratch_assert(public.apply_polar_entitlement('event-revoke',NULL,'subscription.revoked',NULL,'2030-04-01T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder',NULL,NULL,NULL,NULL,false)='applied','provider revocation closes that same entitlement');
SELECT public.scratch_assert(public.apply_polar_entitlement('event-late','order-late','order.paid','subscription_cycle','2030-04-02T00:00:00Z','00000000-0000-4000-8000-000000000001','sub-1','cust-1','sku-builder','2030-03-31T00:00:00Z','2030-04-30T00:00:00Z',100,'USD',false)='ownership_mismatch','terminal revocation cannot be reactivated by later paid delivery');
RESET ROLE;
SELECT public.scratch_assert((SELECT current_period_start='2030-02-28T00:00:00Z' AND current_period_end='2030-03-31T00:00:00Z' AND status='canceled' AND plan='free' FROM public.subscriptions WHERE user_id='00000000-0000-4000-8000-000000000001'),'provider bounds survive replay and revocation');
SELECT public.scratch_assert((SELECT count(*) FROM public.polar_entitlement_receipts)=6,'only six applied receipts');
SELECT public.scratch_assert(NOT has_function_privilege('anon','public.apply_polar_entitlement(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean)','EXECUTE') AND NOT has_function_privilege('authenticated','public.apply_polar_entitlement(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean)','EXECUTE') AND has_function_privilege('service_role','public.apply_polar_entitlement(text,text,text,text,timestamptz,uuid,text,text,text,timestamptz,timestamptz,integer,text,boolean)','EXECUTE'),'only backend role has RPC grant');
SELECT public.scratch_assert(NOT has_table_privilege('authenticated','public.polar_entitlement_receipts','SELECT') AND NOT has_table_privilege('anon','public.polar_entitlement_receipts','INSERT'),'ledger is not client-readable or writeable');
CREATE FUNCTION public.scratch_injected_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.provider_reference='order-rollback' THEN RAISE EXCEPTION 'scratch forced write error'; END IF; RETURN NEW; END $$;
CREATE TRIGGER scratch_injected_failure BEFORE INSERT OR UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.scratch_injected_failure();
SET ROLE service_role;
DO $scratch$
BEGIN
  BEGIN
    PERFORM public.apply_polar_entitlement('event-rollback','order-rollback','order.paid','subscription_create','2030-01-31T00:00:00Z','00000000-0000-4000-8000-000000000002','sub-2','cust-2','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false);
    RAISE EXCEPTION 'FAIL: expected write error did not propagate';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scratch forced write error' THEN RAISE; END IF;
  END;
END $scratch$;
RESET ROLE;
SELECT public.scratch_assert(NOT EXISTS(SELECT FROM public.polar_entitlement_receipts WHERE event_id='event-rollback') AND NOT EXISTS(SELECT FROM public.subscriptions WHERE user_id='00000000-0000-4000-8000-000000000002'),'failure before canonical write rolls back receipt');
DROP TRIGGER scratch_injected_failure ON public.subscriptions;
SET ROLE service_role;
SELECT public.scratch_assert(public.apply_polar_entitlement('event-rollback','order-rollback','order.paid','subscription_create','2030-01-31T00:00:00Z','00000000-0000-4000-8000-000000000002','sub-2','cust-2','sku-builder','2030-01-31T00:00:00Z','2030-02-28T00:00:00Z',100,'USD',false)='applied','same delivery retries after rollback');
RESET ROLE;
INSERT INTO auth.users(id) VALUES
 ('00000000-0000-4000-8000-000000000004'),('00000000-0000-4000-8000-000000000005'),('00000000-0000-4000-8000-000000000006');
INSERT INTO public.subscriptions(user_id,plan,status,provider,provider_subscription_id,provider_customer_id,provider_reference)
VALUES ('00000000-0000-4000-8000-000000000005','builder','active','paystack','paystack-5',NULL,'paystack-ref'),
       ('00000000-0000-4000-8000-000000000006','builder','active','polar','sub-6','cust-6','legacy-ref');
SET ROLE service_role;
SELECT public.scratch_assert(public.apply_polar_entitlement('premature-revoke',NULL,'subscription.revoked',NULL,'2030-02-15','00000000-0000-4000-8000-000000000004','sub-4','cust-4','sku-builder',NULL,NULL,NULL,NULL,false)='applied','revocation is retained before any first-paid delivery');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-initial','late-initial-order','order.paid','subscription_create','2030-02-01','00000000-0000-4000-8000-000000000004','sub-4','cust-4','sku-builder','2030-02-01','2030-03-01',100,'USD',false)='ownership_mismatch','delayed first payment cannot revive a known revoked subscription');
SELECT public.scratch_assert(public.apply_polar_entitlement('blocked-paystack','blocked-paystack-order','order.paid','subscription_create','2030-02-01','00000000-0000-4000-8000-000000000005','sub-5','cust-5','sku-builder','2030-02-01','2030-03-01',100,'USD',false)='ownership_mismatch','Polar does not take over a Paystack subscription');
SELECT public.scratch_assert(public.apply_polar_entitlement('legacy-polar','legacy-polar-order','order.paid','subscription_cycle','2030-02-01','00000000-0000-4000-8000-000000000006','sub-6','cust-6','sku-builder','2030-02-01','2030-03-01',100,'USD',false)='legacy_unverified','legacy entitlement must be reconciled before any change');
RESET ROLE;
SELECT public.scratch_assert(NOT EXISTS(SELECT 1 FROM public.subscriptions WHERE user_id='00000000-0000-4000-8000-000000000004')
  AND (SELECT provider_reference='paystack-ref' FROM public.subscriptions WHERE user_id='00000000-0000-4000-8000-000000000005')
  AND (SELECT provider_reference='legacy-ref' FROM public.subscriptions WHERE user_id='00000000-0000-4000-8000-000000000006'),
  'unadmitted events did not change the canonical rows');
-- Emulate the hosted server role's table access, not direct client access.
ALTER ROLE service_role BYPASSRLS;
GRANT SELECT, UPDATE ON public.subscriptions TO service_role;
SET ROLE service_role;
DO $$
BEGIN
  BEGIN
    UPDATE public.subscriptions SET provider='paystack',provider_reference='unrelated-paystack'
      WHERE user_id='00000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL: unrelated billing writer replaced a canonical Polar row';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: unrelated billing writer cannot replace Polar entitlement';
  END;
END $$;
WITH updated AS (
  UPDATE public.subscriptions SET provider_reference='new-paystack-ref'
    WHERE user_id='00000000-0000-4000-8000-000000000005' RETURNING 1
) SELECT public.scratch_assert((SELECT count(*)=1 FROM updated),'existing Paystack writer is unchanged');
RESET ROLE;

-- A revocation is terminal for the exact Polar subscription, not an ordinary
-- cancellation/resume watermark. A delayed terminal event can arrive after a
-- contradictory later paid-period delivery and must still revoke that same ID.
INSERT INTO auth.users(id) VALUES
 ('00000000-0000-4000-8000-000000000007'),
 ('00000000-0000-4000-8000-000000000008');
SET ROLE service_role;
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-create','late-revoke-order-1','order.paid','subscription_create','2030-01-01','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder','2030-01-01','2030-02-01',100,'USD',false)='applied','late-revocation fixture first paid');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-cycle','late-revoke-order-2','order.paid','subscription_cycle','2030-02-01','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder','2030-02-01','2030-03-01',100,'USD',false)='applied','later paid period delivered first');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-ordinary-cancel',NULL,'subscription.canceled',NULL,'2030-01-20','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder',NULL,NULL,NULL,NULL,false)='stale','ordinary stale cancellation remains rejected');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-wrong-owner',NULL,'subscription.revoked',NULL,'2030-01-20','00000000-0000-4000-8000-000000000008','sub-7','cust-7','sku-builder',NULL,NULL,NULL,NULL,false)='ownership_mismatch','terminal revocation cannot target another owner');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-wrong-product',NULL,'subscription.revoked',NULL,'2030-01-20','00000000-0000-4000-8000-000000000007','sub-7','cust-7','other-sku',NULL,NULL,NULL,NULL,false)='ownership_mismatch','terminal revocation requires matching product');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-newer-resume',NULL,'subscription.uncanceled',NULL,'2030-02-10','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder',NULL,NULL,NULL,NULL,false)='applied','newer ordinary lifecycle watermark');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-terminal',NULL,'subscription.revoked',NULL,'2030-01-25','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder',NULL,NULL,NULL,NULL,false)='applied','delayed exact terminal revocation defeats later paid period and lifecycle watermark');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-terminal',NULL,'subscription.revoked',NULL,'2030-01-25','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder',NULL,NULL,NULL,NULL,false)='duplicate','terminal delivery replay idempotent');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-post-pay','late-revoke-order-3','order.paid','subscription_cycle','2030-03-01','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder','2030-03-01','2030-04-01',100,'USD',false)='ownership_mismatch','later paid order cannot resurrect terminal entitlement');
SELECT public.scratch_assert(public.apply_polar_entitlement('late-revoke-post-resume',NULL,'subscription.uncanceled',NULL,'2030-02-20','00000000-0000-4000-8000-000000000007','sub-7','cust-7','sku-builder',NULL,NULL,NULL,NULL,false)='ownership_mismatch','later resume cannot resurrect terminal entitlement');
RESET ROLE;
SELECT public.scratch_assert((SELECT plan='free' AND status='canceled' AND canceled_at='2030-01-25'::timestamptz AND polar_lifecycle_at='2030-02-10'::timestamptz AND current_period_end='2030-03-01'::timestamptz FROM public.subscriptions WHERE provider_subscription_id='sub-7'),'terminal removal preserves paid bounds and monotonic lifecycle watermark');
SELECT public.scratch_assert((SELECT count(*)=1 FROM public.polar_entitlement_receipts WHERE event_id='late-revoke-terminal' AND event_kind='subscription.revoked'),'one durable terminal receipt');
SELECT public.scratch_assert(NOT EXISTS (SELECT FROM public.subscriptions WHERE user_id='00000000-0000-4000-8000-000000000008'),'wrong-owner terminal event created no entitlement');
