-- Rollback 004. Empty the bucket first (Storage API) if it holds objects.
drop policy if exists "bb_field_media rep read"   on storage.objects;
drop policy if exists "bb_field_media rep insert" on storage.objects;
drop policy if exists "bb_field_media rep delete" on storage.objects;
delete from storage.buckets where id = 'bb-field-media';
