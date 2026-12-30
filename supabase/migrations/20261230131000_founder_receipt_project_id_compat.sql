-- Forward-only RPC compatibility for legacy TEXT and UUID recommendation project IDs.
-- Exact owner and unique recommendation ID remain mandatory; invalid legacy text
-- fails closed without UUID casting, no data rewrite, no grant expansion.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $$ BEGIN
 IF to_regprocedure('public.complete_today_checkin_with_binding(uuid,uuid,uuid,date,text,text,numeric,integer,text,text,uuid,text)') IS NULL OR to_regprocedure('public.record_recovery_pilot_skip(uuid,uuid,uuid,date,text,text,uuid,text,text)') IS NULL THEN
  RAISE EXCEPTION 'Missing previously qualified founder receipt RPC';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.complete_today_checkin_with_binding(
  p_user_id uuid, p_operation_id uuid, p_project_id uuid, p_day_key date, p_outcome text,
  p_action_identity text, p_signal numeric, p_days_since_last_update integer, p_stage text,
  p_task_title text, p_recommendation_id uuid, p_action_stage text
) RETURNS TABLE (replayed boolean, receipt jsonb, bound_recommendation_id uuid)
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog, public, pg_temp AS $$
DECLARE
  original_replayed boolean;
  original_receipt jsonb;
  active jsonb;
  bound_id uuid;
BEGIN
  SELECT t.replayed,t.receipt INTO STRICT original_replayed,original_receipt
    FROM public.complete_today_checkin_with_handoff(p_user_id,p_operation_id,p_project_id,p_day_key,p_outcome,
       p_action_identity,p_signal,p_days_since_last_update,p_stage,p_task_title) t;
  IF NOT original_replayed THEN
    -- Hold the displayed cache stable until the receipt commits. Only the exact shown, unscored owner/project row qualifies.
    IF p_recommendation_id IS NOT NULL AND p_action_stage IS NOT NULL THEN
      SELECT value INTO active FROM public.user_behavior_state
        WHERE user_id=p_user_id AND key='today_action_cache' FOR SHARE;
      IF active->>'projectId'=p_project_id::text AND active->>'date'=p_day_key::text
        AND active#>>'{data,action}'=p_task_title
        AND active#>>'{data,log_row_id}'=p_recommendation_id::text
        AND active#>>'{data,intelligence,recommendation_id}'=p_recommendation_id::text THEN
        SELECT id INTO bound_id FROM public.reflexion_learning_log
          WHERE id=p_recommendation_id AND user_id=p_user_id AND project_id::text=p_project_id::text
          AND action_shown=p_task_title AND recommendation_shown_at IS NOT NULL AND evidence_match_score IS NULL FOR SHARE;
      END IF;
    END IF;
    UPDATE public.today_checkin_receipts SET binding_checked=true,recommendation_id=bound_id,
      action_stage=CASE WHEN bound_id IS NOT NULL THEN p_action_stage ELSE NULL END
      WHERE user_id=p_user_id AND operation_id=p_operation_id;
  ELSE
    -- Never backfill legacy receipts from mutable cache or re-bind a rejected/previous attempt.
    SELECT recommendation_id INTO bound_id FROM public.today_checkin_receipts
      WHERE user_id=p_user_id AND operation_id=p_operation_id;
  END IF;
  RETURN QUERY SELECT original_replayed,original_receipt,bound_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_recovery_pilot_skip(
 p_user uuid,p_project uuid,p_operation uuid,p_day date,p_title text,p_stage text,
 p_recommendation uuid,p_identity text,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE
 v public.recovery_skip_pilot_enrollments%ROWTYPE;
 receipt public.recovery_skip_pilot_receipts%ROWTYPE;
 cached jsonb;
 n integer;
BEGIN
 IF p_day IS NULL OR p_day NOT BETWEEN current_date-1 AND current_date+1 OR p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 4000
  OR p_stage IS NULL OR char_length(p_stage)>100 OR p_recommendation IS NULL OR p_operation IS NULL
  OR p_identity IS NULL OR p_identity !~ '^[0-9a-f]{64}$' OR p_reason IS NULL OR p_reason NOT IN ('time','confidence','contacts','bad_suggestion') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid explicit skip';
 END IF;
 -- Shared owner lock prevents a concurrent successful Today check-in being overlooked.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text,15220261210));
 SELECT * INTO v FROM public.recovery_skip_pilot_enrollments WHERE user_id=p_user AND project_id=p_project FOR UPDATE;
 IF NOT FOUND OR v.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Consent not active'; END IF;
 PERFORM 1 FROM public.projects WHERE id=p_project AND user_id=p_user FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Unknown pilot project'; END IF;
 SELECT * INTO receipt FROM public.recovery_skip_pilot_receipts WHERE user_id=p_user
  AND operation_id=p_operation;
 IF NOT FOUND THEN
  SELECT * INTO receipt FROM public.recovery_skip_pilot_receipts WHERE user_id=p_user AND project_id=p_project AND day_key=p_day;
 END IF;
 IF FOUND THEN
  IF receipt.project_id<>p_project OR receipt.day_key<>p_day OR receipt.recommendation_id<>p_recommendation
    OR receipt.action_identity<>p_identity OR receipt.reason<>p_reason THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Skip retry differs';
  END IF;
  RETURN jsonb_build_object('enrollment',to_jsonb(v),'receipt',to_jsonb(receipt),'replayed',true);
 END IF;
 IF v.arm IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='One offer assignment per pilot'; END IF;
 IF EXISTS(SELECT 1 FROM public.recovery_skip_pilot_receipts WHERE user_id=p_user AND recommendation_id=p_recommendation) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='This recommendation already has a skip receipt';
 END IF;
 IF EXISTS(SELECT 1 FROM public.today_checkin_receipts WHERE user_id=p_user AND project_id=p_project AND day_key=p_day
  AND outcome IN ('completed','partial','learned')) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='A task outcome was already confirmed today';
 END IF;
 SELECT value INTO cached FROM public.user_behavior_state WHERE user_id=p_user AND key='today_action_cache' FOR SHARE;
 -- Same exact display/recommendation checks as the existing Today binding, but
 -- no modifications to its cache, receipt, score, daily state or learning row.
 IF cached->>'projectId' IS DISTINCT FROM p_project::text OR cached->>'date' IS DISTINCT FROM p_day::text
    OR cached->>'stage' IS DISTINCT FROM p_stage OR cached#>>'{data,action}' IS DISTINCT FROM p_title
    OR cached#>>'{data,log_row_id}' IS DISTINCT FROM p_recommendation::text
    OR cached#>>'{data,intelligence,recommendation_id}' IS DISTINCT FROM p_recommendation::text THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Displayed action is not bound';
 END IF;
 PERFORM 1 FROM public.reflexion_learning_log WHERE id=p_recommendation AND user_id=p_user AND project_id::text=p_project::text
   AND action_shown=p_title AND recommendation_shown_at IS NOT NULL AND evidence_match_score IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Recommendation is not current'; END IF;
 INSERT INTO public.recovery_skip_pilot_receipts(user_id,project_id,operation_id,day_key,recommendation_id,action_identity,reason)
 VALUES(p_user,p_project,p_operation,p_day,p_recommendation,p_identity,p_reason) RETURNING * INTO receipt;
 SELECT count(*) INTO n FROM public.recovery_skip_pilot_receipts r
 WHERE r.user_id=p_user AND r.project_id=p_project AND r.day_key BETWEEN p_day-6 AND p_day
 AND NOT EXISTS(SELECT 1 FROM public.today_checkin_receipts c WHERE c.user_id=r.user_id AND c.project_id=r.project_id
  AND c.day_key=r.day_key AND c.outcome IN ('completed','partial','learned'));
 IF n>=2 THEN
  UPDATE public.recovery_skip_pilot_enrollments SET
   arm=CASE WHEN mod(hashtextextended(p_user::text||':recovery-skip-pilot-v1',0),2)=0 THEN 'offer' ELSE 'holdout' END,
   assigned_at=now(),offer_reason=p_reason WHERE user_id=p_user AND arm IS NULL RETURNING * INTO v;
 END IF;
 RETURN jsonb_build_object('enrollment',to_jsonb(v),'receipt',to_jsonb(receipt),'replayed',false);
END; $$;

REVOKE ALL ON FUNCTION public.complete_today_checkin_with_binding(uuid,uuid,uuid,date,text,text,numeric,integer,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_today_checkin_with_binding(uuid,uuid,uuid,date,text,text,numeric,integer,text,text,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.record_recovery_pilot_skip(uuid,uuid,uuid,date,text,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_recovery_pilot_skip(uuid,uuid,uuid,date,text,text,uuid,text,text) TO service_role;
COMMIT;
