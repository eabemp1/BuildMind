-- Additive recovery receipts. Rollback callers before removing functions/table.
-- Service-role only. One active receipt per owner; no historical backfill.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';

CREATE TABLE public.recovery_mission_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  trigger text NOT NULL CHECK (trigger IN ('inactivity','risk')),
  activation_key text NOT NULL CHECK (char_length(activation_key) BETWEEN 1 AND 100),
  mission jsonb NOT NULL CHECK (jsonb_typeof(mission)='object'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','partial','blocked','dismissed')),
  evidence text CHECK (char_length(evidence)<=500),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  momentum_score integer CHECK (momentum_score BETWEEN 0 AND 100),
  momentum_delta integer CHECK (momentum_delta BETWEEN 0 AND 4),
  UNIQUE(user_id,project_id,trigger,activation_key),
  CHECK ((status='active' AND finished_at IS NULL AND momentum_score IS NULL AND momentum_delta IS NULL AND evidence IS NULL)
    OR (status<>'active' AND finished_at IS NOT NULL AND momentum_score IS NOT NULL AND momentum_delta IS NOT NULL)),
  CHECK (status<>'completed' OR (evidence IS NOT NULL AND char_length(btrim(evidence))>0)),
  CHECK (status='completed' OR coalesce(momentum_delta,0)=0)
);
CREATE UNIQUE INDEX recovery_mission_one_active_owner ON public.recovery_mission_receipts (user_id) WHERE status='active';
ALTER TABLE public.recovery_mission_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recovery_mission_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.recovery_mission_receipts TO service_role;

CREATE FUNCTION public.begin_recovery_mission(
  p_user_id uuid,p_project_id uuid,p_trigger text,p_activation_key text,p_mission jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog, public, pg_temp AS $$
DECLARE
  ctx public.founder_context%ROWTYPE;
  r public.recovery_mission_receipts%ROWTYPE;
  v_key text;
BEGIN
  -- Same lock order as the Today receipt path: owner advisory, context, project.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text,15220261210));
  SELECT * INTO STRICT ctx FROM public.founder_context WHERE user_id=p_user_id FOR UPDATE;
  PERFORM 1 FROM public.projects WHERE id=p_project_id AND user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Unknown recovery project'; END IF;
  SELECT * INTO r FROM public.recovery_mission_receipts WHERE user_id=p_user_id AND status='active';
  IF FOUND THEN
    IF r.project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Another project has an active recovery';
    END IF;
    RETURN to_jsonb(r);
  END IF;
  IF p_trigger='inactivity' THEN
    IF coalesce(ctx.days_inactive,0)<3 THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Recovery inactivity conditions not met';
    END IF;
    v_key:=ctx.last_active::text;
  ELSIF p_trigger='risk' THEN
    IF p_activation_key IS NULL OR p_activation_key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid risk receipt identity';
    END IF;
    IF p_activation_key::timestamptz > now() OR EXISTS (
      SELECT 1 FROM public.recovery_mission_receipts WHERE user_id=p_user_id AND project_id=p_project_id
      AND trigger='risk' AND activation_key::timestamptz >= p_activation_key::timestamptz
    ) THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='New risk evidence required'; END IF;
    v_key:=p_activation_key;
  ELSE
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid recovery trigger';
  END IF;
  IF p_mission IS NULL OR jsonb_typeof(p_mission)<>'object' OR
    (p_trigger='inactivity' AND coalesce(char_length(btrim(p_mission->>'task')),0)=0) OR
    (p_trigger='risk' AND coalesce(char_length(btrim(p_mission->>'title')),0)=0) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid recovery mission';
  END IF;
  -- A finished receipt may never be reactivated from the same inactivity/risk evidence.
  IF EXISTS(SELECT 1 FROM public.recovery_mission_receipts WHERE user_id=p_user_id
     AND (p_trigger='inactivity' OR project_id=p_project_id) AND trigger=p_trigger AND activation_key=v_key) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Recovery already addressed; new evidence is required';
  END IF;
  INSERT INTO public.recovery_mission_receipts(user_id,project_id,trigger,activation_key,mission)
  VALUES(p_user_id,p_project_id,p_trigger,v_key,p_mission) RETURNING * INTO r;
  UPDATE public.founder_context SET recovery_mode_active=true,reset_mission_complete=false,
     recovery_trigger=p_trigger,recovery_mission=p_mission,updated_at=now() WHERE user_id=p_user_id;
  RETURN to_jsonb(r);
END; $$;

CREATE FUNCTION public.finish_recovery_mission(
  p_user_id uuid,p_project_id uuid,p_mission_id uuid,p_status text,p_evidence text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog, public, pg_temp AS $$
DECLARE
  ctx public.founder_context%ROWTYPE;
  r public.recovery_mission_receipts%ROWTYPE;
  v_score integer;
  v_delta integer;
  v_evidence text:=nullif(btrim(p_evidence),'');
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('completed','partial','blocked','dismissed')
     OR coalesce(char_length(v_evidence),0)>500 OR (p_status='completed' AND v_evidence IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid recovery outcome or evidence';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text,15220261210));
  SELECT * INTO STRICT ctx FROM public.founder_context WHERE user_id=p_user_id FOR UPDATE;
  PERFORM 1 FROM public.projects WHERE id=p_project_id AND user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Unknown recovery project'; END IF;
  SELECT * INTO r FROM public.recovery_mission_receipts
    WHERE id=p_mission_id AND user_id=p_user_id AND project_id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Unknown recovery receipt'; END IF;
  IF r.status<>'active' THEN
    IF r.status IS DISTINCT FROM p_status OR r.evidence IS DISTINCT FROM v_evidence THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Recovery retry differs from recorded outcome';
    END IF;
    RETURN to_jsonb(r)||jsonb_build_object('replayed',true);
  END IF;
  v_score:=coalesce(ctx.momentum_score,50);
  v_delta:=CASE WHEN p_status='completed' THEN least(4,100-v_score) ELSE 0 END;
  v_score:=v_score+v_delta;
  UPDATE public.recovery_mission_receipts SET status=p_status, evidence=v_evidence,
    finished_at=now(),momentum_score=v_score,momentum_delta=v_delta WHERE id=r.id RETURNING * INTO r;
  -- A founder-confirmed small action only, not a business result or Today completion.
  UPDATE public.founder_context SET recovery_mode_active=false,reset_mission_complete=(p_status='completed'),
    recovery_trigger=null,recovery_mission=null, momentum_score=v_score,
    momentum_updated_at=CASE WHEN p_status='completed' THEN now() ELSE momentum_updated_at END,
    days_inactive=CASE WHEN p_status='completed' THEN 0 ELSE days_inactive END,
    last_active=CASE WHEN p_status='completed' THEN current_date ELSE last_active END,
    updated_at=now() WHERE user_id=p_user_id;
  IF p_status='completed' THEN
    UPDATE public.projects SET momentum_score=v_score WHERE id=p_project_id AND user_id=p_user_id;
  END IF;
  RETURN to_jsonb(r)||jsonb_build_object('replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.begin_recovery_mission(uuid,uuid,text,text,jsonb), public.finish_recovery_mission(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_recovery_mission(uuid,uuid,text,text,jsonb), public.finish_recovery_mission(uuid,uuid,uuid,text,text) TO service_role;
COMMIT;
