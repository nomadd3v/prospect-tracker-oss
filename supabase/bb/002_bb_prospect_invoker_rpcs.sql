-- 002: these three ran as SECURITY DEFINER with no rep check, so any signed-up account on this
-- shared project could call them past RLS. Run them as the caller instead; RLS (rep-only) applies.
begin;
alter function bb_prospect.append_location_points(date, jsonb) security invoker;
alter function bb_prospect.build_weekly_canvass_list(integer, text, double precision, text) security invoker;
alter function bb_prospect.set_auto_queue_skip(date) security invoker;
commit;
