-- Memorial live tributes, private media storage, and admin controls
-- Run once in the Supabase SQL Editor (or via `supabase db push`).

create extension if not exists pgcrypto;

-- 1. Live tributes table
create table if not exists public.tributes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 120),
  relation text not null check (char_length(trim(relation)) between 2 and 80),
  location text check (location is null or char_length(trim(location)) <= 100),
  body text not null check (char_length(trim(body)) between 10 and 6000),
  pull_quote text check (pull_quote is null or char_length(trim(pull_quote)) <= 240),
  person_id text check (person_id is null or person_id ~ '^P[0-9]+$'),
  image_path text,
  image_alt text check (image_alt is null or char_length(trim(image_alt)) <= 220),
  image_caption text check (image_caption is null or char_length(trim(image_caption)) <= 220),
  extra_meta jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  featured boolean not null default false,
  display_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tributes_status_order_idx
  on public.tributes (status, display_order asc, created_at desc);

-- 2. Admin-managed live gallery photos (Mama Enyidia present) and YouTube video links
create table if not exists public.site_media (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('photo', 'video')),
  title text not null check (char_length(trim(title)) between 2 and 160),
  caption text check (caption is null or char_length(trim(caption)) <= 240),
  alt text check (alt is null or char_length(trim(alt)) <= 240),
  image_path text,
  youtube_id text check (youtube_id is null or youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  when_recorded text check (when_recorded is null or char_length(trim(when_recorded)) <= 80),
  extra_meta jsonb not null default '{}'::jsonb,
  status text not null default 'approved' check (status in ('pending', 'approved', 'rejected')),
  display_order integer not null default 100,
  created_at timestamptz not null default now()
);

create index if not exists site_media_kind_status_idx
  on public.site_media (kind, status, display_order asc, created_at desc);

-- 3. Site settings (admin controls whether the public live submission form is open)
create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.site_settings (key, value)
values ('submissions_live', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;

-- Keep updated_at current automatically
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tributes_set_updated_at on public.tributes;
create trigger tributes_set_updated_at
  before update on public.tributes
  for each row execute function public.set_updated_at();

drop trigger if exists site_settings_set_updated_at on public.site_settings;
create trigger site_settings_set_updated_at
  before update on public.site_settings
  for each row execute function public.set_updated_at();

-- 4. Row Level Security (strict zero-trust; writes & private signed URLs go through Pages Functions)
alter table public.tributes enable row level security;
alter table public.site_media enable row level security;
alter table public.site_settings enable row level security;

-- Public anon callers may read ONLY approved metadata (never pending/rejected rows)
drop policy if exists "Read approved tributes" on public.tributes;
create policy "Read approved tributes"
  on public.tributes
  for select
  to anon, authenticated
  using (status = 'approved');

drop policy if exists "Read approved site media" on public.site_media;
create policy "Read approved site media"
  on public.site_media
  for select
  to anon, authenticated
  using (status = 'approved');

drop policy if exists "Read public settings" on public.site_settings;
create policy "Read public settings"
  on public.site_settings
  for select
  to anon, authenticated
  using (key in ('submissions_live'));

-- No direct anon INSERT/UPDATE/DELETE policies are granted on tributes, site_media, or site_settings:
-- all submissions, moderation, and media uploads must pass server-side validation in Cloudflare Pages Functions
-- using SUPABASE_SERVICE_ROLE_KEY (which bypasses RLS safely on the server only).

-- 5. PRIVATE Storage bucket for tribute & gallery uploads (never public)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'tribute-media',
  'tribute-media',
  false,
  524288,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Explicitly block direct anon/authenticated access to private tribute-media objects;
-- objects are served strictly via short-lived server-generated signed URLs (createSignedUrls).
drop policy if exists "Deny direct client access to tribute-media" on storage.objects;
create policy "Deny direct client access to tribute-media"
  on storage.objects
  for all
  to anon, authenticated
  using (bucket_id <> 'tribute-media')
  with check (bucket_id <> 'tribute-media');
