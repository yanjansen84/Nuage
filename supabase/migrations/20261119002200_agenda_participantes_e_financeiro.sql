-- =====================================================================
-- Na.Nu · Multi-participantes em compromissos + resumo contratado no Financeiro
-- 1) `events` ganha `all_company boolean not null default true`
--    (`all_company = true` → toda a agência; `all_company = false` → participantes
--    individuais em `event_participants`).
-- 2) `public.event_participants` (RLS multi-empresa, igual a `task_collaborators`)
--    e triggers de notificação para cada participante no evento inicial/único.
-- 3) RPC `public.finance_contracted_mrr()` (`SECURITY DEFINER`) para quem tem
--    leitura no Financeiro ver o valor contratado mensal recorrente mesmo sem
--    permissão explícita de leitura no módulo Contratos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Múltiplos participantes na Agenda (events + event_participants)
-- ---------------------------------------------------------------------
alter table public.events
  add column if not exists all_company boolean not null default true;

update public.events
   set all_company = (profile_id is null);

create table if not exists public.event_participants (
  company_id uuid not null default public.current_or_default_company_id() references public.companies(id) on delete cascade,
  event_id   uuid not null references public.events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  primary key (event_id, profile_id)
);

create index if not exists event_participants_company_idx on public.event_participants (company_id);
create index if not exists event_participants_profile_idx on public.event_participants (profile_id);

-- Backfill dos compromissos individuais existentes para event_participants
insert into public.event_participants (company_id, event_id, profile_id)
select e.company_id, e.id, e.profile_id
  from public.events e
 where e.profile_id is not null
on conflict do nothing;

alter table public.event_participants enable row level security;

drop policy if exists "ler participantes de agenda" on public.event_participants;
create policy "ler participantes de agenda" on public.event_participants for select to authenticated
  using (company_id = public.my_company_id() and public.is_active_user());

drop policy if exists "alterar participantes de agenda" on public.event_participants;
create policy "alterar participantes de agenda" on public.event_participants for all to authenticated
  using (
    company_id = public.my_company_id()
    and exists (
      select 1 from public.events e
       where e.id = event_id
         and e.company_id = public.my_company_id()
         and (e.created_by = auth.uid() or public.is_admin())
    )
  )
  with check (
    company_id = public.my_company_id()
    and public.same_company_record('profiles', profile_id)
    and exists (
      select 1 from public.events e
       where e.id = event_id
         and e.company_id = public.my_company_id()
         and (e.created_by = auth.uid() or public.is_admin())
    )
  );

revoke all on public.event_participants from anon;
grant select, insert, delete on public.event_participants to authenticated;
grant all on public.event_participants to service_role;

-- Atualiza notify_event() e adiciona notify_event_participant()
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
  elsif new.all_company and tg_op = 'INSERT' then
    for r in select id from public.profiles where active and company_id = new.company_id loop
      perform public.notify(r.id, 'event', 'Compromisso da equipe: ' || new.title, v_body, '/agenda',
        'event:' || new.id || ':' || r.id, 'dashboard', false, new.company_id);
    end loop;
  end if;
  return null;
end $$;

create or replace function public.notify_event_participant() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ev public.events%rowtype;
  v_body text;
begin
  select * into v_ev from public.events where id = new.event_id;
  if not found then return null; end if;
  -- Série recorrente criada em lote: notifica apenas o primeiro compromisso da série
  if v_ev.recurrence_source_id is not null then return null; end if;

  v_body := to_char(v_ev.date, 'DD/MM') || coalesce(' às ' || to_char(v_ev.time, 'HH24:MI'), '');
  perform public.notify(
    new.profile_id,
    'event',
    public.actor_name() || ' incluiu você em um compromisso: ' || v_ev.title,
    v_body,
    '/agenda',
    'event:' || v_ev.id || ':' || new.profile_id,
    'dashboard',
    false,
    v_ev.company_id
  );
  return null;
end $$;

drop trigger if exists event_participants_notify on public.event_participants;
create trigger event_participants_notify after insert on public.event_participants
for each row execute function public.notify_event_participant();

-- ---------------------------------------------------------------------
-- 2. RPC para total contratado mensal recorrente (módulo Financeiro)
-- ---------------------------------------------------------------------
create or replace function public.finance_contracted_mrr()
returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when not public.can_read('financeiro') then 0::numeric
    else coalesce((
      select sum(ci.negotiated_price * ci.quantity)
        from public.contracts c
        join public.contract_items ci on ci.contract_id = c.id
       where c.company_id = public.my_company_id()
         and c.status = 'ativo'
         and ci.billing_type = 'recorrente'
    ), 0::numeric)
  end;
$$;

revoke all on function public.finance_contracted_mrr() from public, anon;
grant execute on function public.finance_contracted_mrr() to authenticated;
revoke execute on function public.notify_event_participant() from public, anon, authenticated;
