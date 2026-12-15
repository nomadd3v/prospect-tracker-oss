-- Rollback 001: drops the whole schema (no other app uses it).
begin;
alter publication supabase_realtime drop table bb_prospect.leads, bb_prospect.canvass_stops, bb_prospect.db_records, bb_prospect.day_logs, bb_prospect.blocklist;
drop schema bb_prospect cascade;
delete from supabase_migrations.schema_migrations where name='001_bb_prospect_baseline';
commit;
-- Then remove bb_prospect from PostgREST db_schema via the Management API.
