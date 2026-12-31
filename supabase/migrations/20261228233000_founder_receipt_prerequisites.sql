-- Restore only previously assumed founder-loop fields on older schemas.
-- Existing values and grants are preserved. No historical recommendation is
-- marked as shown, and no founder is enrolled in or awarded recovery by this DDL.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
ALTER TABLE public.founder_context
  ADD COLUMN IF NOT EXISTS recovery_mode_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reset_mission_complete boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recovery_trigger text,
  ADD COLUMN IF NOT EXISTS recovery_mission jsonb;
ALTER TABLE public.reflexion_learning_log
  ADD COLUMN IF NOT EXISTS recommendation_shown_at timestamptz;
-- Refuse a legacy type conflict instead of silently coercing or rewriting data.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('public.founder_context'::regclass,'recovery_mode_active','boolean'::regtype),
      ('public.founder_context'::regclass,'reset_mission_complete','boolean'::regtype),
      ('public.founder_context'::regclass,'recovery_trigger','text'::regtype),
      ('public.founder_context'::regclass,'recovery_mission','jsonb'::regtype),
      ('public.reflexion_learning_log'::regclass,'recommendation_shown_at','timestamptz'::regtype)
    ) expected(rel,col,typ)
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=expected.rel AND a.attname=expected.col AND a.attnum>0 AND NOT a.attisdropped
    WHERE a.atttypid IS DISTINCT FROM expected.typ::oid
  ) THEN RAISE EXCEPTION USING ERRCODE='42804',MESSAGE='Founder receipt prerequisite column type mismatch'; END IF;
END $$;
COMMIT;
