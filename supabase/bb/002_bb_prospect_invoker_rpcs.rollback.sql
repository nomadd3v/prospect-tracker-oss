begin;
alter function bb_prospect.append_location_points(date, jsonb) security definer;
alter function bb_prospect.build_weekly_canvass_list(integer, text, double precision, text) security definer;
alter function bb_prospect.set_auto_queue_skip(date) security definer;
delete from supabase_migrations.schema_migrations where name='002_bb_prospect_invoker_rpcs';
commit;
