-- Add a private, scoped reflection handoff without changing the older check-in entry point.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';

ALTER TABLE public.today_checkin_receipts ADD COLUMN task_title text
  CHECK (task_title IS NULL OR char_length(task_title) BETWEEN 1 AND 4000);
GRANT UPDATE (task_title) ON public.today_checkin_receipts TO service_role;
CREATE INDEX today_receipts_reflection_handoff_idx
  ON public.today_checkin_receipts (user_id, project_id, day_key, created_at DESC, operation_id DESC)
  WHERE task_title IS NOT NULL;

CREATE FUNCTION public.complete_today_checkin_with_handoff(
  p_user_id uuid, p_operation_id uuid, p_project_id uuid, p_day_key date, p_outcome text,
  p_action_identity text, p_signal numeric, p_days_since_last_update integer, p_stage text,
  p_task_title text
) RETURNS TABLE (replayed boolean, receipt jsonb)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog, public, pg_temp
AS $$
DECLARE
  original_replayed boolean;
  original_receipt jsonb;
BEGIN
  IF p_task_title IS NULL OR btrim(p_task_title) = '' OR char_length(p_task_title) > 4000 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid check-in handoff';
  END IF;
  SELECT t.replayed, t.receipt INTO STRICT original_replayed, original_receipt
    FROM public.complete_today_checkin_once(
      p_user_id,p_operation_id,p_project_id,p_day_key,p_outcome,p_action_identity,
      p_signal,p_days_since_last_update,p_stage
    ) t;
  -- Same transaction as scoring. The inner RPC rejects mismatched operation identity.
  -- Allow an exact replay of an older committed receipt to fill the new column once.
  UPDATE public.today_checkin_receipts SET task_title=p_task_title
    WHERE user_id=p_user_id AND operation_id=p_operation_id AND task_title IS NULL;
  RETURN QUERY SELECT original_replayed, original_receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_today_checkin_with_handoff(uuid,uuid,uuid,date,text,text,numeric,integer,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_today_checkin_with_handoff(uuid,uuid,uuid,date,text,text,numeric,integer,text,text)
  TO service_role;
COMMIT;
