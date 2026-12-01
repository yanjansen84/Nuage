-- =====================================================================
-- Na.Nu · Remove promoção automática a super-admin
-- Os usuários da empresa são apenas gestores/colaboradores da própria
-- empresa; super-admin só é atribuído manualmente no banco se um painel
-- global de administração for construído no futuro.
-- =====================================================================

update public.profiles
   set is_super_admin = false
 where is_super_admin = true;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid;
  v_role text;
begin
  v_company := nullif(new.raw_app_meta_data->>'company_id', '')::uuid;
  if v_company is not null and not exists (select 1 from public.companies where id = v_company) then
    v_company := null;
  end if;

  if v_company is null then
    select id into v_company from public.companies order by created_at asc limit 1;
  end if;

  -- Bootstrap: o primeiro perfil do banco vira CEO da empresa padrão (sem super-admin automático)
  if not exists (select 1 from public.profiles) then
    v_role := 'ceo';
  else
    v_role := new.raw_app_meta_data->>'role';
    if v_role is not null and not exists (
      select 1 from public.roles where company_id = v_company and key = v_role
    ) then
      v_role := null;
    end if;
  end if;

  insert into public.profiles (id, company_id, name, role, active, is_super_admin)
  values (
    new.id,
    v_company,
    coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1)),
    v_role,
    v_role is not null,
    false
  );
  insert into public.profile_details (id, company_id, email)
  values (new.id, v_company, new.email);
  return new;
end $$;
