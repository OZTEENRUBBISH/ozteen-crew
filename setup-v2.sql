-- =============================================================
-- OzTeen Crew board v2: new look + quote visits, notes, maintenance calendar,
-- reminders/notifications, quotes for every service, plus Siri.
-- Run in Supabase: SQL Editor -> New query -> paste ALL of this -> Run
-- Needs setup.sql and setup-business.sql (already run). Safe to run again.
-- It only ADDS tables and columns: nothing existing is removed or changed.
-- =============================================================

create extension if not exists pgcrypto;

-- ---------- Stump grinding as a service ----------
alter table public.jobs drop constraint if exists jobs_service_check;
alter table public.jobs add constraint jobs_service_check
  check (service in ('Rubbish','Gardens','Pressure','Stump'));
alter table public.accounts drop constraint if exists accounts_service_check;
alter table public.accounts add constraint accounts_service_check
  check (service in ('Rubbish','Gardens','Pressure','Stump','Other'));

-- ---------- Job status ----------
alter table public.jobs add column if not exists client_name text not null default '';
alter table public.jobs add column if not exists price numeric(10,2);
alter table public.jobs add column if not exists status text not null default 'booked';
alter table public.jobs drop constraint if exists jobs_status_check;
alter table public.jobs add constraint jobs_status_check check (status in ('booked','done'));
alter table public.jobs add column if not exists completed_at timestamptz;
alter table public.jobs add column if not exists completed_by uuid references public.profiles(id) on delete set null;
alter table public.accounts add column if not exists job_id uuid references public.jobs(id) on delete set null;

-- ---------- Personal Siri keys ----------
create table if not exists public.siri_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  key_hash text not null unique,
  hint text not null default '',
  created_at timestamptz not null default now(),
  last_used timestamptz
);
alter table public.siri_keys enable row level security;
revoke all on public.siri_keys from anon, authenticated;
grant select, delete on public.siri_keys to authenticated;
drop policy if exists "siri keys own read" on public.siri_keys;
create policy "siri keys own read" on public.siri_keys for select to authenticated using (user_id = auth.uid());
drop policy if exists "siri keys own delete" on public.siri_keys;
create policy "siri keys own delete" on public.siri_keys for delete to authenticated using (user_id = auth.uid());

-- Make a new key for the signed-in person. The key is shown once; only a hash is stored.
create or replace function public.create_siri_key() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text;
begin
  if auth.uid() is null or not public.is_active() then raise exception 'Sign in first'; end if;
  k := 'oz_' || encode(gen_random_bytes(20), 'hex');
  insert into siri_keys (user_id, key_hash, hint)
  values (auth.uid(), encode(digest(k, 'sha256'), 'hex'), right(k, 4));
  return k;
end $$;
revoke all on function public.create_siri_key() from public, anon;
grant execute on function public.create_siri_key() to authenticated;

-- Who owns this key? (null if the key is wrong or the person's access was removed)
create or replace function public._siri_user(p_key text) returns public.profiles
language plpgsql security definer set search_path = public, extensions as $$
declare p profiles; kid uuid;
begin
  select s.id into kid from siri_keys s where s.key_hash = encode(digest(coalesce(trim(p_key),''), 'sha256'), 'hex');
  if kid is null then return null; end if;
  select pr.* into p from siri_keys s join profiles pr on pr.id = s.user_id where s.id = kid and pr.active;
  if p.id is not null then update siri_keys set last_used = now() where id = kid; end if;
  return p;
end $$;
revoke all on function public._siri_user(text) from public, anon, authenticated;

-- ---------- Small helpers ----------
create or replace function public._sydney_today() returns date
language sql stable as $$ select (now() at time zone 'Australia/Sydney')::date $$;

create or replace function public._money(n numeric) returns text
language sql immutable as $$
  select '$' || case when n = trunc(n) then to_char(n, 'FM999,999,990') else to_char(n, 'FM999,999,990.00') end
$$;

create or replace function public._num(t text) returns numeric
language plpgsql immutable as $$
declare c text := regexp_replace(coalesce(t,''), '[^0-9.]', '', 'g');
begin
  if c = '' or c = '.' then return null; end if;
  return round(c::numeric, 2);
exception when others then return null;
end $$;

create or replace function public._service(t text) returns text
language sql immutable as $$
  select case
    when lower(coalesce(t,'')) like '%stump%' or lower(t) like '%grind%' then 'Stump'
    when lower(coalesce(t,'')) like '%press%' or lower(t) like '%wash%' then 'Pressure'
    when lower(coalesce(t,'')) like '%garden%' or lower(t) like '%landscap%' or lower(t) like '%lawn%' or lower(t) like '%hedge%' then 'Gardens'
    else 'Rubbish' end
$$;

create or replace function public._time_text(t time) returns text
language sql immutable as $$
  select case when t is null then '' else
    ltrim(to_char(t, 'FMHH12'), '0') || case when extract(minute from t) > 0 then to_char(t, ':MI') else '' end ||
    case when extract(hour from t) >= 12 then 'pm' else 'am' end end
$$;

-- Spoken label for a job, e.g. "Today 9am, Hedge trim, Sam Patel"
create or replace function public._job_label(j public.jobs) returns text
language sql stable as $$
  select concat_ws(', ',
    case when j.start_date = public._sydney_today() then 'Today'
         when j.start_date = public._sydney_today() - 1 then 'Yesterday'
         when j.start_date = public._sydney_today() + 1 then 'Tomorrow'
         else to_char(j.start_date, 'Dy FMDD Mon') end
      || case when j.start_time is null then '' else ' ' || public._time_text(j.start_time) end,
    j.title,
    nullif(j.client_name, ''))
$$;

-- Jobs a person can complete: not done yet, from the last 30 days up to 7 days ahead.
-- Owners see every job; crew see jobs they're on.
create or replace function public._open_jobs(p_user uuid)
returns table(id uuid, label text)
language sql stable security definer set search_path = public as $$
  with mine as (
    select j.id, public._job_label(j) as base, j.start_date, j.start_time, j.created_at
    from jobs j, profiles p
    where p.id = p_user and j.status <> 'done'
      and j.start_date between public._sydney_today() - 30 and public._sydney_today() + 7
      and (p.role = 'owner' or p_user = any(j.crew))
  ), labelled as (
    select m.*, count(*) over (partition by m.base) as dup,
           row_number() over (partition by m.base order by m.created_at) as n
    from mine m
  )
  select l.id, case when l.dup > 1 then l.base || ' (' || l.n || ')' else l.base end
  from labelled l
  order by (l.start_date > public._sydney_today()),
           case when l.start_date > public._sydney_today() then l.start_date end asc,
           l.start_date desc, l.start_time nulls last
$$;
revoke all on function public._open_jobs(uuid) from public, anon, authenticated;

-- ---------- Completing a job (shared by Siri and the website) ----------
create or replace function public._complete_job(p_user uuid, p_job uuid, p_price numeric, p_tip numeric, p_other numeric, p_cash boolean, p_notes text)
returns text
language plpgsql security definer set search_path = public as $$
declare j jobs; p profiles; q numeric; n int; prof numeric;
begin
  select * into p from profiles where id = p_user and active;
  if p.id is null then return 'Your crew account is switched off.'; end if;
  select * into j from jobs where id = p_job for update;
  if j.id is null then return 'I couldn''t find that job.'; end if;
  if p.role <> 'owner' and not (p_user = any(j.crew)) then return 'You''re not on that job, so you can''t complete it.'; end if;
  if j.status = 'done' then return j.title || ' is already marked complete.'; end if;
  if j.kind = 'quote' then return j.title || ' is a quote visit. Tick "Quote sent" instead.'; end if;

  q := coalesce(p_price, j.price, 0);
  update jobs set status = 'done', completed_at = now(), completed_by = p_user, price = q, updated_at = now() where id = j.id;

  insert into accounts (job_no, job_date, client_id, client_name, description, service, quote, tip_fees, other_costs, cash, notes, created_by, job_id)
  values (null, least(coalesce(j.end_date, j.start_date), public._sydney_today()),
          (select c.id from clients c where lower(c.name) = lower(j.client_name) limit 1),
          j.client_name, j.title || case when j.suburb <> '' then ', ' || j.suburb else '' end,
          coalesce(j.service, 'Rubbish'), q, coalesce(p_tip, 0), coalesce(p_other, 0), coalesce(p_cash, false),
          trim(coalesce(p_notes, '') || ' Completed by ' || coalesce(nullif(p.name, ''), p.email) || '.'),
          p_user, j.id)
  returning job_no, profit into n, prof;

  return 'Done. ' || j.title || ' is complete. Saved as job number ' || n || ': ' || public._money(q) ||
         case when coalesce(p_cash,false) then ' cash' else '' end || ', profit ' || public._money(prof) || '.';
end $$;
revoke all on function public._complete_job(uuid, uuid, numeric, numeric, numeric, boolean, text) from public, anon, authenticated;

-- Website version (uses the signed-in person)
create or replace function public.complete_job(p_job uuid, p_price numeric, p_tip numeric, p_other numeric, p_cash boolean, p_notes text default '')
returns text
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  return public._complete_job(auth.uid(), p_job, p_price, p_tip, p_other, p_cash, p_notes);
end $$;
revoke all on function public.complete_job(uuid, numeric, numeric, numeric, boolean, text) from public, anon;
grant execute on function public.complete_job(uuid, numeric, numeric, numeric, boolean, text) to authenticated;

-- ---------- Siri: the three calls the Shortcuts make ----------

-- 1) "New OzTeen job" (owners only)
create or replace function public.siri_add_job(
  p_key text, p_title text, p_client text default '', p_date text default '', p_time text default '',
  p_suburb text default '', p_price numeric default null, p_service text default '', p_address text default '')
returns json
language plpgsql security definer set search_path = public as $$
declare p profiles; d date; t time; s text; new_id uuid;
begin
  p := public._siri_user(p_key);
  if p.id is null then return json_build_object('ok', false, 'message', 'That Siri key isn''t working. Make a new one on the crew site.'); end if;
  if p.role <> 'owner' then return json_build_object('ok', false, 'message', 'Only owners can add jobs.'); end if;
  if coalesce(trim(p_title), '') = '' then return json_build_object('ok', false, 'message', 'I didn''t catch the job name. Try again.'); end if;
  begin d := nullif(trim(p_date), '')::date; exception when others then d := null; end;
  d := coalesce(d, public._sydney_today());
  begin t := nullif(trim(p_time), '')::time; exception when others then t := null; end;
  s := public._service(p_service);

  insert into jobs (title, service, start_date, start_time, end_time, address, suburb, notes, crew, created_by, client_name, price)
  values (trim(p_title), s, d, t, null, coalesce(trim(p_address), ''), coalesce(initcap(trim(p_suburb)), ''), 'Added with Siri.', array[p.id], p.id,
          coalesce(initcap(trim(p_client)), ''), case when p_price is null or p_price <= 0 then null else round(p_price, 2) end)
  returning id into new_id;

  return json_build_object('ok', true, 'id', new_id, 'message',
    'Added. ' || trim(p_title) ||
    case when coalesce(trim(p_client),'') <> '' then ' for ' || initcap(trim(p_client)) else '' end ||
    ' on ' || to_char(d, 'FMDay FMDD FMMonth') ||
    case when t is not null then ' at ' || public._time_text(t) else '' end ||
    case when coalesce(trim(p_suburb),'') <> '' then ' in ' || initcap(trim(p_suburb)) else '' end ||
    case when p_price is not null and p_price > 0 then ', ' || public._money(round(p_price,2)) else '' end || '.');
end $$;

-- 2) List of jobs to pick from for "Complete OzTeen job"
create or replace function public.siri_open_jobs(p_key text) returns json
language plpgsql security definer set search_path = public as $$
declare p profiles; labels json;
begin
  p := public._siri_user(p_key);
  if p.id is null then return json_build_object('ok', false, 'jobs', json_build_array('That Siri key isn''t working'), 'message', 'That Siri key isn''t working. Make a new one on the crew site.'); end if;
  select json_agg(o.label) into labels from public._open_jobs(p.id) o;
  if labels is null then labels := json_build_array('No jobs to complete'); end if;
  return json_build_object('ok', true, 'jobs', labels);
end $$;

-- 3) Complete the chosen job and log it in Accounts
create or replace function public.siri_complete_job(
  p_key text, p_job text, p_price text default '', p_tip numeric default 0, p_other numeric default 0, p_cash text default '')
returns json
language plpgsql security definer set search_path = public as $$
declare p profiles; jid uuid; msg text; cash boolean;
begin
  p := public._siri_user(p_key);
  if p.id is null then return json_build_object('ok', false, 'message', 'That Siri key isn''t working. Make a new one on the crew site.'); end if;
  select o.id into jid from public._open_jobs(p.id) o where o.label = trim(p_job) limit 1;
  if jid is null then return json_build_object('ok', false, 'message', 'There''s no open job to complete.'); end if;
  cash := lower(coalesce(p_cash,'')) ~ '(^|\W)(yes|yeah|yep|yup|cash|true|y)(\W|$)';
  msg := public._complete_job(p.id, jid, public._num(p_price), coalesce(p_tip,0), coalesce(p_other,0), cash, 'Completed with Siri.');
  return json_build_object('ok', msg like 'Done.%', 'message', msg);
end $$;

revoke all on function public.siri_add_job(text, text, text, text, text, text, numeric, text, text) from public;
revoke all on function public.siri_open_jobs(text) from public;
revoke all on function public.siri_complete_job(text, text, text, numeric, numeric, text) from public;
grant execute on function public.siri_add_job(text, text, text, text, text, text, numeric, text, text) to anon, authenticated;
grant execute on function public.siri_open_jobs(text) to anon, authenticated;
grant execute on function public.siri_complete_job(text, text, text, numeric, numeric, text) to anon, authenticated;

-- jobs.updated_at may be missing on older setups
alter table public.jobs add column if not exists updated_at timestamptz not null default now();

-- ---------- Shared settings (shortcut links the owners paste in) ----------
create table if not exists public.app_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon;
grant select, insert, update on public.app_settings to authenticated;
drop policy if exists "settings read" on public.app_settings;
create policy "settings read" on public.app_settings for select to authenticated using (public.is_active());
drop policy if exists "settings owners insert" on public.app_settings;
create policy "settings owners insert" on public.app_settings for insert to authenticated with check (public.is_owner());
drop policy if exists "settings owners update" on public.app_settings;
create policy "settings owners update" on public.app_settings for update to authenticated using (public.is_owner()) with check (public.is_owner());

-- Live updates for keys list
do $$ begin
  begin alter publication supabase_realtime add table public.siri_keys; exception when others then null; end;
end $$;


-- =============================================================
-- v2 additions
-- =============================================================

-- ---------- Quote visits (calendar events that are a quote, not a job) ----------
alter table public.jobs add column if not exists kind text not null default 'job';
alter table public.jobs drop constraint if exists jobs_kind_check;
alter table public.jobs add constraint jobs_kind_check check (kind in ('job','quote'));
alter table public.jobs add column if not exists quote_sent boolean not null default false;
alter table public.jobs add column if not exists quote_sent_at timestamptz;
alter table public.jobs add column if not exists maint_visit_key text;   -- set when booked from the maintenance calendar

-- Crew on a quote visit (and owners) can tick "Quote sent"
create or replace function public.mark_quote_sent(p_job uuid, p_sent boolean default true) returns text
language plpgsql security definer set search_path = public as $$
declare j jobs;
begin
  if auth.uid() is null or not public.is_active() then raise exception 'Sign in first'; end if;
  select * into j from jobs where id = p_job;
  if j.id is null then return 'Job not found.'; end if;
  if not public.is_owner() and not (auth.uid() = any(j.crew)) then return 'You''re not on that visit.'; end if;
  update jobs set quote_sent = p_sent, quote_sent_at = case when p_sent then now() else null end where id = p_job;
  return case when p_sent then 'Marked as quote sent.' else 'Marked as not sent.' end;
end $$;
revoke all on function public.mark_quote_sent(uuid, boolean) from public, anon;
grant execute on function public.mark_quote_sent(uuid, boolean) to authenticated;

-- Siri's "complete" list: jobs only, not quote visits
create or replace function public._open_jobs(p_user uuid)
returns table(id uuid, label text)
language sql stable security definer set search_path = public as $$
  with mine as (
    select j.id, public._job_label(j) as base, j.start_date, j.start_time, j.created_at
    from jobs j, profiles p
    where p.id = p_user and j.status <> 'done' and j.kind = 'job'
      and j.start_date between public._sydney_today() - 30 and public._sydney_today() + 7
      and (p.role = 'owner' or p_user = any(j.crew))
  ), labelled as (
    select m.*, count(*) over (partition by m.base) as dup,
           row_number() over (partition by m.base order by m.created_at) as n
    from mine m
  )
  select l.id, case when l.dup > 1 then l.base || ' (' || l.n || ')' else l.base end
  from labelled l
  order by (l.start_date > public._sydney_today()),
           case when l.start_date > public._sydney_today() then l.start_date end asc,
           l.start_date desc, l.start_time nulls last
$$;
revoke all on function public._open_jobs(uuid) from public, anon, authenticated;

-- Quote visits can't be "completed" into Accounts
create or replace function public._guard_quote_complete() returns trigger
language plpgsql as $$
begin
  if new.kind = 'quote' and new.status = 'done' and old.status <> 'done' then
    raise exception 'A quote visit is ticked off with "Quote sent", not completed.';
  end if;
  return new;
end $$;
drop trigger if exists guard_quote_complete on public.jobs;
create trigger guard_quote_complete before update on public.jobs
  for each row execute function public._guard_quote_complete();

-- ---------- Notes ("next time" notes on clients and jobs) ----------
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  body text not null,
  client_name text not null default '',
  client_id uuid references public.clients(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  next_time boolean not null default true,
  done boolean not null default false,
  done_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.notes enable row level security;
revoke all on public.notes from anon;
grant select, insert, update, delete on public.notes to authenticated;
drop policy if exists "notes read" on public.notes;
create policy "notes read" on public.notes for select to authenticated using (public.is_active());
drop policy if exists "notes add" on public.notes;
create policy "notes add" on public.notes for insert to authenticated with check (public.is_active() and created_by = auth.uid());
drop policy if exists "notes change" on public.notes;
create policy "notes change" on public.notes for update to authenticated using (public.is_active()) with check (public.is_active());
drop policy if exists "notes delete" on public.notes;
create policy "notes delete" on public.notes for delete to authenticated using (created_by = auth.uid() or public.is_owner());

-- ---------- Maintenance calendar ----------
create table if not exists public.maint_plans (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  client_id uuid references public.clients(id) on delete set null,
  title text not null default 'Garden maintenance',
  service text not null default 'Gardens' check (service in ('Rubbish','Gardens','Pressure','Stump')),
  address text not null default '',
  suburb text not null default '',
  every_n integer not null default 2 check (every_n between 1 and 52),
  every_unit text not null default 'week' check (every_unit in ('week','month')),
  start_date date not null default current_date,
  end_date date,
  start_time time,
  duration_mins integer,
  price numeric(10,2),
  crew uuid[] not null default '{}',
  notes text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One row per visit that has been changed by hand (moved, skipped, booked, extra).
create table if not exists public.maint_visits (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.maint_plans(id) on delete cascade,
  due_date date not null,                     -- the date the plan's pattern gave it (or the extra visit's date)
  visit_date date not null,                   -- the date it's actually on
  visit_time time,
  status text not null default 'planned' check (status in ('planned','skipped','booked','done')),
  extra boolean not null default false,       -- a one-off visit added by hand
  job_id uuid references public.jobs(id) on delete set null,
  note text not null default '',
  updated_at timestamptz not null default now(),
  unique (plan_id, due_date)
);
alter table public.maint_plans enable row level security;
alter table public.maint_visits enable row level security;
revoke all on public.maint_plans, public.maint_visits from anon;
grant select, insert, update, delete on public.maint_plans, public.maint_visits to authenticated;
drop policy if exists "maint plans read" on public.maint_plans;
create policy "maint plans read" on public.maint_plans for select to authenticated using (public.is_active());
drop policy if exists "maint plans owners" on public.maint_plans;
create policy "maint plans owners" on public.maint_plans for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists "maint visits read" on public.maint_visits;
create policy "maint visits read" on public.maint_visits for select to authenticated using (public.is_active());
drop policy if exists "maint visits owners" on public.maint_visits;
create policy "maint visits owners" on public.maint_visits for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- ---------- Quotes: every service, editable number, hide lines ----------
alter table public.quotes drop constraint if exists quotes_business_check;
alter table public.quotes add constraint quotes_business_check check (business in ('Rubbish','Gardens','Pressure','Stump'));
alter table public.quotes add column if not exists hidden jsonb not null default '{}'::jsonb;
alter table public.quotes add column if not exists job_id uuid references public.jobs(id) on delete set null;

-- ---------- Phone notifications ----------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device text not null default '',
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
drop policy if exists "push own" on public.push_subscriptions;
create policy "push own" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_active());

create table if not exists public.reminder_log (
  job_id uuid not null references public.jobs(id) on delete cascade,
  kind text not null,                -- 'quote_not_sent' | 'job_not_done'
  sent_at timestamptz not null default now(),
  primary key (job_id, kind)
);
alter table public.reminder_log enable row level security;
revoke all on public.reminder_log from anon, authenticated;

-- What needs a reminder right now (the day after, still not ticked off). Owners and the daily job use it.
create or replace function public._due_reminders()
returns table(job_id uuid, kind text, title text, body text)
language sql stable security definer set search_path = public as $$
  select j.id, 'quote_not_sent',
         'Quote not sent: ' || coalesce(nullif(j.client_name,''), j.title),
         j.title || ' (' || to_char(j.start_date, 'Dy FMDD Mon') || case when j.suburb <> '' then ', ' || j.suburb else '' end ||
         '). Send the quote, then tick "Quote sent".'
  from jobs j
  where j.kind = 'quote' and not j.quote_sent
    and coalesce(j.end_date, j.start_date) <= public._sydney_today() - 1
    and coalesce(j.end_date, j.start_date) >= public._sydney_today() - 60
  union all
  select j.id, 'job_not_done',
         'Job not completed: ' || coalesce(nullif(j.client_name,''), j.title),
         j.title || ' (' || to_char(coalesce(j.end_date, j.start_date), 'Dy FMDD Mon') || case when j.suburb <> '' then ', ' || j.suburb else '' end ||
         ') hasn''t been marked complete yet.'
  from jobs j
  where j.kind = 'job' and j.status <> 'done'
    and coalesce(j.end_date, j.start_date) <= public._sydney_today() - 1
    and coalesce(j.end_date, j.start_date) >= public._sydney_today() - 60
$$;
revoke all on function public._due_reminders() from public, anon, authenticated;

-- For the website's bell (owners only)
create or replace function public.my_reminders()
returns table(job_id uuid, kind text, title text, body text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then return; end if;
  return query select * from public._due_reminders();
end $$;
revoke all on function public.my_reminders() from public, anon;
grant execute on function public.my_reminders() to authenticated;

-- For the daily notification sender (service role only): returns new reminders and the owners' devices,
-- and records them so each reminder is only pushed once.
create or replace function public.take_new_reminders()
returns json
language plpgsql security definer set search_path = public as $$
declare items json; subs json;
begin
  with fresh as (
    select d.* from public._due_reminders() d
    where not exists (select 1 from reminder_log l where l.job_id = d.job_id and l.kind = d.kind)
  ), logged as (
    insert into reminder_log (job_id, kind) select f.job_id, f.kind from fresh f
    on conflict do nothing returning job_id
  )
  select coalesce(json_agg(json_build_object('job_id', f.job_id, 'kind', f.kind, 'title', f.title, 'body', f.body)), '[]'::json)
  into items from fresh f;
  select coalesce(json_agg(json_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::json)
  into subs from push_subscriptions s join profiles p on p.id = s.user_id
  where p.active and p.role = 'owner';
  return json_build_object('reminders', items, 'subscriptions', subs);
end $$;
revoke all on function public.take_new_reminders() from public, anon, authenticated;
do $$ begin
  begin grant execute on function public.take_new_reminders() to service_role; exception when undefined_object then null; end;
end $$;

-- Live updates
do $$ begin
  begin alter publication supabase_realtime add table public.notes; exception when others then null; end;
  begin alter publication supabase_realtime add table public.maint_plans; exception when others then null; end;
  begin alter publication supabase_realtime add table public.maint_visits; exception when others then null; end;
end $$;

-- Tell Supabase to pick up the new columns and functions straight away
notify pgrst, 'reload schema';
