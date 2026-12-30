-- Expands existing founder-confirmed event vocabulary. No billing, existing
-- data rewrite, grants or new table. Review and qualify before applying.
begin;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
alter table public.experiment_events drop constraint if exists experiment_events_kind_check;
alter table public.experiment_events add constraint experiment_events_kind_check
 check (kind in ('prepared','sent','replied','booked','interview_completed','no_reply','blocked','conversation','declined','pilot_agreed','would_pay','paid','refunded','delivered','note','retracted'));
commit;
