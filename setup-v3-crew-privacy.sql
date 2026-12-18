-- =============================================================
-- OzTeen Crew board v3: crew can't see money
-- * Prices on calendar jobs and maintenance plans move into two
--   owner-only tables (job_prices, maint_plan_prices). Crew can still
--   see every job and plan, just never a price.
-- * Crew completing a job no longer enter or see any amounts. The job
--   goes into Accounts at its quote price and owners check tip fees,
--   other costs and cash there.
-- Accounts, Quotes and Clients were already owners-only (setup-business.sql).
-- Run in Supabase: SQL Editor -> New query -> paste ALL of this -> Run.
-- Needs setup.sql, setup-business.sql and setup-v2.sql. Safe to run again.
-- =============================================================

-- ---------- Owner-only price tables ----------
create table if not exists public.job_prices (
  job_id uuid primary key references public.jobs(id) on delete cascade deferrable initially deferred,
  price numeric(10,2) not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.maint_plan_prices (
  plan_id uuid primary key references public.maint_plans(id) on delete cascade deferrable initially deferred,
  price numeric(10,2) not null,
  updated_at timestamptz not null default now()
);

alter table public.job_prices enable row level security;
alter table public.maint_plan_prices enable row level security;
revoke all on public.job_prices, public.maint_plan_prices from anon;
grant select, insert, update, delete on public.job_prices, public.maint_plan_prices to authenticated;

drop policy if exists "job prices owners" on public.job_prices;
create policy "job prices owners" on public.job_prices for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
drop policy if exists "plan prices owners" on public.maint_plan_prices;
create policy "plan prices owners" on public.maint_plan_prices for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- ---------- Move the prices that are there now ----------
insert into public.job_prices (job_id, price)
select id, round(price, 2) from public.jobs where price is not null
on conflict (job_id) do update set price = excluded.price, updated_at = now();
update public.jobs set price = null where price is not null;

insert into public.maint_plan_prices (plan_id, price)
select id, round(price, 2) from public.maint_plans where price is not null
on conflict (plan_id) do update set price = excluded.price, updated_at = now();
update public.maint_plans set price = null where price is not null;

-- ---------- From now on a price saved on a job or plan goes to the owner-only table ----------
-- (Owners' screens, Siri and maintenance bookings still send "price"; it never stays on the
--  row the crew can read, and never goes out in the crew's live updates.)
create or replace function public._stash_job_price() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.price is not null then
    if public.is_owner() or auth.uid() is null then
      insert into job_prices (job_id, price, updated_at) values (new.id, round(new.price, 2), now())
      on conflict (job_id) do update set price = excluded.price, updated_at = now();
    end if;
    new.price := null;
  end if;
  return new;
end $$;
revoke all on function public._stash_job_price() from public, anon, authenticated;
drop trigger if exists stash_job_price on public.jobs;
create trigger stash_job_price before insert or update of price on public.jobs
  for each row execute function public._stash_job_price();

create or replace function public._stash_plan_price() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.price is not null then
    if public.is_owner() or auth.uid() is null then
      insert into maint_plan_prices (plan_id, price, updated_at) values (new.id, round(new.price, 2), now())
      on conflict (plan_id) do update set price = excluded.price, updated_at = now();
    end if;
    new.price := null;
  end if;
  return new;
end $$;
revoke all on function public._stash_plan_price() from public, anon, authenticated;
drop trigger if exists stash_plan_price on public.maint_plans;
create trigger stash_plan_price before insert or update of price on public.maint_plans
  for each row execute function public._stash_plan_price();

-- ---------- Completing a job: crew never enter or see money ----------
create or replace function public._complete_job(p_user uuid, p_job uuid, p_price numeric, p_tip numeric, p_other numeric, p_cash boolean, p_notes text)
returns text
language plpgsql security definer set search_path = public as $$
declare j jobs; p profiles; q numeric; tip numeric; oth numeric; paid_cash boolean; owner boolean; n int; prof numeric;
begin
  select * into p from profiles where id = p_user and active;
  if p.id is null then return 'Your crew account is switched off.'; end if;
  owner := (p.role = 'owner');
  select * into j from jobs where id = p_job for update;
  if j.id is null then return 'I couldn''t find that job.'; end if;
  if not owner and not (p_user = any(j.crew)) then return 'You''re not on that job, so you can''t complete it.'; end if;
  if j.status = 'done' then return j.title || ' is already marked complete.'; end if;
  if j.kind = 'quote' then return j.title || ' is a quote visit. Tick "Quote sent" instead.'; end if;

  if owner then
    q := coalesce(p_price, (select jp.price from job_prices jp where jp.job_id = j.id), 0);
    tip := coalesce(p_tip, 0); oth := coalesce(p_other, 0); paid_cash := coalesce(p_cash, false);
  else
    -- Whatever a crew member sends for price, tip fees, other costs or cash is ignored.
    q := coalesce((select jp.price from job_prices jp where jp.job_id = j.id), 0);
    tip := 0; oth := 0; paid_cash := false;
  end if;

  update jobs set status = 'done', completed_at = now(), completed_by = p_user, updated_at = now() where id = j.id;
  if owner then
    insert into job_prices (job_id, price, updated_at) values (j.id, q, now())
    on conflict (job_id) do update set price = excluded.price, updated_at = now();
  end if;

  insert into accounts (job_no, job_date, client_id, client_name, description, service, quote, tip_fees, other_costs, cash, notes, created_by, job_id)
  values (null, least(coalesce(j.end_date, j.start_date), public._sydney_today()),
          (select c.id from clients c where lower(c.name) = lower(j.client_name) limit 1),
          j.client_name, j.title || case when j.suburb <> '' then ', ' || j.suburb else '' end,
          coalesce(j.service, 'Rubbish'), q, tip, oth, paid_cash,
          trim(coalesce(p_notes, '') || ' Completed by ' || coalesce(nullif(p.name, ''), p.email) || '.' ||
               case when owner then '' else ' Check tip fees, other costs and cash.' end),
          p_user, j.id)
  returning job_no, profit into n, prof;

  if not owner then
    return 'Done. ' || j.title || ' is marked complete. Thanks!';
  end if;
  return 'Done. ' || j.title || ' is complete. Saved as job number ' || n || ': ' || public._money(q) ||
         case when paid_cash then ' cash' else '' end || ', profit ' || public._money(prof) || '.';
end $$;
revoke all on function public._complete_job(uuid, uuid, numeric, numeric, numeric, boolean, text) from public, anon, authenticated;

-- ---------- Live updates for owners ----------
do $$ begin
  begin alter publication supabase_realtime add table public.job_prices; exception when others then null; end;
  begin alter publication supabase_realtime add table public.maint_plan_prices; exception when others then null; end;
end $$;

notify pgrst, 'reload schema';
