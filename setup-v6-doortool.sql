-- OzTeen Door Tool: quote requests taken at the door, with photos. Safe to run again.
-- The person who took a request can read their own. Owners can read, finish and delete all.
create table if not exists public.door_quotes (
  id          uuid primary key,
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  address     text not null check (char_length(address) between 1 and 160),
  name        text not null check (char_length(name) between 1 and 80),
  phone       text not null default '' check (char_length(phone) <= 30),
  email       text not null default '' check (char_length(email) <= 120),
  details     jsonb not null default '{}'::jsonb check (pg_column_size(details) < 20000),
  photos      text[] not null default '{}',
  consent     boolean not null check (consent),
  done        boolean not null default false
);
alter table public.door_quotes enable row level security;
revoke all on public.door_quotes from anon;
grant select, insert, update, delete on public.door_quotes to authenticated;
drop policy if exists "door quotes read" on public.door_quotes;
create policy "door quotes read" on public.door_quotes for select to authenticated
  using (public.is_owner() or (public.is_active() and created_by = auth.uid()));
drop policy if exists "door quotes add" on public.door_quotes;
create policy "door quotes add" on public.door_quotes for insert to authenticated
  with check (public.is_active() and created_by = auth.uid());
drop policy if exists "door quotes owners change" on public.door_quotes;
create policy "door quotes owners change" on public.door_quotes for update to authenticated
  using (public.is_owner()) with check (public.is_owner());
drop policy if exists "door quotes owners remove" on public.door_quotes;
create policy "door quotes owners remove" on public.door_quotes for delete to authenticated using (public.is_owner());
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('door-photos','door-photos', false, 8388608, array['image/jpeg','image/png'])
on conflict (id) do nothing;
drop policy if exists "door photos add" on storage.objects;
create policy "door photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'door-photos' and public.is_active() and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "door photos read" on storage.objects;
create policy "door photos read" on storage.objects for select to authenticated
  using (bucket_id = 'door-photos' and (public.is_owner() or (public.is_active() and (storage.foldername(name))[1] = auth.uid()::text)));
drop policy if exists "door photos owners remove" on storage.objects;
create policy "door photos owners remove" on storage.objects for delete to authenticated
  using (bucket_id = 'door-photos' and public.is_owner());
select 'Door Tool is ready' as result;
