-- =====================================================================
-- Na.Nu · Recorrência em compromissos (Agenda) e conteúdos
-- 1) `events` ganha `recurrence`, `series_id` e `recurrence_source_id`
--    e `notify_event()` evita notificar em duplicidade ocorrências futuras
--    geradas juntas numa série recorrente.
-- 2) `contents` ganha `recurrence` e `recurrence_source_id` com trigger
--    idempotente que gera automaticamente a próxima ocorrência quando um
--    conteúdo recorrente é marcado como postado (`posted_at` definido).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Compromissos recorrentes (events)
-- ---------------------------------------------------------------------
alter table public.events
  add column if not exists recurrence jsonb
    check (recurrence is null or recurrence->>'freq' in ('daily', 'weekly', 'monthly')),
  add column if not exists series_id uuid,
  add column if not exists recurrence_source_id uuid references public.events(id) on delete set null;

create index if not exists events_series_idx
  on public.events (series_id)
  where series_id is not null;

create index if not exists events_recurrence_source_idx
  on public.events (recurrence_source_id)
  where recurrence_source_id is not null;

create or replace function public.notify_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_body text := to_char(new.date, 'DD/MM') || coalesce(' às ' || to_char(new.time, 'HH24:MI'), '');
  r record;
begin
  -- Em séries criadas juntas, avisa apenas sobre o primeiro compromisso da série
  if new.recurrence_source_id is not null then
    return null;
  end if;

  if new.profile_id is not null then
    perform public.notify(new.profile_id, 'event', public.actor_name() || ' marcou um compromisso para você: ' || new.title,
      v_body, '/agenda', 'event:' || new.id || ':' || new.profile_id, 'dashboard', false, new.company_id);
  elsif tg_op = 'INSERT' then
    for r in select id from public.profiles where active and company_id = new.company_id loop
      perform public.notify(r.id, 'event', 'Compromisso da equipe: ' || new.title, v_body, '/agenda',
        'event:' || new.id || ':' || r.id, 'dashboard', false, new.company_id);
    end loop;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- 2. Conteúdos recorrentes (contents)
-- ---------------------------------------------------------------------
alter table public.contents
  add column if not exists recurrence jsonb
    check (recurrence is null or recurrence->>'freq' in ('daily', 'weekly', 'monthly')),
  add column if not exists recurrence_source_id uuid references public.contents(id) on delete set null;

create index if not exists contents_recurrence_source_idx
  on public.contents (recurrence_source_id)
  where recurrence_source_id is not null;

create or replace function public.generate_next_recurring_content() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_freq   text;
  v_step   interval;
  v_status uuid;
  v_pub    date;
  v_due    date;
begin
  -- Dispara apenas na transição de não postado -> postado em conteúdo recorrente
  if new.posted_at is null or old.posted_at is not null then return null; end if;
  if new.recurrence is null then return null; end if;

  v_freq := new.recurrence->>'freq';
  if v_freq not in ('daily', 'weekly', 'monthly') then return null; end if;

  -- Idempotente: não duplica se já gerou a próxima ocorrência
  if exists (select 1 from public.contents where recurrence_source_id = new.id) then
    return null;
  end if;

  v_step := case v_freq
    when 'daily'   then interval '1 day'
    when 'weekly'  then interval '7 days'
    else                interval '1 month'
  end;

  v_pub := (coalesce(new.publish_date, current_date) + v_step)::date;
  v_due := case when new.due_date is not null then (new.due_date + v_step)::date else null end;

  select id into v_status
    from public.options
   where company_id = new.company_id and set_key = 'content_status' and not is_final and active
   order by sort
   limit 1;

  insert into public.contents (
    company_id, client_id, project_id, format_id, status_id, title,
    channel, objective, briefing, caption, links,
    owner_id, reviewer_id, due_date, publish_date, publish_time,
    recurrence, recurrence_source_id, created_by
  )
  values (
    new.company_id, new.client_id, new.project_id, new.format_id, v_status, new.title,
    new.channel, new.objective, new.briefing, new.caption, new.links,
    new.owner_id, new.reviewer_id, v_due, v_pub, new.publish_time,
    new.recurrence, new.id, coalesce(auth.uid(), new.created_by)
  );

  return null;
end $$;

drop trigger if exists contents_recurrence_next on public.contents;
create trigger contents_recurrence_next after update on public.contents
for each row execute function public.generate_next_recurring_content();

revoke execute on function public.generate_next_recurring_content() from public, anon, authenticated;
