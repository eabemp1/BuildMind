-- Application writers already use the service role through authenticated routes.
-- Preserve owner SELECT; prevent client-side direct mutation of quota/receipt identity.
-- Requires existing Work and conversation_people migrations (including nullable insights).
-- Rollback: restore captured pre-deployment grants/policies only after explicit review;
-- do not reopen direct writes just to roll back the application binary.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.work_items, public.conversation_people FROM PUBLIC, anon, authenticated;
-- Supabase may also have column-level ACLs; remove write grants without altering reads.
DO $$
DECLARE v_table text; v_columns text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['work_items','conversation_people'] LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_columns
      FROM pg_catalog.pg_attribute a
      WHERE a.attrelid=to_regclass(format('public.%I',v_table)) AND a.attnum>0 AND NOT a.attisdropped;
    IF v_columns IS NULL THEN RAISE EXCEPTION 'Required table % missing',v_table; END IF;
    EXECUTE format('REVOKE INSERT (%s), UPDATE (%s) ON TABLE public.%I FROM PUBLIC, anon, authenticated',v_columns,v_columns,v_table);
  END LOOP;
END $$;
GRANT SELECT ON TABLE public.work_items, public.conversation_people TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.work_items, public.conversation_people TO service_role;
ALTER TABLE public.work_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_people ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own work items" ON public.work_items;
DROP POLICY IF EXISTS "Users can manage their own conversation people" ON public.conversation_people;
DROP POLICY IF EXISTS work_items_owner_read ON public.work_items;
DROP POLICY IF EXISTS conversation_people_owner_read ON public.conversation_people;
CREATE POLICY work_items_owner_read ON public.work_items FOR SELECT TO authenticated USING (user_id=auth.uid());
CREATE POLICY conversation_people_owner_read ON public.conversation_people FOR SELECT TO authenticated USING (user_id=auth.uid());
COMMIT;
