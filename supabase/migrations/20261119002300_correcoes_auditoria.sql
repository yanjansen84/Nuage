-- =====================================================================
-- Na.Nu · Correções de auditoria (eventos atômicos, RLS e financeiro)
-- 1) Políticas de public.events:
--    - "criar evento" valida created_by = auth.uid() ou nulo.
--    - "editar evento" exige client_id e profile_id da mesma empresa no WITH CHECK.
-- 2) RPC atômica public.save_event(p_id, p_data, p_participants, p_freq, p_count)
--    SECURITY INVOKER: salva evento(s) + participantes numa única transação.
-- 3) Financeiro: leitura de todo o faturamento/pagamentos/contas da empresa
--    para quem tem can_read('financeiro') (escopo own OU all), mantendo
--    restrição estrita por empresa e usuário/empresa ativos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Políticas de events (INSERT e UPDATE)
-- ---------------------------------------------------------------------
drop policy if exists "criar evento" on public.events;
create policy "criar evento" on public.events for insert to authenticated
  with check (
    company_id = public.my_company_id()
    and public.is_active_user()
    and (created_by is null or created_by = auth.uid())
    and (client_id is null or public.same_company_record('clients', client_id))
    and (profile_id is null or public.same_company_record('profiles', profile_id))
  );

drop policy if exists "editar evento" on public.events;
create policy "editar evento" on public.events for update to authenticated
  using (
    company_id = public.my_company_id()
    and public.is_active_user()
    and (created_by = auth.uid() or public.is_admin())
  )
  with check (
    company_id = public.my_company_id()
    and public.is_active_user()
    and (created_by = auth.uid() or public.is_admin())
    and (client_id is null or public.same_company_record('clients', client_id))
    and (profile_id is null or public.same_company_record('profiles', profile_id))
  );

-- ---------------------------------------------------------------------
-- 2. RPC atômica save_event (SECURITY INVOKER)
-- ---------------------------------------------------------------------
create or replace function public.save_event(
  p_id           uuid,
  p_data         jsonb,
  p_participants uuid[],
  p_freq         text,
  p_count        int
) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_parts        uuid[];
  v_all_company  boolean;
  v_title        text;
  v_date         date;
  v_time         time;
  v_client_id    uuid;
  v_profile_id   uuid;
  v_notes        text;
  v_freq         text;
  v_count        int;
  v_series       uuid;
  v_rec          jsonb;
  v_root_id      uuid;
  v_occ_id       uuid;
  v_occ_date     date;
  v_existing_ser uuid;
  v_i            int;
begin
  select array(
    select distinct x
      from unnest(coalesce(p_participants, '{}'::uuid[])) as x
     where x is not null
  ) into v_parts;

  v_all_company := coalesce(
    (p_data->>'all_company')::boolean,
    coalesce(array_length(v_parts, 1), 0) = 0
  );

  if not v_all_company and coalesce(array_length(v_parts, 1), 0) = 0 then
    raise exception 'Selecione ao menos um participante ou escolha Toda a agência';
  end if;

  v_title     := nullif(trim(p_data->>'title'), '');
  v_date      := nullif(trim(p_data->>'date'), '')::date;
  v_time      := nullif(trim(p_data->>'time'), '')::time;
  v_client_id := nullif(trim(p_data->>'client_id'), '')::uuid;
  v_notes     := nullif(trim(p_data->>'notes'), '');

  if v_title is null then
    raise exception 'Informe o título do compromisso';
  end if;
  if v_date is null then
    raise exception 'Informe a data do compromisso';
  end if;

  v_profile_id := case
    when v_all_company then null
    when coalesce(array_length(v_parts, 1), 0) = 1 then v_parts[1]
    else null
  end;

  v_freq := nullif(trim(p_freq), '');
  if v_freq is not null then
    if v_freq not in ('daily', 'weekly', 'monthly') then
      raise exception 'Frequência de recorrência inválida';
    end if;
    v_count := coalesce(p_count, 12);
    if v_count < 2 or v_count > 52 then
      raise exception 'A quantidade de repetições deve ficar entre 2 e 52';
    end if;
  end if;

  if p_id is not null then
    select series_id into v_existing_ser
      from public.events
     where id = p_id;

    if v_freq is not null and v_existing_ser is null then
      v_series := gen_random_uuid();
      v_rec    := jsonb_build_object('freq', v_freq);

      update public.events
         set title                = v_title,
             date                 = v_date,
             time                 = v_time,
             all_company          = v_all_company,
             profile_id           = v_profile_id,
             client_id            = v_client_id,
             notes                = v_notes,
             series_id            = v_series,
             recurrence           = v_rec,
             recurrence_source_id = null
       where id = p_id
      returning id into v_root_id;

      if v_root_id is null then
        raise exception 'Você não tem permissão para editar este compromisso' using errcode = '42501';
      end if;

      delete from public.event_participants where event_id = v_root_id;
      if not v_all_company then
        insert into public.event_participants (event_id, profile_id)
        select v_root_id, pid from unnest(v_parts) as pid;
      end if;

      for v_i in 1 .. (v_count - 1) loop
        v_occ_date := case v_freq
          when 'daily'   then (v_date + make_interval(days => v_i))::date
          when 'weekly'  then (v_date + make_interval(days => v_i * 7))::date
          else                (v_date + make_interval(months => v_i))::date
        end;

        insert into public.events (
          title, date, time, all_company, profile_id, client_id, notes,
          series_id, recurrence, recurrence_source_id
        )
        values (
          v_title, v_occ_date, v_time, v_all_company, v_profile_id, v_client_id, v_notes,
          v_series, v_rec, v_root_id
        )
        returning id into v_occ_id;

        if not v_all_company then
          insert into public.event_participants (event_id, profile_id)
          select v_occ_id, pid from unnest(v_parts) as pid;
        end if;
      end loop;

      return v_root_id;
    end if;

    update public.events
       set title       = v_title,
           date        = v_date,
           time        = v_time,
           all_company = v_all_company,
           profile_id  = v_profile_id,
           client_id   = v_client_id,
           notes       = v_notes
     where id = p_id
    returning id into v_root_id;

    if v_root_id is null then
      raise exception 'Você não tem permissão para editar este compromisso' using errcode = '42501';
    end if;

    delete from public.event_participants where event_id = v_root_id;
    if not v_all_company then
      insert into public.event_participants (event_id, profile_id)
      select v_root_id, pid from unnest(v_parts) as pid;
    end if;

    return v_root_id;
  end if;

  v_series := case when v_freq is not null then gen_random_uuid() else null end;
  v_rec    := case when v_freq is not null then jsonb_build_object('freq', v_freq) else null end;

  insert into public.events (
    title, date, time, all_company, profile_id, client_id, notes,
    series_id, recurrence, recurrence_source_id
  )
  values (
    v_title, v_date, v_time, v_all_company, v_profile_id, v_client_id, v_notes,
    v_series, v_rec, null
  )
  returning id into v_root_id;

  if not v_all_company then
    insert into public.event_participants (event_id, profile_id)
    select v_root_id, pid from unnest(v_parts) as pid;
  end if;

  if v_freq is not null then
    for v_i in 1 .. (v_count - 1) loop
      v_occ_date := case v_freq
        when 'daily'   then (v_date + make_interval(days => v_i))::date
        when 'weekly'  then (v_date + make_interval(days => v_i * 7))::date
        else                (v_date + make_interval(months => v_i))::date
      end;

      insert into public.events (
        title, date, time, all_company, profile_id, client_id, notes,
        series_id, recurrence, recurrence_source_id
      )
      values (
        v_title, v_occ_date, v_time, v_all_company, v_profile_id, v_client_id, v_notes,
        v_series, v_rec, v_root_id
      )
      returning id into v_occ_id;

      if not v_all_company then
        insert into public.event_participants (event_id, profile_id)
        select v_occ_id, pid from unnest(v_parts) as pid;
      end if;
    end loop;
  end if;

  return v_root_id;
end $$;

revoke all on function public.save_event(uuid, jsonb, uuid[], text, int) from public, anon;
grant execute on function public.save_event(uuid, jsonb, uuid[], text, int) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Financeiro: leitura de toda a empresa para own OU all (can_read)
-- ---------------------------------------------------------------------
drop policy if exists "ler pagamentos" on public.payments;
create policy "ler pagamentos" on public.payments for select to authenticated
  using (company_id = public.my_company_id() and public.is_active_user() and public.can_read('financeiro'));

drop policy if exists "financeiro lê contas a pagar" on public.bills;
create policy "financeiro lê contas a pagar" on public.bills for select to authenticated
  using (company_id = public.my_company_id() and public.is_active_user() and public.can_read('financeiro'));

drop policy if exists "financeiro lê preços" on public.offer_prices;
create policy "financeiro lê preços" on public.offer_prices for select to authenticated
  using (company_id = public.my_company_id() and public.is_active_user() and public.can_read('financeiro'));

create or replace function public.finance_contracted_mrr()
returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when not (public.is_active_user() and public.can_read('financeiro')) then 0::numeric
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
