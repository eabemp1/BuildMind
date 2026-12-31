-- New fixture only; never use in a connected app DB.
CREATE FUNCTION pg_temp.eq(actual text,expected text,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION '%: expected %, got %',label,expected,actual; END IF;
 RAISE NOTICE 'PASS %',label; END $$;
CREATE FUNCTION pg_temp.uid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid$$;
CREATE FUNCTION pg_temp.ref(n integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT 'bm-momo-'||pg_temp.uid(n)::text$$;
CREATE FUNCTION pg_temp.reserve(n integer,r integer,m text DEFAULT 'live') RETURNS text LANGUAGE sql AS $$
 SELECT public.reserve_paystack_momo(pg_temp.uid(n),pg_temp.ref(r),'fixture'||n||'@example.invalid',m,'PLN_fixture',44500,'GHS') $$;
CREATE FUNCTION pg_temp.event(n integer,r integer,tx integer,k text DEFAULT 'charge',e integer DEFAULT NULL,a integer DEFAULT NULL,
   paid timestamptz DEFAULT now(),occurred timestamptz DEFAULT now(),m text DEFAULT 'live') RETURNS text LANGUAGE sql AS $$
 SELECT public.apply_paystack_momo_event(m,pg_temp.ref(r),tx::text,'CUS_fixture'||n,'fixture'||n||'@example.invalid',44500,'GHS',
   paid,pg_temp.uid(n),k,e::text,a,occurred) $$;
INSERT INTO auth.users(id,email) SELECT pg_temp.uid(n),'fixture'||n||'@example.invalid' FROM generate_series(1,15)n;
SELECT pg_temp.eq(pg_temp.reserve(1,101),'reserved','first exact commitment');
SELECT pg_temp.eq(pg_temp.reserve(1,102),'existing_attempt','one open commitment');
SELECT pg_temp.eq(public.bind_paystack_momo_checkout(pg_temp.uid(2),pg_temp.ref(101),'live','https://checkout.paystack.com/fixture'),'ownership_mismatch','no cross-owner bind');
SELECT pg_temp.eq(public.bind_paystack_momo_checkout(pg_temp.uid(1),pg_temp.ref(101),'live','https://evil.invalid/fixture'),'invalid','exact checkout URL only');
SELECT pg_temp.eq(public.bind_paystack_momo_checkout(pg_temp.uid(1),pg_temp.ref(101),'live','https://checkout.paystack.com/fixture'),'bound','bind exact hosted session');
SELECT pg_temp.eq(public.bind_paystack_momo_checkout(pg_temp.uid(1),pg_temp.ref(101),'live','https://checkout.paystack.com/fixture'),'duplicate','identical resume binding is idempotent');
SELECT pg_temp.eq(public.bind_paystack_momo_checkout(pg_temp.uid(1),pg_temp.ref(101),'live','https://checkout.paystack.com/other'),'ownership_mismatch','cannot replace hosted session');
-- Canonical existing reservations cannot race the pending MoMo.
DO $$ BEGIN
  BEGIN PERFORM public.reserve_paystack_checkout(pg_temp.uid(1),'bm-'||pg_temp.uid(111),'fixture1@example.invalid','live','PLN_fixture',44500,'GHS');
    RAISE EXCEPTION 'card reservation must fail';
  EXCEPTION WHEN serialization_failure THEN RAISE NOTICE 'PASS card held by pending MoMo'; END;
  BEGIN PERFORM public.reserve_polar_checkout(pg_temp.uid(1),pg_temp.uid(112),'fixture1@example.invalid','live',pg_temp.uid(113),3900,'USD');
    RAISE EXCEPTION 'Polar reservation must fail';
  EXCEPTION WHEN serialization_failure THEN RAISE NOTICE 'PASS Polar held by pending MoMo'; END;
END $$;
SELECT pg_temp.eq(public.apply_paystack_momo_event('live',pg_temp.ref(101),'1','CUS_fixture1','fixture1@example.invalid',1,'GHS',now(),pg_temp.uid(1),'charge',NULL,NULL,now()),'ownership_mismatch','wrong amount');
SELECT pg_temp.eq(public.apply_paystack_momo_event('live',pg_temp.ref(101),'1','CUS_fixture1','fixture1@example.invalid',44500,'GHS',now(),pg_temp.uid(2),'charge',NULL,NULL,now()),'ownership_mismatch','wrong metadata owner');
-- Use one exact paid timestamp in replay; now() advances across statements.
DO $$ DECLARE paid timestamptz:=now(); BEGIN
 PERFORM pg_temp.eq(pg_temp.event(1,101,1,'charge',NULL,NULL,paid,paid),'applied','verified one-time payment projects Builder');
 PERFORM pg_temp.eq(pg_temp.event(1,101,1,'charge',NULL,NULL,paid,paid),'duplicate_active','duplicate is not a new month');
 PERFORM pg_temp.eq(pg_temp.reserve(1,103),'existing_subscription','no overlap during paid period');
 PERFORM pg_temp.eq((SELECT provider||':'||plan||':'||status FROM subscriptions WHERE user_id=pg_temp.uid(1)),'paystack_momo:builder:active','distinct canonical provider');
 PERFORM pg_temp.eq((SELECT (provider_subscription_id IS NULL AND canceled_at IS NULL AND grace_period_ends_at IS NULL)::text FROM subscriptions WHERE user_id=pg_temp.uid(1)),'true','never creates provider subscription or renewal schedule');
 PERFORM pg_temp.eq((SELECT (period_end=((paid AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC')::text FROM paystack_momo_receipts WHERE reference=pg_temp.ref(101)),'true','UTC calendar month persisted');
 PERFORM pg_temp.eq(pg_temp.event(1,101,1,'refund',500,10000,paid,now()),'partial','partial refund preserves paid access');
 PERFORM pg_temp.eq((SELECT plan FROM subscriptions WHERE user_id=pg_temp.uid(1)),'builder','partial retains Builder');
 PERFORM pg_temp.eq(pg_temp.event(1,101,1,'refund',501,34500,paid,now()),'terminal','cumulative verified full refund');
 PERFORM pg_temp.eq((SELECT plan FROM subscriptions WHERE user_id=pg_temp.uid(1)),'free','exact current full refund revokes access');
 PERFORM pg_temp.eq(pg_temp.event(1,101,1,'charge',NULL,NULL,paid,paid),'duplicate','late success never resurrects full refund');
END $$;
SELECT pg_temp.eq(pg_temp.reserve(1,104),'reserved','manual restart after verified full reversal');
DO $$ DECLARE paid timestamptz:=now(); oldpay timestamptz; BEGIN
 PERFORM pg_temp.eq(pg_temp.event(1,104,2,'charge',NULL,NULL,paid,paid),'applied','new one-time paid month');
 SELECT paid_at INTO oldpay FROM paystack_momo_receipts WHERE reference=pg_temp.ref(101);
 PERFORM pg_temp.eq(pg_temp.event(1,101,1,'dispute',502,44500,oldpay,now()),'terminal','late old-cycle reversal');
 PERFORM pg_temp.eq((SELECT provider_reference FROM subscriptions WHERE user_id=pg_temp.uid(1)),pg_temp.ref(104),'old reversal cannot revoke new paid period');
 PERFORM pg_temp.eq((SELECT plan FROM subscriptions WHERE user_id=pg_temp.uid(1)),'builder','new paid access retained');
END $$;
SELECT pg_temp.eq(pg_temp.reserve(2,201),'reserved','second owner commitment');
DO $$ DECLARE paid timestamptz:=now(); BEGIN
 PERFORM pg_temp.eq(pg_temp.event(2,201,3,'refund',601,44500,paid,now()),'revoked','refund before success stored as revoked only');
 PERFORM pg_temp.eq(pg_temp.event(2,201,3,'charge',NULL,NULL,paid,paid),'duplicate','refund-first ordering cannot grant');
 PERFORM pg_temp.eq((SELECT count(*)::text FROM subscriptions WHERE user_id=pg_temp.uid(2)),'0','no stale grant via late success');
END $$;
SELECT pg_temp.eq(pg_temp.reserve(2,202),'reserved','verified terminal reversed payment allows new checkout');
SELECT pg_temp.eq(pg_temp.reserve(3,301,'test'),'reserved','isolated shadow checkout');
DO $$ DECLARE paid timestamptz:=now(); BEGIN
 PERFORM pg_temp.eq(pg_temp.event(3,301,4,'charge',NULL,NULL,paid,paid,'test'),'test_recorded','test receipt only');
 PERFORM pg_temp.eq((SELECT count(*)::text FROM subscriptions WHERE user_id=pg_temp.uid(3)),'0','test never grants live Builder');
 PERFORM pg_temp.eq(pg_temp.reserve(3,302,'test'),'existing_subscription','test mode also prevents overlap');
END $$;
SELECT pg_temp.eq(pg_temp.reserve(4,401),'reserved','historical date fixture');
UPDATE paystack_momo_commitments SET reserved_at='2024-01-31 12:00:00+00' WHERE reference=pg_temp.ref(401);
SELECT pg_temp.eq(pg_temp.event(4,401,5,'charge',NULL,NULL,'2024-01-31 12:00:00+00','2024-01-31 12:00:00+00'),'historical','historical receipt no fresh access');
SELECT pg_temp.eq((SELECT period_end::text FROM paystack_momo_receipts WHERE reference=pg_temp.ref(401)), '2024-02-29 12:00:00+00','real leap month-end clamp');
SELECT pg_temp.eq(pg_temp.reserve(4,402),'reserved','expired period allows manual renewal');
SELECT pg_temp.eq(public.reserve_paystack_checkout(pg_temp.uid(5),'bm-'||pg_temp.uid(501),'fixture5@example.invalid','live','PLN_fixture',44500,'GHS'),'reserved','existing card reservation');
SELECT pg_temp.eq(pg_temp.reserve(5,502),'existing_attempt','MoMo cannot overlap card attempt');
SELECT pg_temp.eq(public.reserve_polar_checkout(pg_temp.uid(6),pg_temp.uid(601),'fixture6@example.invalid','live',pg_temp.uid(602),3900,'USD'),'reserved','existing Polar reservation');
SELECT pg_temp.eq(pg_temp.reserve(6,603),'existing_attempt','MoMo cannot overlap Polar attempt');
INSERT INTO subscriptions(user_id,plan,status,provider) VALUES(pg_temp.uid(7),'builder','active','paystack');
SELECT pg_temp.eq(pg_temp.reserve(7,701),'legacy_or_other_provider','legacy billing state untouched');
INSERT INTO subscriptions(user_id,plan,status,provider) VALUES(pg_temp.uid(8),'builder','active','polar');
SELECT pg_temp.eq(pg_temp.reserve(8,801),'legacy_or_other_provider','Polar state untouched');
SELECT pg_temp.eq(pg_temp.reserve(10,1001),'reserved','paid expiry fixture');
SELECT pg_temp.eq(pg_temp.event(10,1001,1001),'applied','first current paid month');
-- Fixture clock advancement only: move exact canonical period and receipt
-- into the past before attempting a second manual checkout.
UPDATE paystack_momo_receipts SET paid_at=now()-interval '2 months',period_end=now()-interval '1 month' WHERE reference=pg_temp.ref(1001);
UPDATE subscriptions s SET current_period_start=r.paid_at,current_period_end=r.period_end FROM paystack_momo_receipts r WHERE s.provider_reference=r.reference AND r.reference=pg_temp.ref(1001);
SELECT pg_temp.eq(pg_temp.reserve(10,1002),'reserved','expired canonical MoMo permits renewal');
SELECT pg_temp.eq(pg_temp.event(10,1002,1002),'applied','manual renewal after expiry projects new exact period');
SELECT pg_temp.eq((SELECT provider_reference FROM subscriptions WHERE user_id=pg_temp.uid(10)),pg_temp.ref(1002),'canonical renewal points only to new receipt');
SELECT pg_temp.eq(pg_temp.reserve(9,901),'reserved','collision candidate');
SELECT pg_temp.eq(pg_temp.event(9,901,2),'ownership_mismatch','recorded transaction cannot bind a new owner');
SELECT pg_temp.eq(has_function_privilege('authenticated','public.apply_paystack_momo_event(text,text,text,text,text,integer,text,timestamptz,uuid,text,text,integer,timestamptz)','EXECUTE')::text,'false','authenticated cannot invoke projector');
SELECT pg_temp.eq(has_function_privilege('anon','public.reserve_paystack_momo(uuid,text,text,text,text,integer,text)','EXECUTE')::text,'false','anonymous cannot reserve');
SELECT pg_temp.eq(has_table_privilege('service_role','public.paystack_momo_receipts','INSERT')::text,'false','service role cannot fabricate receipt rows');
SELECT pg_temp.eq(has_table_privilege('service_role','public.paystack_momo_receipts','SELECT')::text,'true','service role can read exact receipt');
ALTER ROLE service_role BYPASSRLS; -- disposable fixture mimics production role
GRANT SELECT,UPDATE ON subscriptions TO service_role;
SET ROLE service_role;
DO $$ BEGIN
 BEGIN UPDATE public.subscriptions SET plan='free' WHERE provider='paystack_momo';
  RAISE EXCEPTION 'direct protected subscription update unexpectedly passed';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS direct role projection blocked'; END;
END $$;
RESET ROLE;
