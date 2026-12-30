-- Explicit, default-off pilot. No core check-in/score/cache mutation or inferred skips.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
CREATE TABLE public.recovery_skip_pilot_enrollments(
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 consent_at timestamptz NOT NULL DEFAULT now(),
 arm text CHECK(arm IN ('offer','holdout')),
 assigned_at timestamptz,
 offer_reason text CHECK(offer_reason IN ('time','confidence','contacts','bad_suggestion')),
 dismissed_at timestamptz, withdrawn_at timestamptz,
 UNIQUE(user_id,project_id),
 CHECK((arm IS NULL AND assigned_at IS NULL AND offer_reason IS NULL) OR
       (arm IS NOT NULL AND assigned_at IS NOT NULL AND offer_reason IS NOT NULL)),
 CHECK(dismissed_at IS NULL OR arm='offer')
);
CREATE TABLE public.recovery_skip_pilot_receipts(
 user_id uuid NOT NULL,project_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 day_key date NOT NULL,
 recommendation_id uuid NOT NULL,
 action_identity text NOT NULL CHECK(action_identity ~ '^[0-9a-f]{64}$'),
 reason text NOT NULL CHECK(reason IN ('time','confidence','contacts','bad_suggestion')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,operation_id), UNIQUE(user_id,project_id,day_key), UNIQUE(user_id,recommendation_id),
 FOREIGN KEY(user_id,project_id) REFERENCES public.recovery_skip_pilot_enrollments(user_id,project_id) ON DELETE CASCADE
);
ALTER TABLE public.recovery_skip_pilot_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recovery_skip_pilot_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recovery_skip_pilot_enrollments,public.recovery_skip_pilot_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.recovery_skip_pilot_enrollments TO service_role;
GRANT SELECT,INSERT ON public.recovery_skip_pilot_receipts TO service_role;

CREATE FUNCTION public.enroll_recovery_skip_pilot(p_user uuid,p_project uuid,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE v public.recovery_skip_pilot_enrollments%ROWTYPE;
BEGIN
 IF p_consent IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Explicit consent required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text,15220261210));
 PERFORM 1 FROM public.projects WHERE id=p_project AND user_id=p_user FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Unknown project'; END IF;
 SELECT * INTO v FROM public.recovery_skip_pilot_enrollments WHERE user_id=p_user FOR UPDATE;
 IF FOUND THEN
  IF v.project_id<>p_project OR v.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Pilot already assigned to original project or withdrawn'; END IF;
 ELSE
  INSERT INTO public.recovery_skip_pilot_enrollments(user_id,project_id) VALUES(p_user,p_project) RETURNING * INTO v;
 END IF;
 RETURN to_jsonb(v);
END; $$;

CREATE FUNCTION public.record_recovery_pilot_skip(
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
 PERFORM 1 FROM public.reflexion_learning_log WHERE id=p_recommendation AND user_id=p_user AND project_id=p_project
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

CREATE FUNCTION public.set_recovery_skip_pilot_choice(p_user uuid,p_project uuid,p_choice text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE v public.recovery_skip_pilot_enrollments%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text,15220261210));
 SELECT * INTO v FROM public.recovery_skip_pilot_enrollments WHERE user_id=p_user AND project_id=p_project FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Pilot not found'; END IF;
 IF p_choice='withdraw' THEN
  UPDATE public.recovery_skip_pilot_enrollments SET withdrawn_at=coalesce(withdrawn_at,now()) WHERE user_id=p_user RETURNING * INTO v;
 ELSIF p_choice='dismiss' AND v.arm='offer' AND v.withdrawn_at IS NULL THEN
  UPDATE public.recovery_skip_pilot_enrollments SET dismissed_at=coalesce(dismissed_at,now()) WHERE user_id=p_user RETURNING * INTO v;
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid pilot choice'; END IF;
 RETURN to_jsonb(v);
END; $$;
REVOKE ALL ON FUNCTION public.enroll_recovery_skip_pilot(uuid,uuid,boolean),public.record_recovery_pilot_skip(uuid,uuid,uuid,date,text,text,uuid,text,text),public.set_recovery_skip_pilot_choice(uuid,uuid,text)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.enroll_recovery_skip_pilot(uuid,uuid,boolean),public.record_recovery_pilot_skip(uuid,uuid,uuid,date,text,text,uuid,text,text),public.set_recovery_skip_pilot_choice(uuid,uuid,text) TO service_role;
COMMIT;
