\set ON_ERROR_STOP on
-- Verify on disposable native PostgreSQL. IDs and references are fictional.
CREATE FUNCTION pg_temp.check_value(label text, actual text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION '% expected %, got %',label,expected,actual; END IF;
RAISE NOTICE 'PASS %',label; END $$;
INSERT INTO auth.users(id,email) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'u'||n||'@example.invalid' FROM generate_series(1,20) n;
-- The real Polar migration adds this existing constraint value separately.
ALTER TABLE public.subscriptions DROP CONSTRAINT subscriptions_provider_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK(provider IN ('paystack','stripe','polar'));
CREATE FUNCTION pg_temp.uid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION pg_temp.ref(n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT 'bm-00000000-0000-4000-8000-'||lpad(n::text,12,'0') $$;
CREATE FUNCTION pg_temp.reserve(n int, mode text DEFAULT 'live', refn int DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
 SELECT public.reserve_paystack_checkout(pg_temp.uid(n),pg_temp.ref(coalesce(refn,n)),'u'||n||'@example.invalid',mode,'PLN_fixture',44500,'GHS') $$;
CREATE FUNCTION pg_temp.pay(n int, refn int DEFAULT NULL, tx text DEFAULT NULL, mode text DEFAULT 'live',
  amount int DEFAULT 44500, meta uuid DEFAULT NULL, expected uuid DEFAULT NULL, start_at timestamptz DEFAULT now(),
  paid timestamptz DEFAULT now(), end_at timestamptz DEFAULT now()+interval '30 days', sub text DEFAULT NULL, customer text DEFAULT NULL
) RETURNS text LANGUAGE sql AS $$
 SELECT public.apply_paystack_paid(mode,pg_temp.ref(coalesce(refn,n)),coalesce(tx,n::text),coalesce(customer,'CUS_'||n),'u'||n||'@example.invalid',
   coalesce(sub,'SUB_'||n),'PLN_fixture',amount,'GHS',paid,start_at,end_at,coalesce(meta,pg_temp.uid(n)),expected) $$;

SELECT pg_temp.check_value('authenticated cannot execute reserve',has_function_privilege('authenticated','public.reserve_paystack_checkout(uuid,text,text,text,text,integer,text)','EXECUTE')::text,'false');
SELECT pg_temp.check_value('anonymous cannot read paid receipts',has_table_privilege('anon','public.paystack_paid_receipts','SELECT')::text,'false');
SELECT pg_temp.check_value('service role cannot bypass receipt function',has_table_privilege('service_role','public.paystack_paid_receipts','INSERT')::text,'false');
SELECT pg_temp.check_value('initial failure no grace',public.apply_paystack_lifecycle('live','SUB_1','CUS_1','PLN_fixture','failure','first',now(),now()),'unverified');
SELECT pg_temp.check_value('unreserved payment denied',pg_temp.pay(1),'unverified');
SELECT pg_temp.check_value('first attempt reserved',pg_temp.reserve(1),'reserved');
SELECT pg_temp.check_value('second attempt held',pg_temp.reserve(1,'live',101),'existing_attempt');
SELECT pg_temp.check_value('underprice denied',pg_temp.pay(1,amount=>15000),'ownership_mismatch');
SELECT pg_temp.check_value('foreign callback denied',pg_temp.pay(1,expected=>pg_temp.uid(2)),'ownership_mismatch');
SELECT pg_temp.check_value('provider metadata owner mismatch',pg_temp.pay(1,meta=>pg_temp.uid(2)),'ownership_mismatch');
SELECT pg_temp.check_value('wrong provider plan denied',public.apply_paystack_paid('live',pg_temp.ref(1),'1','CUS_1','u1@example.invalid','SUB_1','PLN_other',44500,'GHS',now(),now(),now()+interval '30 days',pg_temp.uid(1),NULL),'ownership_mismatch');
BEGIN;
SELECT pg_temp.check_value('successful exact payment',pg_temp.pay(1),'applied');
SELECT pg_temp.check_value('exact duplicate idempotent',pg_temp.pay(1),'duplicate_active');
SELECT pg_temp.check_value('mismatching transaction on same reference denied',pg_temp.pay(1,tx=>'991'),'ownership_mismatch');
COMMIT;
SELECT pg_temp.check_value('amount persisted',(SELECT amount_minor::text FROM public.subscriptions WHERE user_id=pg_temp.uid(1)),'44500');
SELECT pg_temp.check_value('receipt unique',(SELECT count(*)::text FROM public.paystack_paid_receipts WHERE user_id=pg_temp.uid(1)),'1');
SELECT pg_temp.check_value('one customer and one first-paid owner notice after committed receipt',(SELECT count(*)::text FROM public.paystack_payment_notice_outbox WHERE user_id=pg_temp.uid(1)),'2');
SELECT pg_temp.check_value('wrong lifecycle customer denied',public.apply_paystack_lifecycle('live','SUB_1','CUS_other','PLN_fixture','nonrenew','wrong',now(),NULL),'ownership_mismatch');
SELECT pg_temp.check_value('wrong lifecycle subscription denied',public.apply_paystack_lifecycle('live','SUB_other','CUS_1','PLN_fixture','nonrenew','wrong2',now(),NULL),'unverified');
SELECT pg_temp.check_value('no premature grace',public.apply_paystack_lifecycle('live','SUB_1','CUS_1','PLN_fixture','failure','early',now(),now()),'stale');
SELECT pg_temp.check_value('account cancellation canonical CAS rejects changed snapshot',public.apply_paystack_lifecycle('live','SUB_1','CUS_1','PLN_fixture','nonrenew','stale-account',now(),NULL,'2000-01-01'::timestamptz),'canonical_changed');
SELECT pg_temp.check_value('account cancellation CAS failure leaves marker unchanged',(SELECT (canceled_at IS NULL)::text FROM public.subscriptions WHERE user_id=pg_temp.uid(1)),'true');
SELECT pg_temp.check_value('nonrenew keeps paid period',public.apply_paystack_lifecycle('live','SUB_1','CUS_1','PLN_fixture','nonrenew','cancel',now(),NULL,(SELECT updated_at FROM public.subscriptions WHERE user_id=pg_temp.uid(1))),'applied');
SELECT pg_temp.check_value('nonrenew does not downgrade',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(1)),'builder');
SELECT pg_temp.check_value('nonrenew keeps end',(SELECT (s.current_period_end=b.period_end)::text FROM public.subscriptions s JOIN public.paystack_entitlement_bindings b USING(user_id) WHERE s.user_id=pg_temp.uid(1)),'true');
SELECT pg_temp.check_value('partial refund stored',public.apply_paystack_adjustment('live','refund','R1',pg_temp.ref(1),'1','GHS',15000,44500,now()),'partial');
SELECT pg_temp.check_value('partial refund replay idempotent',public.apply_paystack_adjustment('live','refund','R1',pg_temp.ref(1),'1','GHS',15000,44500,now()),'duplicate');
SELECT pg_temp.check_value('partial does not evict',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(1)),'builder');
SELECT pg_temp.check_value('cumulative full processed refund terminal',public.apply_paystack_adjustment('live','refund','R2',pg_temp.ref(1),'1','GHS',29500,44500,now()),'terminal');
SELECT pg_temp.check_value('full refund revokes exact period',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(1)),'free');
SELECT pg_temp.check_value('terminal refund suppresses undelivered notices',(SELECT count(*)::text FROM public.paystack_payment_notice_outbox WHERE user_id=pg_temp.uid(1) AND suppressed_at IS NOT NULL),'2');
SELECT pg_temp.check_value('receipt replay cannot resurrect',pg_temp.pay(1,start_at=>(SELECT period_start FROM public.paystack_paid_receipts WHERE mode='live' AND reference=pg_temp.ref(1)), paid=>(SELECT paid_at FROM public.paystack_paid_receipts WHERE mode='live' AND reference=pg_temp.ref(1)),end_at=>(SELECT period_end FROM public.paystack_paid_receipts WHERE mode='live' AND reference=pg_temp.ref(1))),'duplicate');
SELECT pg_temp.check_value('test reservation allowed separately',pg_temp.reserve(2,'test'),'reserved');
SELECT pg_temp.check_value('test receipt stored only',pg_temp.pay(2,mode=>'test'),'test_recorded');
SELECT pg_temp.check_value('test receipt never projects Builder',(SELECT count(*)::text FROM public.subscriptions WHERE user_id=pg_temp.uid(2)),'0');
SELECT pg_temp.check_value('test receipt has no paid notice',(SELECT count(*)::text FROM public.paystack_payment_notice_outbox WHERE user_id=pg_temp.uid(2)),'0');
INSERT INTO public.subscriptions(user_id,plan,status,provider,current_period_end) VALUES(pg_temp.uid(3),'builder','active','polar',now()+interval '30 days'),(pg_temp.uid(4),'builder','active','paystack',NULL);
SELECT pg_temp.check_value('foreign provider existing access held',pg_temp.reserve(3),'legacy_or_other_provider');
SELECT pg_temp.check_value('legacy paid access preserved',pg_temp.reserve(4),'legacy_or_other_provider');
SELECT pg_temp.check_value('legacy remains active',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(4)),'builder');
SELECT pg_temp.check_value('refund-before-payment reservation',pg_temp.reserve(5),'reserved');
SELECT pg_temp.check_value('prepayment terminal tombstone',public.apply_paystack_adjustment('live','refund','R5',pg_temp.ref(5),'5','GHS',44500,44500,now()+interval '1 second','SUB_5','CUS_5','PLN_fixture','u5@example.invalid',pg_temp.uid(5)),'terminal');
SELECT pg_temp.check_value('late success cannot grant after reverse',pg_temp.pay(5),'revoked');
SELECT pg_temp.check_value('pre-refund remains free',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(5)),'free');
SELECT pg_temp.check_value('pre-refunded receipt has no notice',(SELECT count(*)::text FROM public.paystack_payment_notice_outbox WHERE user_id=pg_temp.uid(5)),'0');
SELECT pg_temp.check_value('historical reservation',pg_temp.reserve(6),'reserved');
UPDATE public.paystack_checkout_commitments SET reserved_at=now()-interval '32 days' WHERE reference=pg_temp.ref(6);
SELECT pg_temp.check_value('old paid receipt stored without current access',pg_temp.pay(6,start_at=>now()-interval '32 days',paid=>now()-interval '32 days',end_at=>now()-interval '2 days'),'historical');
SELECT pg_temp.check_value('no old date extension',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(6)),'free');
SELECT pg_temp.check_value('matched renewal advances exact window',pg_temp.pay(6,refn=>106,tx=>'106',start_at=>now()-interval '1 day',paid=>now()-interval '1 day',end_at=>now()+interval '29 days'),'applied');
SELECT pg_temp.check_value('late old refund does not revoke newer cycle',public.apply_paystack_adjustment('live','refund','R6',pg_temp.ref(6),'6','GHS',44500,44500,now()),'terminal');
SELECT pg_temp.check_value('later paid access remains',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(6)),'builder');
SELECT pg_temp.check_value('full merchant-accepted chargeback revokes current receipt',public.apply_paystack_adjustment('live','dispute','D6',pg_temp.ref(106),'106','GHS',44500,44500,now()),'terminal');
SELECT pg_temp.check_value('chargeback free',(SELECT plan FROM public.subscriptions WHERE user_id=pg_temp.uid(6)),'free');
SELECT pg_temp.check_value('new checkout stays held with bound identity',pg_temp.reserve(6,'live',206),'existing_subscription');
SELECT pg_temp.check_value('rollback attempt reservation',pg_temp.reserve(7),'reserved');
CREATE FUNCTION public.fixture_fail_projection() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN IF NEW.user_id='00000000-0000-4000-8000-000000000007' THEN RAISE EXCEPTION 'fixture projection failure'; END IF; RETURN NEW; END; $$;
CREATE TRIGGER fixture_fail_projection BEFORE INSERT OR UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.fixture_fail_projection();
DO $$ BEGIN
  BEGIN PERFORM pg_temp.pay(7); RAISE EXCEPTION 'projection did not fail'; EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'fixture projection failure' THEN RAISE; END IF; END;
END $$;
SELECT pg_temp.check_value('failed projection leaves no paid claim',(SELECT count(*)::text FROM public.paystack_paid_receipts WHERE user_id=pg_temp.uid(7)),'0');
SELECT pg_temp.check_value('failed projection leaves no binding',(SELECT count(*)::text FROM public.paystack_entitlement_bindings WHERE user_id=pg_temp.uid(7)),'0');
SELECT pg_temp.check_value('failed projection leaves no notice',(SELECT count(*)::text FROM public.paystack_payment_notice_outbox WHERE user_id=pg_temp.uid(7)),'0');
SELECT pg_temp.check_value('failed projection leaves reservation open',(SELECT (consumed_at IS NULL)::text FROM public.paystack_checkout_commitments WHERE user_id=pg_temp.uid(7)),'true');
DROP TRIGGER fixture_fail_projection ON public.subscriptions;
DROP FUNCTION public.fixture_fail_projection();
SELECT pg_temp.check_value('retry after rollback grants once',pg_temp.pay(7),'applied');
SELECT pg_temp.check_value('foreign provider race reservation',pg_temp.reserve(8),'reserved');
INSERT INTO public.subscriptions(user_id,plan,status,provider,current_period_end) VALUES(pg_temp.uid(8),'builder','active','polar',now()+interval '30 days');
SELECT pg_temp.check_value('late Paystack cannot overwrite Polar',pg_temp.pay(8),'legacy_or_other_provider');
SELECT pg_temp.check_value('Polar unchanged',(SELECT provider FROM public.subscriptions WHERE user_id=pg_temp.uid(8)),'polar');
SELECT pg_temp.check_value('foreign provider receipt not synthesized',(SELECT count(*)::text FROM public.paystack_paid_receipts WHERE user_id=pg_temp.uid(8)),'0');

-- A previously paid cycle naturally expires. In a fixture mark its previously
-- active projection so an exact failed renewal can receive bounded grace.
SELECT pg_temp.check_value('grace fixture commitment',pg_temp.reserve(12),'reserved');
UPDATE public.paystack_checkout_commitments SET reserved_at=now()-interval '31 days' WHERE reference=pg_temp.ref(12);
SELECT pg_temp.check_value('grace fixture historical paid cycle',pg_temp.pay(12,start_at=>now()-interval '31 days',paid=>now()-interval '31 days',end_at=>now()-interval '1 day'),'historical');
UPDATE public.subscriptions SET plan='builder',status='active' WHERE user_id=pg_temp.uid(12);
BEGIN;
SELECT pg_temp.check_value('failed renewal exact prior paid identity',public.apply_paystack_lifecycle('live','SUB_12','CUS_12','PLN_fixture','failure','INV_12',now(),(SELECT period_end FROM public.paystack_entitlement_bindings WHERE user_id=pg_temp.uid(12))),'applied');
SELECT pg_temp.check_value('failed renewal duplicate does not reextend grace',public.apply_paystack_lifecycle('live','SUB_12','CUS_12','PLN_fixture','failure','INV_12',now(),(SELECT period_end FROM public.paystack_entitlement_bindings WHERE user_id=pg_temp.uid(12))),'duplicate');
COMMIT;
SELECT pg_temp.check_value('grace fixed at previously paid end plus 3d',(SELECT (grace_period_ends_at=current_period_end+interval '3 days')::text FROM public.subscriptions WHERE user_id=pg_temp.uid(12)),'true');
-- Terminal event after another provider has acquired access must not evict it.
SELECT pg_temp.check_value('second provider fixture reservation',pg_temp.reserve(13),'reserved');
SELECT pg_temp.check_value('first provider paid exact',pg_temp.pay(13),'applied');
UPDATE public.subscriptions SET provider='polar',provider_subscription_id='polar_fixture',provider_customer_id='polar_customer',provider_reference='polar_order' WHERE user_id=pg_temp.uid(13);
SELECT pg_temp.check_value('late Paystack cancellation cannot touch newer provider',public.apply_paystack_lifecycle('live','SUB_13','CUS_13','PLN_fixture','disable','old-cancel',now(),NULL),'ownership_mismatch');
SELECT pg_temp.check_value('late Paystack terminal adjustment recorded for its receipt only',public.apply_paystack_adjustment('live','refund','R13',pg_temp.ref(13),'13','GHS',44500,44500,now()),'terminal');
SELECT pg_temp.check_value('newer provider paid row intact',(SELECT provider||':'||plan||':'||provider_reference FROM public.subscriptions WHERE user_id=pg_temp.uid(13)),'polar:builder:polar_order');
DELETE FROM auth.users WHERE id=pg_temp.uid(1);
SELECT pg_temp.check_value('account deletion removes owner scoped receipts and commitments',(SELECT (NOT EXISTS(SELECT 1 FROM public.paystack_paid_receipts WHERE user_id=pg_temp.uid(1)) AND NOT EXISTS(SELECT 1 FROM public.paystack_checkout_commitments WHERE user_id=pg_temp.uid(1)) AND NOT EXISTS(SELECT 1 FROM public.paystack_entitlement_bindings WHERE user_id=pg_temp.uid(1)) AND NOT EXISTS(SELECT 1 FROM public.paystack_payment_adjustments WHERE user_id=pg_temp.uid(1)) AND NOT EXISTS(SELECT 1 FROM public.paystack_lifecycle_receipts WHERE user_id=pg_temp.uid(1)) AND NOT EXISTS(SELECT 1 FROM public.paystack_payment_notice_outbox WHERE user_id=pg_temp.uid(1)))::text),'true');

-- A refunded receipt is terminal for that transaction, not a perpetual
-- cancellation of the provider subscription's separately verified future cycle.
SELECT pg_temp.check_value('future-after-refund commitment',pg_temp.reserve(15),'reserved');
UPDATE public.paystack_checkout_commitments SET reserved_at=now()-interval '62 days' WHERE reference=pg_temp.ref(15);
SELECT pg_temp.check_value('future-after-refund initial historical cycle',pg_temp.pay(15,start_at=>now()-interval '62 days',paid=>now()-interval '62 days',end_at=>now()-interval '32 days'),'historical');
SELECT pg_temp.check_value('historical second cycle advances original period only',pg_temp.pay(15,refn=>115,tx=>'115',start_at=>now()-interval '31 days',paid=>now()-interval '31 days',end_at=>now()-interval '1 day'),'historical');
SELECT pg_temp.check_value('refund current old cycle terminal',public.apply_paystack_adjustment('live','refund','R115',pg_temp.ref(115),'115','GHS',44500,44500,now()),'terminal');
SELECT pg_temp.check_value('refund is not subscription termination',(SELECT (canceled_at IS NULL AND receipt_revoked_at IS NOT NULL)::text FROM public.paystack_entitlement_bindings WHERE user_id=pg_temp.uid(15) AND mode='live'),'true');
SELECT pg_temp.check_value('genuine next separately verified paid cycle restores access',pg_temp.pay(15,refn=>215,tx=>'215',start_at=>now()-interval '1 hour',paid=>now()-interval '1 hour',end_at=>now()+interval '29 days'),'applied');
SELECT pg_temp.check_value('later receipt restored active plan not revoked one',(SELECT plan||':'||provider_reference FROM public.subscriptions WHERE user_id=pg_temp.uid(15)),'builder:'||pg_temp.ref(215));
SELECT pg_temp.check_value('renewal refund-before-receipt initial commitment',pg_temp.reserve(16),'reserved');
UPDATE public.paystack_checkout_commitments SET reserved_at=now()-interval '31 days' WHERE reference=pg_temp.ref(16);
SELECT pg_temp.check_value('renewal refund-before-receipt initial paid binding',pg_temp.pay(16,start_at=>now()-interval '31 days',paid=>now()-interval '31 days',end_at=>now()-interval '1 day'),'historical');
SELECT pg_temp.check_value('foreign renewal adjustment identity refused',public.apply_paystack_adjustment('live','refund','Rbad116',pg_temp.ref(116),'116','GHS',44500,44500,now(),'SUB_16','CUS_foreign','PLN_fixture','u16@example.invalid',NULL),'ownership_mismatch');
SELECT pg_temp.check_value('verified bound renewal adjustment before success recorded',public.apply_paystack_adjustment('live','refund','R116',pg_temp.ref(116),'116','GHS',44500,44500,now(),'SUB_16','CUS_16','PLN_fixture','u16@example.invalid',NULL),'terminal');
SELECT pg_temp.check_value('later success for that already refunded renewal cannot grant',pg_temp.pay(16,refn=>116,tx=>'116',start_at=>now()-interval '1 hour',paid=>now()-interval '1 hour',end_at=>now()+interval '29 days'),'revoked');
SELECT pg_temp.check_value('pre-receipt renewal refund no notice or Builder',(SELECT (s.plan='free' AND NOT EXISTS(SELECT 1 FROM public.paystack_payment_notice_outbox WHERE user_id=pg_temp.uid(16)))::text FROM public.subscriptions s WHERE s.user_id=pg_temp.uid(16)),'true');
-- Fair scan is operational only: held commitments and old/expired bindings
-- remain in storage yet cannot hide all later candidates indefinitely.
INSERT INTO auth.users(id,email) SELECT pg_temp.uid(n),'u'||n||'@example.invalid' FROM generate_series(30,46) n;
DO $$ DECLARE n int; BEGIN
 FOR n IN 30..39 LOOP IF pg_temp.reserve(n)<>'reserved' THEN RAISE EXCEPTION 'reserve fixture %',n; END IF; END LOOP;
 FOR n IN 40..46 LOOP
   IF pg_temp.reserve(n)<>'reserved' THEN RAISE EXCEPTION 'reserve fixture %',n; END IF;
   UPDATE public.paystack_checkout_commitments SET reserved_at=now()-interval '32 days' WHERE reference=pg_temp.ref(n);
   IF pg_temp.pay(n,start_at=>now()-interval '32 days',paid=>now()-interval '32 days',end_at=>now()-interval '2 days')<>'historical' THEN RAISE EXCEPTION 'binding fixture %',n; END IF;
 END LOOP;
END $$;
CREATE TEMP TABLE scan_results(n int,batch jsonb);
INSERT INTO scan_results SELECT n,public.claim_paystack_reconcile_batch('live',NULL) FROM generate_series(1,5) n;
SELECT pg_temp.check_value('fair pending scan bounded',(SELECT bool_and(jsonb_array_length(batch->'commitments')<=8 AND jsonb_array_length(batch->'bindings')<=5)::text FROM scan_results),'true');
SELECT pg_temp.check_value('later held reference eventually scanned',(SELECT EXISTS(SELECT 1 FROM scan_results s CROSS JOIN LATERAL jsonb_array_elements(s.batch->'commitments') c WHERE c->>'reference'=pg_temp.ref(39) AND s.n>1)::text),'true');
SELECT pg_temp.check_value('later bound subscription eventually scanned',(SELECT EXISTS(SELECT 1 FROM scan_results s CROSS JOIN LATERAL jsonb_array_elements(s.batch->'bindings') b WHERE b->>'subscription_code'='SUB_46' AND s.n>1)::text),'true');
SELECT pg_temp.check_value('reconcile never consumes/deletes pending commitments',(SELECT count(*)::text FROM public.paystack_checkout_commitments WHERE user_id BETWEEN pg_temp.uid(30) AND pg_temp.uid(39) AND consumed_at IS NULL),'10');
SELECT pg_temp.check_value('user cannot claim operational scan',has_function_privilege('authenticated','public.claim_paystack_reconcile_batch(text,uuid)','EXECUTE')::text,'false');
