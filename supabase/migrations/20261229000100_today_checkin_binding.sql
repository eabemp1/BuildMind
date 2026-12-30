-- Additive migration; qualify in isolated staging before deploying the caller.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
ALTER TABLE public.today_checkin_receipts
  ADD COLUMN binding_checked boolean NOT NULL DEFAULT false,
  ADD COLUMN recommendation_id uuid,
  ADD COLUMN action_stage text CHECK (action_stage IS NULL OR char_length(action_stage)<=100),
  ADD CONSTRAINT today_receipt_binding_shape CHECK (
    (recommendation_id IS NULL AND action_stage IS NULL) OR
    (binding_checked AND recommendation_id IS NOT NULL AND action_stage IS NOT NULL));
GRANT UPDATE (binding_checked, recommendation_id, action_stage) ON public.today_checkin_receipts TO service_role;
CREATE FUNCTION public.complete_today_checkin_with_binding(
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
          WHERE id=p_recommendation_id AND user_id=p_user_id AND project_id=p_project_id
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
REVOKE ALL ON FUNCTION public.complete_today_checkin_with_binding(uuid,uuid,uuid,date,text,text,numeric,integer,text,text,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_today_checkin_with_binding(uuid,uuid,uuid,date,text,text,numeric,integer,text,text,uuid,text) TO service_role;
COMMIT;
