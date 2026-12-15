-- 001_bb_prospect_baseline: BuildBridge prospect tracker, clean baseline schema.
-- Single-owner: every table is readable/writable only by a signed-in user linked to a bb_prospect.reps row.
begin;
set local check_function_bodies = off;
create schema if not exists bb_prospect;


CREATE OR REPLACE FUNCTION bb_prospect.entity_split_valid(s jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select s is null or (
    jsonb_typeof(s) = 'object'
    and jsonb_typeof(s -> 'partner') = 'number'
    and jsonb_typeof(s -> 'buildbridge') = 'number'
    and (s ->> 'partner')::numeric between 0 and 100
    and (s ->> 'buildbridge')::numeric between 0 and 100
    and (s ->> 'partner')::numeric + (s ->> 'buildbridge')::numeric = 100
  )
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.haversine_mi(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
 RETURNS double precision
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select 2 * 3958.8 * asin(sqrt(
    sin(radians(lat2 - lat1) / 2) ^ 2 +
    cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lng2 - lng1) / 2) ^ 2));
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.current_rep_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'bb_prospect', 'public'
AS $function$
  select id from bb_prospect.reps where auth_user_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.current_rep_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'bb_prospect', 'public'
AS $function$
  select role from bb_prospect.reps where auth_user_id = auth.uid()
$function$;

create table bb_prospect.ai_notes (
  id uuid default gen_random_uuid() not null,
  record_id text not null,
  record_name text,
  question text not null,
  note text not null,
  session_id text,
  web_searches jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create table bb_prospect.app_config (
  id int4 default 1 not null,
  rxl_start_choice text,
  rxl_end_choice text,
  rxl_home_addr text,
  rxl_work_addr text,
  updated_at timestamptz default now(),
  fill_near_count int4 default 8 not null,
  fill_near_radius int4 default 3 not null,
  mailchimp_sync_enabled bool default false not null,
  auto_queue_enabled bool default true not null,
  auto_queue_n int4 default 40 not null,
  auto_queue_route text default 'R1'::text not null,
  auto_queue_km float8 default 5.0 not null,
  auto_queue_skip_until date,
  auto_queue_rep_id uuid default '00000000-0000-4000-a000-000000000001'::uuid not null,
  rep_features text[] default '{}'::text[] not null
);

create table bb_prospect.blocklist (
  name text not null
);

create table bb_prospect.canvass_stops (
  id text not null,
  name text not null,
  address text default ''::text,
  city text default ''::text,
  state text default ''::text,
  zip text default ''::text,
  phone text default ''::text,
  email text default ''::text,
  website text default ''::text,
  status text default 'pending'::text,
  date text default ''::text,
  priority int4 default 0,
  notes text default ''::text,
  notes_log jsonb default '[]'::jsonb,
  history jsonb default '[]'::jsonb,
  follow_up_date text default ''::text,
  from_db_id text default ''::text,
  converted_lead_id text default ''::text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  lat float8 default 0,
  lng float8 default 0,
  rep_id uuid default COALESCE(bb_prospect.current_rep_id(), '00000000-0000-4000-a000-000000000001'::uuid) not null,
  is_square_opportunity bool default false not null,
  decision_maker text default ''::text not null,
  place_id text default ''::text not null,
  terminals int4,
  handhelds int4,
  kds_screens int4,
  entity_split jsonb
);

create table bb_prospect.day_logs (
  id uuid default gen_random_uuid() not null,
  date text not null,
  stops_visited int4 default 0,
  conversions int4 default 0,
  no_answers int4 default 0,
  not_interested int4 default 0,
  come_back int4 default 0,
  notes text default ''::text,
  created_at timestamptz default now(),
  rep_id uuid default COALESCE(bb_prospect.current_rep_id(), '00000000-0000-4000-a000-000000000001'::uuid) not null
);

create table bb_prospect.db_records (
  id text not null,
  business_name text not null,
  address text default ''::text,
  city text default ''::text,
  zip text default ''::text,
  area text default ''::text,
  website text default ''::text,
  type text default ''::text,
  rating numeric default 0,
  reviews int4 default 0,
  score int4 default 0,
  priority text default 'Cold'::text,
  status text default 'unworked'::text,
  day_assigned text default ''::text,
  notes text default ''::text,
  menu_link text default ''::text,
  cooldown_date text default ''::text,
  dropped_count int4 default 0,
  tags jsonb default '[]'::jsonb,
  lat float8 default 0,
  lng float8 default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  metadata jsonb default '{}'::jsonb,
  list_ids text[] default '{}'::text[],
  inactive bool default false not null,
  ai_score int4,
  ai_rationale text,
  ai_tier text,
  scraped_contact_name text default ''::text not null,
  verified_contact_name text default ''::text not null,
  scraped_contact_title text default ''::text not null,
  verified_contact_title text default ''::text not null,
  scraped_email text default ''::text not null,
  verified_email text default ''::text not null,
  scraped_phone text default ''::text not null,
  verified_phone text default ''::text not null,
  current_pos text default ''::text not null,
  contract_expires_date text default ''::text not null,
  referral_source text default ''::text not null
);

create table bb_prospect.field_media (
  id uuid not null,
  rep_id uuid not null,
  kind text not null,
  storage_path text not null,
  mime text not null,
  bytes int4,
  duration_ms int4,
  captured_at timestamptz not null,
  lat float8,
  lng float8,
  accuracy_m float4,
  stop_id text,
  lead_id text,
  status text default 'uploaded'::text not null,
  transcript text,
  stt_engine text,
  error text,
  attempts int4 default 0 not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  entity_split jsonb
);

create table bb_prospect.follow_ups (
  id text not null,
  db_record_id text not null,
  lead_id text,
  canvass_stop_id text,
  type text not null,
  date text not null,
  note text default ''::text not null,
  completed bool default false not null,
  completed_at timestamptz,
  aging_warned_at timestamptz,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

create table bb_prospect.job_runs (
  id uuid default gen_random_uuid() not null,
  job_name text not null,
  ran_at timestamptz default now() not null,
  status text not null,
  candidates_considered int4 default 0 not null,
  rows_queued int4 default 0 not null,
  list_id text,
  error text,
  params jsonb default '{}'::jsonb not null,
  triggered_by text default 'cron'::text not null
);

create table bb_prospect.leads (
  id text not null,
  name text not null,
  contact text default ''::text,
  phone text default ''::text,
  email text default ''::text,
  address text default ''::text,
  city text default ''::text,
  state text default ''::text,
  zip text default ''::text,
  type text default ''::text,
  stations int4 default 0,
  value numeric default 0,
  monthly_recurring numeric default 0,
  source text default ''::text,
  priority text default 'Medium'::text,
  stage text default 'New'::text,
  notes text default ''::text,
  current_pos text default ''::text,
  website text default ''::text,
  menu_link text default ''::text,
  owner text default ''::text,
  follow_up_date text default ''::text,
  last_contact text default ''::text,
  lost_reason text default ''::text,
  referred_by text default ''::text,
  tags jsonb default '[]'::jsonb,
  activities jsonb default '[]'::jsonb,
  follow_ups jsonb default '[]'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  handhelds int4,
  kds_screens int4,
  entity_split jsonb
);

create table bb_prospect.lists (
  id text not null,
  name text not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table bb_prospect.location_tracks (
  date date not null,
  points jsonb default '[]'::jsonb,
  miles numeric default 0,
  updated_at timestamptz default now(),
  rep_id uuid default '00000000-0000-4000-a000-000000000001'::uuid not null
);

create table bb_prospect.mailchimp_sync_queue (
  id uuid default gen_random_uuid() not null,
  prospect_id uuid not null,
  prospect_source text not null,
  email text not null,
  first_name text,
  last_name text,
  business_name text,
  phone text,
  campaign_tag text not null,
  status text default 'pending'::text not null,
  attempt_count int4 default 0 not null,
  last_error text,
  mailchimp_member_id text,
  created_at timestamptz default now() not null,
  synced_at timestamptz,
  updated_at timestamptz default now() not null
);

create table bb_prospect.os_tasks (
  task_id text not null,
  city text,
  state text,
  zips jsonb,
  query_count int4,
  status text,
  result_data jsonb,
  record_count int4,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table bb_prospect.plaud_drafts (
  id uuid default gen_random_uuid() not null,
  source_recording_id text not null,
  recording_name text,
  recorded_at timestamptz,
  extraction jsonb not null,
  status text default 'pending'::text not null,
  rep_id uuid,
  created_at timestamptz default now() not null,
  resolved_at timestamptz
);

create table bb_prospect.raw_scrapes (
  id bigint generated by default as identity,
  task_id text,
  place_id text,
  payload jsonb,
  created_at timestamptz default now()
);

create table bb_prospect.reps (
  id uuid default gen_random_uuid() not null,
  name text not null,
  initials text not null,
  created_at timestamptz default now(),
  auth_user_id uuid,
  email text,
  role text default 'rep'::text not null
);

create table bb_prospect.route_corridor (
  route_id text not null,
  cell_lat float8 not null,
  cell_lng float8 not null
);

create table bb_prospect.usage_events (
  id uuid default gen_random_uuid() not null,
  rep_id uuid,
  event text not null,
  name text not null,
  meta jsonb,
  created_at timestamptz default now() not null
);

alter table bb_prospect.field_media add constraint field_media_kind_check CHECK ((kind = ANY (ARRAY['voice'::text, 'photo'::text])));

alter table bb_prospect.field_media add constraint field_media_status_check CHECK ((status = ANY (ARRAY['uploaded'::text, 'transcribing'::text, 'transcribed'::text, 'error'::text, 'applied'::text])));

alter table bb_prospect.field_media add constraint field_media_pkey PRIMARY KEY (id);

alter table bb_prospect.field_media add constraint field_media_storage_path_key UNIQUE (storage_path);

alter table bb_prospect.canvass_stops add constraint canvass_stops_terminals_check CHECK (((terminals IS NULL) OR (terminals >= 0)));

alter table bb_prospect.canvass_stops add constraint canvass_stops_handhelds_check CHECK (((handhelds IS NULL) OR (handhelds >= 0)));

alter table bb_prospect.canvass_stops add constraint canvass_stops_kds_screens_check CHECK (((kds_screens IS NULL) OR (kds_screens >= 0)));

alter table bb_prospect.leads add constraint leads_handhelds_check CHECK (((handhelds IS NULL) OR (handhelds >= 0)));

alter table bb_prospect.day_logs add constraint day_logs_pkey PRIMARY KEY (id);

alter table bb_prospect.blocklist add constraint blocklist_pkey PRIMARY KEY (name);

alter table bb_prospect.db_records add constraint db_records_pkey PRIMARY KEY (id);

alter table bb_prospect.canvass_stops add constraint canvass_stops_pkey PRIMARY KEY (id);

alter table bb_prospect.leads add constraint leads_pkey PRIMARY KEY (id);

alter table bb_prospect.raw_scrapes add constraint raw_scrapes_pkey PRIMARY KEY (id);

alter table bb_prospect.location_tracks add constraint location_tracks_pkey PRIMARY KEY (date);

alter table bb_prospect.os_tasks add constraint os_tasks_pkey PRIMARY KEY (task_id);

alter table bb_prospect.app_config add constraint app_config_id_check CHECK ((id = 1));

alter table bb_prospect.app_config add constraint app_config_pkey PRIMARY KEY (id);

alter table bb_prospect.lists add constraint lists_pkey PRIMARY KEY (id);

alter table bb_prospect.ai_notes add constraint ai_notes_pkey PRIMARY KEY (id);

alter table bb_prospect.mailchimp_sync_queue add constraint mailchimp_sync_queue_prospect_source_check CHECK ((prospect_source = ANY (ARRAY['leads'::text, 'db_records'::text, 'canvass_stops'::text])));

alter table bb_prospect.mailchimp_sync_queue add constraint mailchimp_sync_queue_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'synced'::text, 'failed'::text, 'skipped'::text])));

alter table bb_prospect.mailchimp_sync_queue add constraint mailchimp_sync_queue_pkey PRIMARY KEY (id);

alter table bb_prospect.reps add constraint reps_initials_check CHECK (((char_length(initials) >= 1) AND (char_length(initials) <= 3)));

alter table bb_prospect.reps add constraint reps_pkey PRIMARY KEY (id);

alter table bb_prospect.follow_ups add constraint follow_ups_pkey PRIMARY KEY (id);

alter table bb_prospect.job_runs add constraint job_runs_pkey PRIMARY KEY (id);

alter table bb_prospect.leads add constraint leads_kds_screens_check CHECK (((kds_screens IS NULL) OR (kds_screens >= 0)));

alter table bb_prospect.reps add constraint reps_auth_user_id_key UNIQUE (auth_user_id);

alter table bb_prospect.usage_events add constraint usage_events_event_check CHECK ((event = ANY (ARRAY['tab'::text, 'action'::text])));

alter table bb_prospect.usage_events add constraint usage_events_pkey PRIMARY KEY (id);

alter table bb_prospect.plaud_drafts add constraint plaud_drafts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'resolved'::text, 'dismissed'::text])));

alter table bb_prospect.plaud_drafts add constraint plaud_drafts_pkey PRIMARY KEY (id);

alter table bb_prospect.plaud_drafts add constraint plaud_drafts_source_recording_id_key UNIQUE (source_recording_id);

alter table bb_prospect.reps add constraint reps_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'rep'::text])));

alter table bb_prospect.leads add constraint leads_entity_split_valid CHECK (bb_prospect.entity_split_valid(entity_split));

alter table bb_prospect.canvass_stops add constraint canvass_stops_entity_split_valid CHECK (bb_prospect.entity_split_valid(entity_split));

alter table bb_prospect.field_media add constraint field_media_entity_split_valid CHECK (bb_prospect.entity_split_valid(entity_split));

alter table bb_prospect.route_corridor add constraint route_corridor_pkey PRIMARY KEY (route_id, cell_lat, cell_lng);

alter table bb_prospect.field_media add constraint field_media_rep_id_fkey FOREIGN KEY (rep_id) REFERENCES bb_prospect.reps(id);

alter table bb_prospect.canvass_stops add constraint canvass_stops_rep_id_fkey FOREIGN KEY (rep_id) REFERENCES bb_prospect.reps(id);

alter table bb_prospect.day_logs add constraint day_logs_rep_id_fkey FOREIGN KEY (rep_id) REFERENCES bb_prospect.reps(id);

alter table bb_prospect.reps add constraint reps_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) on delete set null;

alter table bb_prospect.location_tracks add constraint location_tracks_rep_id_fkey FOREIGN KEY (rep_id) REFERENCES bb_prospect.reps(id);

CREATE INDEX idx_sync_queue_status_pending ON bb_prospect.mailchimp_sync_queue USING btree (status) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));

CREATE INDEX idx_sync_queue_prospect ON bb_prospect.mailchimp_sync_queue USING btree (prospect_id);

CREATE UNIQUE INDEX idx_sync_queue_dedupe ON bb_prospect.mailchimp_sync_queue USING btree (prospect_id, campaign_tag);

CREATE INDEX idx_canvass_stops_from_db_id ON bb_prospect.canvass_stops USING btree (from_db_id);

CREATE INDEX idx_canvass_stops_rep_id ON bb_prospect.canvass_stops USING btree (rep_id);

CREATE INDEX idx_day_logs_rep_id ON bb_prospect.day_logs USING btree (rep_id);




CREATE INDEX location_tracks_rep_idx ON bb_prospect.location_tracks USING btree (rep_id);

CREATE INDEX idx_db_records_list_ids ON bb_prospect.db_records USING gin (list_ids);

CREATE INDEX idx_db_records_active ON bb_prospect.db_records USING btree (id) WHERE (inactive = false);

CREATE INDEX idx_ai_notes_record_id ON bb_prospect.ai_notes USING btree (record_id, created_at DESC);

CREATE INDEX job_runs_name_ran_at_idx ON bb_prospect.job_runs USING btree (job_name, ran_at DESC);

CREATE INDEX idx_usage_events_created ON bb_prospect.usage_events USING btree (created_at);

CREATE INDEX idx_usage_events_name ON bb_prospect.usage_events USING btree (event, name);

CREATE INDEX idx_plaud_drafts_status ON bb_prospect.plaud_drafts USING btree (status, recorded_at);

CREATE INDEX reps_auth_user_id_idx ON bb_prospect.reps USING btree (auth_user_id);

CREATE INDEX field_media_stop_idx ON bb_prospect.field_media USING btree (stop_id) WHERE (stop_id IS NOT NULL);

CREATE INDEX field_media_lead_idx ON bb_prospect.field_media USING btree (lead_id) WHERE (lead_id IS NOT NULL);

CREATE INDEX field_media_status_idx ON bb_prospect.field_media USING btree (kind, status);

CREATE OR REPLACE FUNCTION bb_prospect.append_location_points(p_date date, p_points jsonb)
 RETURNS bb_prospect.location_tracks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'bb_prospect', 'public'
AS $function$
declare v_row bb_prospect.location_tracks; v_existing jsonb; v_merged jsonb;
begin
  insert into bb_prospect.location_tracks (date, points, miles, updated_at)
    values (p_date, '[]'::jsonb, 0, now()) on conflict (date) do nothing;
  select coalesce(points, '[]'::jsonb) into v_existing
    from bb_prospect.location_tracks where date = p_date for update;
  select v_existing || coalesce(jsonb_agg(elem), '[]'::jsonb) into v_merged
    from jsonb_array_elements(coalesce(p_points, '[]'::jsonb)) elem
    where not exists (select 1 from jsonb_array_elements(v_existing) ex
                      where ex->>'ts' = elem->>'ts');
  update bb_prospect.location_tracks
    set points = v_merged, miles = bb_prospect.compute_track_miles(v_merged),
        updated_at = now()
    where date = p_date returning * into v_row;
  return v_row;
end; $function$;

CREATE OR REPLACE FUNCTION bb_prospect.auto_queue_candidate_count(p_route text DEFAULT 'R1'::text, p_km double precision DEFAULT 5.0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with e as (select * from bb_prospect.auto_queue_eligible(p_route, p_km)),
       c as (select cell, count(*) n, avg(coalesce(ai_score, 0)) s from e group by cell)
  select jsonb_build_object(
    'route',        p_route,
    'km',           p_km,
    'eligible',     (select count(*) from e),
    'with_score',   (select count(*) from e where ai_score is not null),
    'cells',        (select count(*) from c),
    'densest_cell', (select cell from c order by n desc, s desc limit 1),
    'densest_n',    coalesce((select max(n) from c), 0)
  );
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.auto_queue_eligible(p_route text DEFAULT 'R1'::text, p_km double precision DEFAULT 5.0)
 RETURNS TABLE(id text, business_name text, lat double precision, lng double precision, ai_score integer, km double precision, cell text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select d.id,
         d.business_name,
         d.lat,
         d.lng,
         d.ai_score,
         bb_prospect.km_to_route(d.lat, d.lng, p_route) as km,
         -- ~2 km cluster key: 0.018 deg lat x 0.021 deg lng at this latitude.
         -- A week's list should be one drivable neighbourhood, not N scattered pins.
         (floor(d.lat / 0.018)::text || ':' || floor(d.lng / 0.021)::text) as cell
  from bb_prospect.db_records d
  where d.status = 'unworked'
    and coalesce(d.inactive, false) = false
    and d.lat is not null and d.lng is not null
    and d.lat <> 0 and d.lng <> 0
    -- THE EMPTY-STRING TRAP (see header). nullif(trim(x),'') on EACH column first.
    and coalesce(
          nullif(trim(coalesce(d.verified_phone, '')), ''),
          nullif(trim(coalesce(d.scraped_phone,  '')), ''),
          nullif(trim(coalesce(d.verified_email, '')), ''),
          nullif(trim(coalesce(d.scraped_email,  '')), '')
        ) is not null
    -- worked-and-rejected twice = retired, do not re-serve
    and coalesce(d.dropped_count, 0) < 2
    -- cooldown_date is the SAME trap: text NOT NULL DEFAULT '', never NULL
    and (nullif(trim(coalesce(d.cooldown_date, '')), '') is null
         or d.cooldown_date < to_char(now(), 'YYYY-MM-DD'))
    -- already queued / worked: never double-queue a prospect
    and not exists (
      select 1 from bb_prospect.canvass_stops c where c.from_db_id = d.id
    )
    -- blocklisted (chains the owner does not call on). Matches the app's
    -- own substring semantics in src/data/aiRanking.ts + src/types/prospect.ts.
    and not exists (
      select 1 from bb_prospect.blocklist b
      where nullif(trim(b.name), '') is not null
        and d.business_name ilike '%' || trim(b.name) || '%'
    )
    and bb_prospect.km_to_route(d.lat, d.lng, p_route) <= p_km;
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.build_weekly_canvass_list(p_n integer DEFAULT NULL::integer, p_route text DEFAULT NULL::text, p_km double precision DEFAULT NULL::double precision, p_triggered_by text DEFAULT 'cron'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cfg        record;
  v_n          integer;
  v_route      text;
  v_km         double precision;
  v_rep        uuid;
  v_list_id    text := gen_random_uuid()::text;
  v_cell       text;
  v_considered integer := 0;
  v_count      integer := 0;
  v_params     jsonb;
  v_manual     boolean := (p_triggered_by = 'manual');
begin
  select * into v_cfg from bb_prospect.app_config where id = 1;

  v_n     := coalesce(p_n,     v_cfg.auto_queue_n,     40);
  v_route := coalesce(p_route, v_cfg.auto_queue_route, 'R1');
  v_km    := coalesce(p_km,    v_cfg.auto_queue_km,    5.0);
  v_rep   := coalesce(v_cfg.auto_queue_rep_id,
                      '00000000-0000-4000-a000-000000000001'::uuid);
  v_params := jsonb_build_object('n', v_n, 'route', v_route, 'km', v_km);

  -- the owner's kill switch. Still writes a job_runs row: "deliberately off" must be
  -- distinguishable from "dead", and both from "never ran".
  if not v_manual and coalesce(v_cfg.auto_queue_enabled, true) = false then
    insert into bb_prospect.job_runs (job_name, status, params, triggered_by)
    values ('weekly_canvass_queue', 'disabled', v_params, p_triggered_by);
    return jsonb_build_object('status', 'disabled');
  end if;

  -- the owner's "not this week" override. Manual builds ignore it on purpose.
  if not v_manual and v_cfg.auto_queue_skip_until is not null
     and v_cfg.auto_queue_skip_until >= current_date then
    insert into bb_prospect.job_runs (job_name, status, params, triggered_by)
    values ('weekly_canvass_queue', 'skipped',
            v_params || jsonb_build_object('skip_until', v_cfg.auto_queue_skip_until),
            p_triggered_by);
    return jsonb_build_object('status', 'skipped',
                              'skip_until', v_cfg.auto_queue_skip_until);
  end if;

  -- Inner block so the exception handler's INSERT survives: if we re-raised, the
  -- failure row would roll back with the transaction and the failure would be
  -- silent again — the exact §8 failure this table exists to prevent.
  begin
    create temp table _elig on commit drop as
      select * from bb_prospect.auto_queue_eligible(v_route, v_km);

    select count(*) into v_considered from pg_temp._elig;

    -- Densest eligible ~2 km cell. Prefer a cell that can fill the whole list;
    -- otherwise require a sane floor before letting avg(ai_score) decide, so a
    -- 3-prospect cell with two great scores cannot beat a 39-prospect cell.
    select e.cell into v_cell
    from pg_temp._elig e
    group by e.cell
    order by (count(*) >= v_n) desc,
             (count(*) >= greatest(v_n / 4, 5)) desc,
             avg(coalesce(e.ai_score, 0)) desc,
             count(*) desc
    limit 1;

    if v_cell is null then
      -- "ran and found nothing" must be loud, not an early return into the void.
      insert into bb_prospect.job_runs
        (job_name, status, candidates_considered, params, triggered_by)
      values ('weekly_canvass_queue', 'empty', v_considered, v_params, p_triggered_by);

      insert into bb_prospect.usage_events (rep_id, event, name, meta)
      values (v_rep, 'action', 'auto_queue_empty',
              v_params || jsonb_build_object('considered', v_considered));

      return jsonb_build_object('status', 'empty', 'considered', v_considered);
    end if;

    insert into bb_prospect.lists (id, name, created_at, updated_at)
    values (v_list_id,
            'Auto ' || v_route || ' — ' || to_char(now(), 'YYYY-MM-DD'),
            now(), now());

    with picked as (
      select e.id from pg_temp._elig e
      where e.cell = v_cell
      order by e.ai_score desc nulls last, e.business_name
      limit v_n
    )
    update bb_prospect.db_records d
       set list_ids   = array_append(coalesce(d.list_ids, '{}'::text[]), v_list_id),
           status     = 'in_canvass',
           updated_at = now()
      from picked p
     where d.id = p.id;

    get diagnostics v_count = row_count;

    -- Materialise the stops so the field UI has something to open on Monday.
    insert into bb_prospect.canvass_stops
      (id, from_db_id, name, address, city, state, zip, phone, email, website,
       lat, lng, status, date, priority, rep_id, created_at, updated_at)
    select gen_random_uuid()::text, d.id, d.business_name,
           coalesce(d.address, ''), coalesce(d.city, ''), 'SC', coalesce(d.zip, ''),
           coalesce(nullif(trim(coalesce(d.verified_phone, '')), ''),
                    nullif(trim(coalesce(d.scraped_phone,  '')), ''), ''),
           coalesce(nullif(trim(coalesce(d.verified_email, '')), ''),
                    nullif(trim(coalesce(d.scraped_email,  '')), ''), ''),
           coalesce(d.website, ''), d.lat, d.lng,
           'not_visited', to_char(now(), 'YYYY-MM-DD'),
           coalesce(d.ai_score, 0), v_rep, now(), now()
    from bb_prospect.db_records d
    where v_list_id = any(d.list_ids);

    insert into bb_prospect.job_runs
      (job_name, status, candidates_considered, rows_queued, list_id, params, triggered_by)
    values ('weekly_canvass_queue', 'built', v_considered, v_count, v_list_id,
            v_params || jsonb_build_object('cell', v_cell), p_triggered_by);

    insert into bb_prospect.usage_events (rep_id, event, name, meta)
    values (v_rep, 'action', 'auto_queue_built',
            v_params || jsonb_build_object('list_id', v_list_id, 'cell', v_cell,
                                           'queued', v_count,
                                           'considered', v_considered));

    return jsonb_build_object('status', 'built', 'list_id', v_list_id,
                              'cell', v_cell, 'queued', v_count,
                              'considered', v_considered);
  exception when others then
    -- Record and RETURN. Re-raising would roll this row back and the failure
    -- would be invisible (cron.job_run_details is not user-visible).
    -- Capture the error text ONCE, up front: sqlstate/sqlerrm are only meaningful
    -- for the exception currently being handled, and the nested block below can
    -- raise its own.
    declare
      v_err text := sqlstate || ': ' || sqlerrm;
    begin
      insert into bb_prospect.job_runs
        (job_name, status, candidates_considered, params, error, triggered_by)
      values ('weekly_canvass_queue', 'failed', v_considered, v_params,
              v_err, p_triggered_by);

      -- Telemetry is BEST-EFFORT and must never eat the ledger row above.
      -- (A telemetry insert that violated usage_events_event_check once aborted the handler and
      -- rolled back the job_runs 'failed' row with it, reproducing the silent failure this
      -- table exists to prevent.)
      begin
        insert into bb_prospect.usage_events (rep_id, event, name, meta)
        values (v_rep, 'action', 'auto_queue_failed',
                v_params || jsonb_build_object('error', v_err));
      exception when others then
        null;
      end;

      return jsonb_build_object('status', 'failed', 'error', v_err);
    end;
  end;
end $function$;

CREATE OR REPLACE FUNCTION bb_prospect.canvass_stops_shared_rows()
 RETURNS TABLE(id text, name text, address text, city text, lat double precision, lng double precision, status text, date text, rep_id uuid, rep_initials text, follow_up_date text, decision_maker text, from_db_id text, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'bb_prospect', 'public'
AS $function$
  select
    cs.id, cs.name, cs.address, cs.city, cs.lat, cs.lng, cs.status, cs.date,
    cs.rep_id, r.initials as rep_initials, cs.follow_up_date, cs.decision_maker,
    cs.from_db_id, cs.updated_at
  from bb_prospect.canvass_stops cs
  left join bb_prospect.reps r on r.id = cs.rep_id
  where bb_prospect.current_rep_role() in ('rep', 'owner');
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.compute_track_miles(p_points jsonb)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  with pts as (
    select
      (elem->>'lat')::double precision as lat,
      (elem->>'lng')::double precision as lng,
      elem->>'ts'                      as ts
    from jsonb_array_elements(coalesce(p_points, '[]'::jsonb)) elem
    where coalesce((elem->>'hb')::boolean, false) = false
  ),
  seq as (
    select
      lat, lng,
      lag(lat) over (order by ts) as plat,
      lag(lng) over (order by ts) as plng
    from pts
  )
  select coalesce(sum(
    case when plat is null then 0
         else bb_prospect.haversine_mi(plat, plng, lat, lng) end
  ), 0)::numeric
  from seq;
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.km_to_route(p_lat double precision, p_lng double precision, p_route text DEFAULT 'R1'::text)
 RETURNS double precision
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select min(
    2 * 6371.0088 * asin(sqrt(
      power(sin(radians(c.cell_lat - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(c.cell_lat)) *
      power(sin(radians(c.cell_lng - p_lng) / 2), 2)
    ))
  )
  from bb_prospect.route_corridor c
  where c.route_id = p_route
    -- bbox prefilter (~10 km) so this stays an index-friendly range scan
    and c.cell_lat between p_lat - 0.09 and p_lat + 0.09
    and c.cell_lng between p_lng - 0.11 and p_lng + 0.11;
$function$;

CREATE OR REPLACE FUNCTION bb_prospect.set_auto_queue_skip(p_until date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update bb_prospect.app_config
     set auto_queue_skip_until = p_until,
         updated_at = now()
   where id = 1;
  return jsonb_build_object('skip_until', p_until);
end $function$;

create view bb_prospect.canvass_stops_shared with (security_invoker=on) as SELECT id,
    name,
    address,
    city,
    lat,
    lng,
    status,
    date,
    rep_id,
    rep_initials,
    follow_up_date,
    decision_maker,
    from_db_id,
    updated_at
   FROM bb_prospect.canvass_stops_shared_rows() canvass_stops_shared_rows(id, name, address, city, lat, lng, status, date, rep_id, rep_initials, follow_up_date, decision_maker, from_db_id, updated_at);

create view bb_prospect.v_auto_queue_health with (security_invoker=on) as WITH runs AS (
         SELECT job_runs.id,
            job_runs.job_name,
            job_runs.ran_at,
            job_runs.status,
            job_runs.candidates_considered,
            job_runs.rows_queued,
            job_runs.list_id,
            job_runs.error,
            job_runs.params,
            job_runs.triggered_by
           FROM bb_prospect.job_runs
          WHERE (job_runs.job_name = 'weekly_canvass_queue'::text)
        ), last_run AS (
         SELECT runs.id,
            runs.job_name,
            runs.ran_at,
            runs.status,
            runs.candidates_considered,
            runs.rows_queued,
            runs.list_id,
            runs.error,
            runs.params,
            runs.triggered_by
           FROM runs
          ORDER BY runs.ran_at DESC
         LIMIT 1
        ), last_built AS (
         SELECT runs.id,
            runs.job_name,
            runs.ran_at,
            runs.status,
            runs.candidates_considered,
            runs.rows_queued,
            runs.list_id,
            runs.error,
            runs.params,
            runs.triggered_by
           FROM runs
          WHERE (runs.status = 'built'::text)
          ORDER BY runs.ran_at DESC
         LIMIT 1
        )
 SELECT ( SELECT last_run.ran_at
           FROM last_run) AS last_run_at,
    ( SELECT last_run.status
           FROM last_run) AS last_run_status,
    ( SELECT last_run.error
           FROM last_run) AS last_run_error,
    ( SELECT last_run.candidates_considered
           FROM last_run) AS last_run_considered,
    ( SELECT last_built.ran_at
           FROM last_built) AS last_built_at,
    ( SELECT last_built.rows_queued
           FROM last_built) AS last_built_queued,
    ( SELECT last_built.list_id
           FROM last_built) AS last_built_list_id,
    ( SELECT count(*) AS count
           FROM runs) AS total_runs,
    (COALESCE(( SELECT last_run.ran_at
           FROM last_run), '-infinity'::timestamp with time zone) < (now() - '8 days'::interval)) AS is_stale;


-- BuildBridge pipeline: new, visited, fixes (handed over), interested, quoted, won, lost.
alter table bb_prospect.leads add column fixes text[] not null default '{}', add column quote_amount numeric;
alter table bb_prospect.canvass_stops add column fixes text[] not null default '{}';
alter table bb_prospect.leads add constraint leads_stage_bb check (stage is null or stage in ('new','visited','fixes','interested','quoted','won','lost'));
alter table bb_prospect.leads add constraint leads_fixes_max3 check (cardinality(fixes) <= 3);
alter table bb_prospect.canvass_stops add constraint stops_fixes_max3 check (cardinality(fixes) <= 3);

alter table bb_prospect.ai_notes enable row level security;

create policy ai_notes_rep_all on bb_prospect.ai_notes for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.app_config enable row level security;

create policy app_config_rep_all on bb_prospect.app_config for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.blocklist enable row level security;

create policy blocklist_rep_all on bb_prospect.blocklist for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.canvass_stops enable row level security;

create policy canvass_stops_rep_all on bb_prospect.canvass_stops for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.day_logs enable row level security;

create policy day_logs_rep_all on bb_prospect.day_logs for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.db_records enable row level security;

create policy db_records_rep_all on bb_prospect.db_records for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.field_media enable row level security;

create policy field_media_rep_all on bb_prospect.field_media for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.follow_ups enable row level security;

create policy follow_ups_rep_all on bb_prospect.follow_ups for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.job_runs enable row level security;

create policy job_runs_rep_all on bb_prospect.job_runs for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.leads enable row level security;

create policy leads_rep_all on bb_prospect.leads for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.lists enable row level security;

create policy lists_rep_all on bb_prospect.lists for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.location_tracks enable row level security;

create policy location_tracks_rep_all on bb_prospect.location_tracks for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.mailchimp_sync_queue enable row level security;

create policy mailchimp_sync_queue_rep_all on bb_prospect.mailchimp_sync_queue for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.os_tasks enable row level security;

create policy os_tasks_rep_all on bb_prospect.os_tasks for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.plaud_drafts enable row level security;

create policy plaud_drafts_rep_all on bb_prospect.plaud_drafts for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.raw_scrapes enable row level security;

create policy raw_scrapes_rep_all on bb_prospect.raw_scrapes for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.reps enable row level security;

create policy reps_select_self on bb_prospect.reps for select to authenticated using (auth_user_id = auth.uid() or bb_prospect.current_rep_id() is not null);

alter table bb_prospect.route_corridor enable row level security;

create policy route_corridor_rep_all on bb_prospect.route_corridor for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);

alter table bb_prospect.usage_events enable row level security;

create policy usage_events_rep_all on bb_prospect.usage_events for all to authenticated using (bb_prospect.current_rep_id() is not null) with check (bb_prospect.current_rep_id() is not null);


revoke all on schema bb_prospect from public, anon;
grant usage on schema bb_prospect to authenticated, service_role;
grant select, insert, update, delete on all tables in schema bb_prospect to authenticated;
revoke insert, update, delete on bb_prospect.reps from authenticated;
grant all on all tables in schema bb_prospect to service_role;
grant usage, select on all sequences in schema bb_prospect to authenticated, service_role;
revoke execute on all functions in schema bb_prospect from public, anon;
grant execute on all functions in schema bb_prospect to authenticated, service_role;
alter default privileges in schema bb_prospect revoke all on tables from anon;
alter publication supabase_realtime add table bb_prospect.leads, bb_prospect.canvass_stops, bb_prospect.db_records, bb_prospect.day_logs, bb_prospect.blocklist;
commit;
