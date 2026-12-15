-- 003: server-side roles for the bb-prospects API (Vercel functions in this repo).
--   bb_prospect_reader: read-only SELECT on bb_prospect, used by /api/ask (SQL is also gated in code).
--   bb_prospect_ingest: writes GPS points from the APK background uploader via append_location_points.
-- Passwords are set out-of-band (stored in ~/.creds/bb-prospects.env and Vercel env), never in this file.
begin;
create role bb_prospect_reader login noinherit;
alter role bb_prospect_reader set default_transaction_read_only = on;
alter role bb_prospect_reader set statement_timeout = '10s';
alter role bb_prospect_reader set search_path = bb_prospect;
grant usage on schema bb_prospect to bb_prospect_reader;
grant select on all tables in schema bb_prospect to bb_prospect_reader;
create role bb_prospect_ingest login noinherit;
alter role bb_prospect_ingest set statement_timeout = '10s';
grant usage on schema bb_prospect to bb_prospect_ingest;
grant select, insert, update on bb_prospect.location_tracks to bb_prospect_ingest;
grant execute on function bb_prospect.append_location_points(date, jsonb), bb_prospect.compute_track_miles(jsonb), bb_prospect.haversine_mi(double precision, double precision, double precision, double precision), bb_prospect.current_rep_id() to bb_prospect_ingest;
create policy location_tracks_ingest on bb_prospect.location_tracks for all to bb_prospect_ingest using (true) with check (true);
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname='bb_prospect' and tablename <> 'reps' loop
    execute format('create policy %I on bb_prospect.%I for select to bb_prospect_reader using (true)', t||'_reader', t);
  end loop;
end $$;
commit;
