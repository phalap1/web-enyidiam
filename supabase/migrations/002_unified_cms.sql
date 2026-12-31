-- Unified CMS upgrade: Cloudflare R2 dual-tier HD storage (1920px HD + 640px thumb),
-- full admin control over homepage bento/featured placement, deterministic migration slugs,
-- and zero-downtime staged cutover flags (`cms_primary`).
-- Safe to run right after 001_tributes.sql in the Supabase SQL Editor.

-- 1. Upgrade tributes table
alter table public.tributes
  add column if not exists slug text,
  add column if not exists thumb_path text,
  add column if not exists storage_backend text not null default 'r2' check (storage_backend in ('r2', 'supabase')),
  add column if not exists avatar_mode boolean not null default false;

create unique index if not exists tributes_slug_uidx
  on public.tributes (slug)
  where slug is not null;

-- 2. Upgrade site_media table (photos + videos)
alter table public.site_media
  add column if not exists slug text,
  add column if not exists thumb_path text,
  add column if not exists hd_path text,
  add column if not exists storage_backend text not null default 'r2' check (storage_backend in ('r2', 'supabase')),
  add column if not exists show_on_home boolean not null default false,
  add column if not exists width integer,
  add column if not exists height integer,
  add column if not exists updated_at timestamptz not null default now();

create unique index if not exists site_media_slug_uidx
  on public.site_media (slug)
  where slug is not null;

create index if not exists site_media_home_idx
  on public.site_media (kind, show_on_home, display_order asc, created_at desc)
  where status = 'approved';

drop trigger if exists site_media_set_updated_at on public.site_media;
create trigger site_media_set_updated_at
  before update on public.site_media
  for each row execute function public.set_updated_at();

-- 3. Staged cutover setting: starts false so static repo content renders until
-- `npm run migrate:cms -- --activate` (or the /admin console) flips each section live.
insert into public.site_settings (key, value)
values ('cms_primary', '{"photos": false, "tributes": false, "videos": false}'::jsonb)
on conflict (key) do nothing;

-- Allow anon callers to read both `submissions_live` and `cms_primary` flags
drop policy if exists "Read public settings" on public.site_settings;
create policy "Read public settings"
  on public.site_settings
  for select
  to anon, authenticated
  using (key in ('submissions_live', 'cms_primary'));

-- Raise fallback Supabase bucket ceiling to 1.5 MB for crisp 1920px WebP HD photos
-- (Cloudflare R2 is primary when MEDIA_BUCKET is bound; Supabase bucket remains a clean fallback).
update storage.buckets
set file_size_limit = 1572864
where id = 'tribute-media';
