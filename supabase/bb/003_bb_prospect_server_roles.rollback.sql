begin;
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname='bb_prospect' and tablename <> 'reps' loop
    execute format('drop policy if exists %I on bb_prospect.%I', t||'_reader', t);
  end loop;
end $$;
drop policy if exists location_tracks_ingest on bb_prospect.location_tracks;
revoke all on all tables in schema bb_prospect from bb_prospect_reader, bb_prospect_ingest;
revoke all on all functions in schema bb_prospect from bb_prospect_ingest;
revoke usage on schema bb_prospect from bb_prospect_reader, bb_prospect_ingest;
drop role bb_prospect_reader; drop role bb_prospect_ingest;
delete from supabase_migrations.schema_migrations where name='003_bb_prospect_server_roles';
commit;
