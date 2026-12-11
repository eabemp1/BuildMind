-- Additive Today check-in receipts. Rollback: revert callers first; then drop this function and table.
-- Call only from authenticated server code with a stable UUID for this check-in attempt.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
CREATE TABLE public.today_checkin_receipts (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  day_key date NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('completed', 'partial', 'learned', 'blocked', 'skipped', 'abandoned')),
  action_identity text NOT NULL CHECK (char_length(action_identity) BETWEEN 1 AND 500),
  score_result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, operation_id)
);
ALTER TABLE public.today_checkin_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.today_checkin_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.today_checkin_receipts TO service_role;
GRANT UPDATE (score_result) ON public.today_checkin_receipts TO service_role;

CREATE FUNCTION public.complete_today_checkin_once(
  p_user_id uuid, p_operation_id uuid, p_project_id uuid, p_day_key date, p_outcome text,
  p_action_identity text, p_signal numeric, p_days_since_last_update integer, p_stage text
) RETURNS TABLE (replayed boolean, receipt jsonb)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO pg_catalog, public, pg_temp
AS $$
DECLARE
  claim_count integer;
  item public.today_checkin_receipts%ROWTYPE;
  score jsonb;
  state_day jsonb;
  last_score_day date;
  execution_score_after numeric;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('completed', 'partial', 'learned', 'blocked', 'skipped', 'abandoned') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid check-in outcome';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id=p_project_id AND user_id=p_user_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Unknown check-in project';
  END IF;

  INSERT INTO public.today_checkin_receipts (user_id, operation_id, project_id, day_key, outcome, action_identity)
  VALUES (p_user_id,p_operation_id,p_project_id,p_day_key,p_outcome,p_action_identity)
  ON CONFLICT (user_id,operation_id) DO NOTHING;
  GET DIAGNOSTICS claim_count = ROW_COUNT;
  IF claim_count=0 THEN
    SELECT * INTO STRICT item FROM public.today_checkin_receipts
      WHERE user_id=p_user_id AND operation_id=p_operation_id;
    IF item.project_id IS DISTINCT FROM p_project_id
       OR item.day_key IS DISTINCT FROM p_day_key
       OR item.outcome IS DISTINCT FROM p_outcome
       OR item.action_identity IS DISTINCT FROM p_action_identity THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='The check-in retry does not match its original operation';
    END IF;
    IF item.score_result IS NULL THEN
      RAISE EXCEPTION 'Original check-in receipt incomplete';
    END IF;
    RETURN QUERY SELECT true, item.score_result;
    RETURN;
  END IF;

  -- A retry returns above; a newly submitted old-day score cannot rewind current counters.
  -- Serialize keyed operations even before a first founder_context row exists.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 15220261210));
  SELECT last_task_date INTO last_score_day FROM public.founder_context
    WHERE user_id=p_user_id FOR UPDATE;
  IF last_score_day > p_day_key THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='A newer check-in already recorded progress';
  END IF;
  IF p_outcome IN ('completed', 'partial', 'learned') THEN
    SELECT to_jsonb(r) INTO STRICT score
    FROM public.complete_task_atomic(p_user_id,p_project_id,p_signal,p_days_since_last_update,p_day_key,p_stage) r;
    UPDATE public.founder_context
      SET tasks_accepted_this_week=coalesce(tasks_accepted_this_week,0)+1
      WHERE user_id=p_user_id;
  ELSE
    score := jsonb_build_object('momentum',0,'streak',0,'xp',0,'xp_earned',0,'consecutive',0);
  END IF;
  SELECT score || jsonb_build_object(
    'momentum', coalesce(f.momentum_score,0), 'streak', coalesce(f.streak,0),
    'xp', coalesce(f.xp,0), 'tasksCompletedTotal',coalesce(f.tasks_completed_total,0),
    'isFirstTask',coalesce(f.tasks_accepted_this_week,0) <= CASE WHEN p_outcome IN ('completed','partial','learned') THEN 1 ELSE 0 END
  ) INTO item.score_result FROM public.founder_context f WHERE f.user_id=p_user_id;
  score := coalesce(item.score_result, score || '{"tasksCompletedTotal":0,"isFirstTask":true}'::jsonb);

  -- Match the existing Today client score scale (confidence=3), but apply it exactly once.
  UPDATE public.projects SET execution_score=greatest(0,least(100,coalesce(execution_score,0) +
    CASE p_outcome WHEN 'completed' THEN 3 WHEN 'partial' THEN 1 WHEN 'learned' THEN 2 WHEN 'blocked' THEN -5 ELSE 0 END))
  WHERE id=p_project_id AND user_id=p_user_id RETURNING execution_score INTO STRICT execution_score_after;
  score := score || jsonb_build_object('executionScore',execution_score_after);

  -- Keep the stored Ghost Goal in sync even if the browser never receives the save response.
  -- ISO weeks start Monday; use the operation's original founder-local day, not receipt time.
  UPDATE public.weekly_goals SET
    updated_at = now(),
    tasks_done = greatest(0,coalesce(tasks_done,0)) + CASE WHEN p_outcome IN ('completed','partial','learned') THEN 1 ELSE 0 END,
    current_score = execution_score_after,
    status = CASE
      WHEN execution_score_after >= coalesce(target_score,70)
        AND greatest(0,coalesce(tasks_done,0)) + CASE WHEN p_outcome IN ('completed','partial','learned') THEN 1 ELSE 0 END >= coalesce(target_tasks,5)
        THEN 'surpassed'
      WHEN execution_score_after >= coalesce(target_score,70) * 0.7 THEN 'on_track'
      ELSE 'active'
    END
  WHERE user_id=p_user_id AND project_id=p_project_id
    AND week_start=p_day_key - (extract(isodow from p_day_key)::integer - 1);

  -- Preserve navigation state together with the committed score. A replay never rewinds a newer day.
  state_day := to_jsonb(p_day_key::text);
  INSERT INTO public.user_behavior_state(user_id,key,value,updated_at)
  VALUES (p_user_id,'checkin_done_date',state_day,now())
  ON CONFLICT (user_id,key) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at
  WHERE user_behavior_state.value IS NULL
     OR (user_behavior_state.value #>> '{}') <= p_day_key::text;

  UPDATE public.today_checkin_receipts SET score_result=score
  WHERE user_id=p_user_id AND operation_id=p_operation_id;
  RETURN QUERY SELECT false, score;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_today_checkin_once(uuid,uuid,uuid,date,text,text,numeric,integer,text)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_today_checkin_once(uuid,uuid,uuid,date,text,text,numeric,integer,text) TO service_role;
COMMIT;
