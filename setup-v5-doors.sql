-- OzTeen Door to Door: one pin per house. Run once in Supabase -> SQL Editor. Safe to run again.
-- Any active team member can see and add pins. You can change or remove your own; owners can change or remove all.
create table if not exists public.doors (
  id          uuid primary key default gen_random_uuid(),
  lat         double precision not null,
  lng         double precision not null,
  status      text not null check (status in ('no','maybe','quote')),
  address     text not null default '' check (char_length(address) <= 160),
  note        text not null default '' check (char_length(note) <= 500),
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint doors_northern_beaches check (lat between -33.85 and -33.55 and lng between 151.14 and 151.36)
);
alter table public.doors enable row level security;
revoke all on public.doors from anon;
grant select, insert, update, delete on public.doors to authenticated;
drop policy if exists "doors read" on public.doors;
create policy "doors read" on public.doors for select to authenticated using (public.is_active());
drop policy if exists "doors add" on public.doors;
create policy "doors add" on public.doors for insert to authenticated with check (public.is_active() and created_by = auth.uid());
drop policy if exists "doors change" on public.doors;
create policy "doors change" on public.doors for update to authenticated
  using (public.is_owner() or (public.is_active() and created_by = auth.uid()))
  with check (public.is_owner() or (public.is_active() and created_by = auth.uid()));
drop policy if exists "doors remove" on public.doors;
create policy "doors remove" on public.doors for delete to authenticated
  using (public.is_owner() or (public.is_active() and created_by = auth.uid()));
do $$ begin
  alter publication supabase_realtime add table public.doors;
exception when duplicate_object then null; end $$;
