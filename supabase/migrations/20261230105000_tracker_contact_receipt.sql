-- Explicit tracker-to-experiment receipts: no inferred project, contact, stage or payment.
-- Requires the additive contact-event vocabulary and existing conversation/experiment schemas.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
ALTER TABLE public.experiment_events ADD COLUMN IF NOT EXISTS conversation_person_id uuid;
-- A durable pseudonymous identity remains even if the founder deletes the tracker contact.
-- Only the authenticated server derives this ID from the scoped tracker row.
CREATE UNIQUE INDEX IF NOT EXISTS experiment_events_tracker_kind_once
  ON public.experiment_events(user_id,conversation_person_id,kind)
  WHERE conversation_person_id IS NOT NULL AND corrects_id IS NULL;
CREATE INDEX IF NOT EXISTS experiment_events_tracker_scope
  ON public.experiment_events(user_id,conversation_person_id,experiment_id)
  WHERE conversation_person_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.save_tracker_activity(
  p_user uuid,p_person uuid,p_expected_project uuid,p_snapshot jsonb,p_mode jsonb,p_synthetic boolean,
  p_write_message boolean,p_message text,p_status text,p_write_notes boolean,p_notes text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE
  v_person public.conversation_people%ROWTYPE;
  v_mode jsonb;
  v_snapshot jsonb;
  v_exp uuid;
  v_candidates uuid[];
  v_kind text;
  v_key text;
  v_existing public.experiment_events%ROWTYPE;
  v_status text:='unlinked';
  v_kinds text[]:=ARRAY[]::text[];
BEGIN
  IF p_user IS NULL OR p_person IS NULL OR p_write_message IS NULL OR p_write_notes IS NULL
    OR p_synthetic IS NULL OR (p_status IS NOT NULL AND p_status NOT IN ('to_contact','sent','replied','booked','done','no_reply'))
    OR char_length(coalesce(p_message,''))>4000 OR char_length(coalesce(p_notes,''))>8000 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid tracker activity';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('tracker-contact:'||p_person::text,0));
  IF p_expected_project IS NOT NULL THEN
    SELECT jsonb_build_array(name,description,problem) INTO v_snapshot
      FROM public.projects WHERE id=p_expected_project AND user_id=p_user FOR SHARE;
    IF NOT FOUND OR v_snapshot IS DISTINCT FROM p_snapshot THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Tracker project changed';
    END IF;
    SELECT value INTO v_mode FROM public.user_behavior_state
      WHERE user_id=p_user AND key='test_mode' FOR SHARE;
    IF v_mode IS DISTINCT FROM p_mode THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Tracker test context changed';
    END IF;
  END IF;
  SELECT * INTO v_person FROM public.conversation_people WHERE id=p_person AND user_id=p_user FOR UPDATE;
  IF NOT FOUND OR v_person.project_id IS DISTINCT FROM p_expected_project THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Tracker contact or project not found';
  END IF;
  IF p_write_message AND coalesce(char_length(btrim(p_message)),0)>0 THEN
    v_kinds:=array_append(v_kinds,'prepared');
  END IF;
  IF p_status IS NOT NULL AND p_status<>'to_contact' THEN
    v_kinds:=array_append(v_kinds,CASE p_status WHEN 'done' THEN 'conversation' ELSE p_status END);
  END IF;
  -- Real measurement requires an explicitly known test/live mode. Legacy or
  -- ambiguous tracker activity can still be saved, but never guessed into an experiment.
  IF cardinality(v_kinds)>0 AND p_expected_project IS NOT NULL AND jsonb_typeof(v_mode->'on')='boolean' THEN
    IF v_mode->'on'='true'::jsonb AND NOT p_synthetic THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Cannot record simulated activity as live';
    END IF;
    SELECT array_agg(DISTINCT experiment_id) INTO v_candidates FROM public.experiment_events
      WHERE user_id=p_user AND conversation_person_id=p_person;
    IF coalesce(cardinality(v_candidates),0)=0 THEN
      SELECT array_agg(id) INTO v_candidates FROM (
        SELECT id FROM public.customer_experiments
          WHERE user_id=p_user AND project_id=p_expected_project AND status='running' ORDER BY id LIMIT 2
      ) s;
    END IF;
    IF cardinality(v_candidates)=1 THEN
      SELECT id INTO v_exp FROM public.customer_experiments
        WHERE id=v_candidates[1] AND user_id=p_user AND project_id=p_expected_project AND status='running' FOR UPDATE;
    END IF;
  END IF;

  UPDATE public.conversation_people SET
    message=CASE WHEN p_write_message THEN nullif(p_message,'') ELSE message END,
    notes=CASE WHEN p_write_notes THEN nullif(p_notes,'') ELSE notes END,
    status=coalesce(p_status,status),
    contacted_at=CASE WHEN p_status='sent' AND contacted_at IS NULL THEN now() ELSE contacted_at END,
    updated_at=now()
    WHERE id=p_person AND user_id=p_user RETURNING * INTO v_person;

  IF v_exp IS NOT NULL THEN
    v_status:='recorded';
    FOREACH v_kind IN ARRAY v_kinds LOOP
      v_key:='conv-v2-'||p_person::text||'-'||v_kind;
      SELECT * INTO v_existing FROM public.experiment_events
        WHERE user_id=p_user AND client_key=v_key;
      IF FOUND THEN
        IF v_existing.experiment_id IS DISTINCT FROM v_exp OR v_existing.conversation_person_id IS DISTINCT FROM p_person
          OR v_existing.kind IS DISTINCT FROM v_kind OR v_existing.synthetic IS DISTINCT FROM p_synthetic THEN
          -- Refuse test/live crossover or a forged/conflicting retry key. Transaction rolls back.
          RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Tracker evidence receipt conflicts with original scope';
        END IF;
        IF EXISTS(SELECT 1 FROM public.experiment_events WHERE corrects_id=v_existing.id AND user_id=p_user AND experiment_id=v_exp) THEN
          v_status:='reviewed'; -- never recreate or undo a founder correction silently
        END IF;
      ELSE
        INSERT INTO public.experiment_events(experiment_id,user_id,who,kind,detail,client_key,synthetic,conversation_person_id)
        VALUES(v_exp,p_user,v_person.name,v_kind,'Founder-confirmed tracker activity',v_key,p_synthetic,p_person);
      END IF;
    END LOOP;
    UPDATE public.customer_experiments SET updated_at=now() WHERE id=v_exp AND user_id=p_user AND status='running';
  ELSIF cardinality(v_kinds)=0 THEN
    v_status:='not_applicable';
  END IF;
  RETURN jsonb_build_object('person',to_jsonb(v_person),'evidenceState',v_status,'experimentId',v_exp,'synthetic',CASE WHEN v_exp IS NULL THEN null ELSE p_synthetic END);
END; $$;
REVOKE ALL ON FUNCTION public.save_tracker_activity(uuid,uuid,uuid,jsonb,jsonb,boolean,boolean,text,text,boolean,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_tracker_activity(uuid,uuid,uuid,jsonb,jsonb,boolean,boolean,text,text,boolean,text) TO service_role;
COMMIT;
