-- OzTeen Crew: let owners clear (swipe away) reminders. Safe to run again; adds one column only.
alter table public.jobs add column if not exists reminder_off boolean not null default false;

-- Owners clear or restore a job's reminder
create or replace function public.dismiss_reminder(p_job uuid, p_off boolean default true) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Only owners can clear reminders'; end if;
  update jobs set reminder_off = p_off where id = p_job;
  return case when p_off then 'Reminder cleared.' else 'Reminder restored.' end;
end $$;
revoke all on function public.dismiss_reminder(uuid, boolean) from public, anon;
grant execute on function public.dismiss_reminder(uuid, boolean) to authenticated;

-- Same as before, but skips cleared reminders (so no phone notification either)
create or replace function public._due_reminders()
returns table(job_id uuid, kind text, title text, body text)
language sql stable security definer set search_path = public as $$
  select j.id, 'quote_not_sent',
         'Quote not sent: ' || coalesce(nullif(j.client_name,''), j.title),
         j.title || ' (' || to_char(j.start_date, 'Dy FMDD Mon') || case when j.suburb <> '' then ', ' || j.suburb else '' end ||
         '). Send the quote, then tick "Quote sent".'
  from jobs j
  where j.kind = 'quote' and not j.quote_sent and not j.reminder_off
    and coalesce(j.end_date, j.start_date) <= public._sydney_today() - 1
    and coalesce(j.end_date, j.start_date) >= public._sydney_today() - 60
  union all
  select j.id, 'job_not_done',
         'Job not completed: ' || coalesce(nullif(j.client_name,''), j.title),
         j.title || ' (' || to_char(coalesce(j.end_date, j.start_date), 'Dy FMDD Mon') || case when j.suburb <> '' then ', ' || j.suburb else '' end ||
         ') hasn''t been marked complete yet.'
  from jobs j
  where j.kind = 'job' and j.status <> 'done' and not j.reminder_off
    and coalesce(j.end_date, j.start_date) <= public._sydney_today() - 1
    and coalesce(j.end_date, j.start_date) >= public._sydney_today() - 60
$$;
revoke all on function public._due_reminders() from public, anon, authenticated;

notify pgrst, 'reload schema';
