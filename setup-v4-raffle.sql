-- OzTeen raffle: win a free month of garden maintenance (entries close 31 Jan 2027, drawn 1 Feb 2027)
-- Run once in Supabase -> SQL Editor. Safe to run again.
-- The public website (ozteen.com) can only ADD an entry. It can't read, change or delete any.
-- Only owners can see the list, in the crew site's Raffle page.

create table if not exists public.raffle_entries (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  raffle      text not null default 'garden-month-feb-2027',
  name        text not null,
  phone       text not null,
  email       text not null,
  suburb      text not null,
  how_often   text,
  consent     boolean not null default false,
  source      text,
  winner      boolean not null default false,
  drawn_at    timestamptz,
  contacted   boolean not null default false,
  notes       text,
  constraint raffle_name_ok    check (char_length(btrim(name)) between 2 and 80),
  constraint raffle_phone_ok   check (phone ~ '^[0-9 +()-]{8,20}$' and char_length(regexp_replace(phone, '\D', '', 'g')) between 8 and 12),
  constraint raffle_email_ok   check (char_length(email) <= 120 and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  constraint raffle_suburb_ok  check (char_length(btrim(suburb)) between 2 and 40),
  constraint raffle_often_ok   check (how_often is null or how_often in ('Weekly', 'Fortnightly', 'Monthly', 'Not sure yet')),
  constraint raffle_source_ok  check (source is null or char_length(source) <= 40),
  constraint raffle_consent_ok check (consent),
  constraint raffle_notes_ok   check (notes is null or char_length(notes) <= 2000)
);

-- One entry per person (same email or same phone number can't enter twice)
create unique index if not exists raffle_one_email on public.raffle_entries (raffle, lower(btrim(email)));
create unique index if not exists raffle_one_phone on public.raffle_entries (raffle, regexp_replace(phone, '\D', '', 'g'));

alter table public.raffle_entries enable row level security;

-- Website visitors: may only insert these columns, and nothing else at all
revoke all on public.raffle_entries from anon;
grant insert (name, phone, email, suburb, how_often, consent, source) on public.raffle_entries to anon;
grant select, insert, update, delete on public.raffle_entries to authenticated;

drop policy if exists raffle_public_enter on public.raffle_entries;
create policy raffle_public_enter on public.raffle_entries for insert to anon
  with check (
    raffle = 'garden-month-feb-2027'
    and now() < timestamptz '2027-02-01 00:00:00+11'
    and not winner and not contacted and drawn_at is null and notes is null
  );

-- Owners: full access. Crew accounts see nothing.
drop policy if exists raffle_owners on public.raffle_entries;
create policy raffle_owners on public.raffle_entries for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- Random draw, owners only, from 1 Feb 2027. Running it again draws another entry (a redraw).
create or replace function public.draw_raffle_winner(p_raffle text default 'garden-month-feb-2027')
returns setof public.raffle_entries
language plpgsql security definer set search_path = public as $$
declare w bigint;
begin
  if not public.is_owner() then raise exception 'Only owners can draw the raffle'; end if;
  if now() < timestamptz '2027-02-01 00:00:00+11' then raise exception 'The draw opens on 1 February 2027'; end if;
  select id into w from raffle_entries where raffle = p_raffle and not winner order by random() limit 1;
  if w is null then raise exception 'No entries left to draw'; end if;
  update raffle_entries set winner = true, drawn_at = now() where id = w;
  return query select * from raffle_entries where id = w;
end $$;
revoke all on function public.draw_raffle_winner(text) from public, anon;
grant execute on function public.draw_raffle_winner(text) to authenticated;

-- Check: should say raffle_ready = true
select to_regclass('public.raffle_entries') is not null as raffle_ready,
       (select count(*) from public.raffle_entries) as entries_so_far;
