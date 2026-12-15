-- 004: private Storage bucket for field photos + voice memos (bb_prospect.field_media rows
-- point at it). Additive: one bucket, three bb-prefixed policies on storage.objects scoped
-- to that bucket only. Touches no other bucket's policies or objects.
-- Rollback: 004_bb_prospect_field_media_bucket.rollback.sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bb-field-media', 'bb-field-media', false, 26214400,
  array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg', 'audio/wav',
        'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Paths are <rep_id>/<kind>/<media_id>.<ext>. Read = any rep; write/delete = own folder.
drop policy if exists "bb_field_media rep read"   on storage.objects;
drop policy if exists "bb_field_media rep insert" on storage.objects;
drop policy if exists "bb_field_media rep delete" on storage.objects;
create policy "bb_field_media rep read" on storage.objects
  for select to authenticated
  using (bucket_id = 'bb-field-media' and bb_prospect.current_rep_id() is not null);
create policy "bb_field_media rep insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'bb-field-media'
    and (storage.foldername(name))[1] = bb_prospect.current_rep_id()::text);
create policy "bb_field_media rep delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'bb-field-media'
    and (storage.foldername(name))[1] = bb_prospect.current_rep_id()::text);
