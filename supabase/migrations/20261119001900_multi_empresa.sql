-- =====================================================================
-- Na.Nu · Isolamento completo multi-empresa (Multi-tenant)
-- Cada empresa possui usuários, cargos, permissões, etapas, serviços,
-- checklists, clientes, leads, contratos, projetos, tarefas, conteúdos,
-- estratégias, agenda, contas a pagar, auditoria e notificações 100%
-- isolados no banco (RLS + triggers de integridade entre tabelas).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabela de empresas + empresa padrão (Nuage)
-- ---------------------------------------------------------------------
create table public.companies (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (char_length(trim(name)) between 1 and 200),
  legal_name          text not null check (char_length(trim(legal_name)) between 1 and 240),
  document            text,
  representative_name text,
  representative_cpf  text,
  address             text,
  phone               text,
  email               text,
  default_forum_city  text not null default 'São Luís - MA',
  active              boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create trigger companies_touch before update on public.companies
for each row execute function public.touch_updated_at();

insert into public.companies (id, name, legal_name, document, representative_name, default_forum_city, active)
values (
  '00000000-0000-0000-0000-000000000001',
  'NUAGE — Comunicação Criativa',
  '54.970.818 HARCLISSON MAGNO DE SOUSA VIANA',
  '54.970.818/0001-66',
  'Harclisson Magno de Sousa Viana',
  'São Luís - MA',
  true
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Adicionar company_id (e super-admin em profiles) em todas as tabelas
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.profiles add column if not exists is_super_admin boolean not null default false;

alter table public.roles                    add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.role_permissions         add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.user_permissions         add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.profile_details          add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.audit_log                add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.options                  add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.services                 add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.service_offers           add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.offer_prices             add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.checklist_templates      add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.checklist_template_items add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.clients                  add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.client_briefings         add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.campaigns                add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.campaign_budgets         add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.strategies               add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.leads                    add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.lead_values              add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.contracts                add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.contract_items           add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.payments                 add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.bills                    add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.projects                 add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.project_members          add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.tasks                    add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.task_collaborators       add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.task_dependencies        add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.task_checklist           add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.contents                 add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.content_history          add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.content_approval_links   add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.content_approvals        add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.comments                 add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.events                   add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.notifications            add column if not exists company_id uuid references public.companies(id) on delete cascade;
alter table public.push_subscriptions       add column if not exists company_id uuid references public.companies(id) on delete cascade;

-- Atualiza audit() antes do backfill para propagar company_id sem erro
create or replace function public.audit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into audit_log (company_id, actor, action, table_name, record_id, old_data, new_data)
  values (
    nullif(r->>'company_id', '')::uuid,
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(r->>'id', r->>'user_id', r->>'role', r->>'key'),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

-- Backfill de todos os registros existentes para a empresa padrão (Nuage)
do $$
declare
  v_default uuid := '00000000-0000-0000-0000-000000000001';
begin
  update public.profiles                 set company_id = v_default where company_id is null;
  update public.roles                    set company_id = v_default where company_id is null;
  update public.role_permissions         set company_id = v_default where company_id is null;
  update public.user_permissions         set company_id = v_default where company_id is null;
  update public.profile_details          set company_id = v_default where company_id is null;
  update public.audit_log                set company_id = v_default where company_id is null;
  update public.options                  set company_id = v_default where company_id is null;
  update public.services                 set company_id = v_default where company_id is null;
  update public.service_offers           set company_id = v_default where company_id is null;
  update public.offer_prices             set company_id = v_default where company_id is null;
  update public.checklist_templates      set company_id = v_default where company_id is null;
  update public.checklist_template_items set company_id = v_default where company_id is null;
  update public.clients                  set company_id = v_default where company_id is null;
  update public.client_briefings         set company_id = v_default where company_id is null;
  update public.campaigns                set company_id = v_default where company_id is null;
  update public.campaign_budgets         set company_id = v_default where company_id is null;
  update public.strategies               set company_id = v_default where company_id is null;
  update public.leads                    set company_id = v_default where company_id is null;
  update public.lead_values              set company_id = v_default where company_id is null;
  update public.contracts                set company_id = v_default where company_id is null;
  update public.contract_items           set company_id = v_default where company_id is null;
  update public.payments                 set company_id = v_default where company_id is null;
  update public.bills                    set company_id = v_default where company_id is null;
  update public.projects                 set company_id = v_default where company_id is null;
  update public.project_members          set company_id = v_default where company_id is null;
  update public.tasks                    set company_id = v_default where company_id is null;
  update public.task_collaborators       set company_id = v_default where company_id is null;
  update public.task_dependencies        set company_id = v_default where company_id is null;
  update public.task_checklist           set company_id = v_default where company_id is null;
  update public.contents                 set company_id = v_default where company_id is null;
  update public.content_history          set company_id = v_default where company_id is null;
  update public.content_approval_links   set company_id = v_default where company_id is null;
  update public.content_approvals        set company_id = v_default where company_id is null;
  update public.comments                 set company_id = v_default where company_id is null;
  update public.events                   set company_id = v_default where company_id is null;
  update public.notifications            set company_id = v_default where company_id is null;
  update public.push_subscriptions       set company_id = v_default where company_id is null;

  -- Promove o primeiro CEO ativo existente a super-admin da plataforma
  update public.profiles
     set is_super_admin = true
   where id = (
     select id from public.profiles
      where active and role = 'ceo'
      order by created_at asc
      limit 1
   );
end $$;

-- ---------------------------------------------------------------------
-- 3. Chaves primárias, únicas e FKs compostas por empresa
-- ---------------------------------------------------------------------
alter table public.profiles                 alter column company_id set not null;
alter table public.roles                    alter column company_id set not null;
alter table public.role_permissions         alter column company_id set not null;
alter table public.user_permissions         alter column company_id set not null;
alter table public.profile_details          alter column company_id set not null;
alter table public.audit_log                alter column company_id set not null;
alter table public.options                  alter column company_id set not null;
alter table public.services                 alter column company_id set not null;
alter table public.service_offers           alter column company_id set not null;
alter table public.offer_prices             alter column company_id set not null;
alter table public.checklist_templates      alter column company_id set not null;
alter table public.checklist_template_items alter column company_id set not null;
alter table public.clients                  alter column company_id set not null;
alter table public.client_briefings         alter column company_id set not null;
alter table public.campaigns                alter column company_id set not null;
alter table public.campaign_budgets         alter column company_id set not null;
alter table public.strategies               alter column company_id set not null;
alter table public.leads                    alter column company_id set not null;
alter table public.lead_values              alter column company_id set not null;
alter table public.contracts                alter column company_id set not null;
alter table public.contract_items           alter column company_id set not null;
alter table public.payments                 alter column company_id set not null;
alter table public.bills                    alter column company_id set not null;
alter table public.projects                 alter column company_id set not null;
alter table public.project_members          alter column company_id set not null;
alter table public.tasks                    alter column company_id set not null;
alter table public.task_collaborators       alter column company_id set not null;
alter table public.task_dependencies        alter column company_id set not null;
alter table public.task_checklist           alter column company_id set not null;
alter table public.contents                 alter column company_id set not null;
alter table public.content_history          alter column company_id set not null;
alter table public.content_approval_links   alter column company_id set not null;
alter table public.content_approvals        alter column company_id set not null;
alter table public.comments                 alter column company_id set not null;
alter table public.events                   alter column company_id set not null;
alter table public.notifications            alter column company_id set not null;
alter table public.push_subscriptions       alter column company_id set not null;

-- Cargos passam a ser isolados por empresa: PK (company_id, key)
alter table public.profiles         drop constraint if exists profiles_role_fkey;
alter table public.role_permissions drop constraint if exists role_permissions_role_fkey;
alter table public.role_permissions drop constraint if exists role_permissions_pkey;
alter table public.roles            drop constraint if exists roles_pkey;

alter table public.roles add constraint roles_pkey primary key (company_id, key);
alter table public.role_permissions add constraint role_permissions_pkey primary key (company_id, role, module);
alter table public.role_permissions add constraint role_permissions_company_role_fkey
  foreign key (company_id, role) references public.roles(company_id, key) on delete cascade;
alter table public.profiles add constraint profiles_company_role_fkey
  foreign key (company_id, role) references public.roles(company_id, key);

-- Opções e códigos de serviço são únicos por empresa (não globais)
alter table public.options  drop constraint if exists options_set_key_label_key;
alter table public.options  add constraint options_company_set_label_key unique (company_id, set_key, label);
alter table public.services drop constraint if exists services_code_key;
alter table public.services add constraint services_company_code_key unique (company_id, code);

-- Índices por empresa para consultas rápidas
create index if not exists profiles_company_idx         on public.profiles (company_id);
create index if not exists options_company_set_idx      on public.options (company_id, set_key);
create index if not exists services_company_idx         on public.services (company_id);
create index if not exists clients_company_idx          on public.clients (company_id);
create index if not exists leads_company_idx            on public.leads (company_id);
create index if not exists contracts_company_idx        on public.contracts (company_id);
create index if not exists payments_company_idx         on public.payments (company_id, due_date);
create index if not exists bills_company_idx            on public.bills (company_id, due_date);
create index if not exists projects_company_idx         on public.projects (company_id);
create index if not exists tasks_company_idx            on public.tasks (company_id);
create index if not exists contents_company_idx         on public.contents (company_id);
create index if not exists strategies_company_idx       on public.strategies (company_id);
create index if not exists notifications_company_idx    on public.notifications (company_id, user_id);
create index if not exists audit_log_company_idx        on public.audit_log (company_id, at desc);

-- ---------------------------------------------------------------------
-- 4. Funções de identidade e permissão com escopo estrito por empresa
-- ---------------------------------------------------------------------
create or replace function public.my_company_id() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select p.company_id
    from public.profiles p
   where p.id = auth.uid()
     and p.active
$$;

-- Para DEFAULT em inserts: usuários logados recebem SEMPRE a própria empresa
-- (sem fallback para outra); scripts SQL sem auth.uid() usam a empresa base.
create or replace function public.current_or_default_company_id() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when auth.uid() is not null then public.my_company_id()
    else (select id from public.companies order by created_at asc limit 1)
  end
$$;

create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.active and p.is_super_admin
  )
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles p
      join public.companies c on c.id = p.company_id
     where p.id = auth.uid() and p.active and c.active
  )
$$;

create or replace function public.eff_perm(p_module text)
returns table(scope text, can_write boolean, can_delete boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(up.scope, rp.scope, 'none'),
         coalesce(up.can_write, rp.can_write, false),
         coalesce(up.can_delete, rp.can_delete, false)
    from public.profiles p
    join public.companies c on c.id = p.company_id
    left join public.role_permissions rp
      on rp.company_id = p.company_id and rp.role = p.role and rp.module = p_module
    left join public.user_permissions up
      on up.company_id = p.company_id and up.user_id = p.id and up.module = p_module
   where p.id = auth.uid() and p.active and c.active
$$;

create or replace function public.can_read(p_module text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select scope in ('own','all') from public.eff_perm(p_module)), false)
$$;

create or replace function public.can_read_all(p_module text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select scope = 'all' from public.eff_perm(p_module)), false)
$$;

create or replace function public.can_write(p_module text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select scope in ('own','all') and can_write from public.eff_perm(p_module)), false)
$$;

create or replace function public.can_write_all(p_module text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select scope = 'all' and can_write from public.eff_perm(p_module)), false)
$$;

create or replace function public.can_delete(p_module text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select scope in ('own','all') and can_delete from public.eff_perm(p_module)), false)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.can_write_all('configuracoes')
$$;

create or replace function public.my_permissions()
returns table(module text, scope text, can_write boolean, can_delete boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.key, e.scope, e.can_write, e.can_delete
    from public.modules m
   cross join lateral public.eff_perm(m.key) e
   order by m.sort
$$;

create or replace function public.user_can_read(p_user uuid, p_module text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(up.scope, rp.scope, 'none') in ('own', 'all')
      from public.profiles p
      join public.companies c on c.id = p.company_id
      left join public.role_permissions rp
        on rp.company_id = p.company_id and rp.role = p.role and rp.module = p_module
      left join public.user_permissions up
        on up.company_id = p.company_id and up.user_id = p.id and up.module = p_module
     where p.id = p_user and p.active and c.active
  ), false)
$$;

create or replace function public.same_company_record(p_table text, p_id uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_cid uuid;
  v_my  uuid := public.my_company_id();
begin
  if p_id is null then return true; end if;
  if v_my is null then return false; end if;
  case p_table
    when 'clients'             then select company_id into v_cid from public.clients             where id = p_id;
    when 'leads'               then select company_id into v_cid from public.leads               where id = p_id;
    when 'contracts'           then select company_id into v_cid from public.contracts           where id = p_id;
    when 'services'            then select company_id into v_cid from public.services            where id = p_id;
    when 'service_offers'      then select company_id into v_cid from public.service_offers      where id = p_id;
    when 'checklist_templates' then select company_id into v_cid from public.checklist_templates where id = p_id;
    when 'campaigns'           then select company_id into v_cid from public.campaigns           where id = p_id;
    when 'projects'            then select company_id into v_cid from public.projects            where id = p_id;
    when 'tasks'               then select company_id into v_cid from public.tasks               where id = p_id;
    when 'contents'            then select company_id into v_cid from public.contents            where id = p_id;
    when 'strategies'          then select company_id into v_cid from public.strategies          where id = p_id;
    when 'profiles'            then select company_id into v_cid from public.profiles            where id = p_id;
    else return false;
  end case;
  return v_cid is not null and v_cid = v_my;
end $$;

-- Defaults automáticos de company_id nas tabelas operacionais
alter table public.roles                    alter column company_id set default public.current_or_default_company_id();
alter table public.role_permissions         alter column company_id set default public.current_or_default_company_id();
alter table public.user_permissions         alter column company_id set default public.current_or_default_company_id();
alter table public.profile_details          alter column company_id set default public.current_or_default_company_id();
alter table public.options                  alter column company_id set default public.current_or_default_company_id();
alter table public.services                 alter column company_id set default public.current_or_default_company_id();
alter table public.service_offers           alter column company_id set default public.current_or_default_company_id();
alter table public.offer_prices             alter column company_id set default public.current_or_default_company_id();
alter table public.checklist_templates      alter column company_id set default public.current_or_default_company_id();
alter table public.checklist_template_items alter column company_id set default public.current_or_default_company_id();
alter table public.clients                  alter column company_id set default public.current_or_default_company_id();
alter table public.client_briefings         alter column company_id set default public.current_or_default_company_id();
alter table public.campaigns                alter column company_id set default public.current_or_default_company_id();
alter table public.campaign_budgets         alter column company_id set default public.current_or_default_company_id();
alter table public.strategies               alter column company_id set default public.current_or_default_company_id();
alter table public.leads                    alter column company_id set default public.current_or_default_company_id();
alter table public.lead_values              alter column company_id set default public.current_or_default_company_id();
alter table public.contracts                alter column company_id set default public.current_or_default_company_id();
alter table public.contract_items           alter column company_id set default public.current_or_default_company_id();
alter table public.payments                 alter column company_id set default public.current_or_default_company_id();
alter table public.bills                    alter column company_id set default public.current_or_default_company_id();
alter table public.projects                 alter column company_id set default public.current_or_default_company_id();
alter table public.project_members          alter column company_id set default public.current_or_default_company_id();
alter table public.tasks                    alter column company_id set default public.current_or_default_company_id();
alter table public.task_collaborators       alter column company_id set default public.current_or_default_company_id();
alter table public.task_dependencies        alter column company_id set default public.current_or_default_company_id();
alter table public.task_checklist           alter column company_id set default public.current_or_default_company_id();
alter table public.contents                 alter column company_id set default public.current_or_default_company_id();
alter table public.content_history          alter column company_id set default public.current_or_default_company_id();
alter table public.content_approval_links   alter column company_id set default public.current_or_default_company_id();
alter table public.content_approvals        alter column company_id set default public.current_or_default_company_id();
alter table public.comments                 alter column company_id set default public.current_or_default_company_id();
alter table public.events                   alter column company_id set default public.current_or_default_company_id();
alter table public.notifications            alter column company_id set default public.current_or_default_company_id();
alter table public.push_subscriptions       alter column company_id set default public.current_or_default_company_id();

-- ---------------------------------------------------------------------
-- 5. Provisionamento padrão de novas empresas + onboarding de usuários
-- ---------------------------------------------------------------------
create or replace function public.seed_company_defaults(p_company uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_tpl uuid;
begin
  -- 1) Cargo Administrador (demais cargos são configurados livremente pela empresa)
  insert into public.roles (company_id, key, name, sort)
  values (p_company, 'ceo', 'Administrador / CEO / Gestor', 1)
  on conflict (company_id, key) do nothing;

  insert into public.role_permissions (company_id, role, module, scope, can_write, can_delete)
  select p_company, 'ceo', m.key, 'all', true, true
    from public.modules m
  on conflict (company_id, role, module) do update
    set scope = 'all', can_write = true, can_delete = true;

  -- 2) Opções padrão de etapas, status, formatos e categorias
  insert into public.options (company_id, set_key, label, color, sort, is_final) values
    (p_company, 'lead_stage', 'Lead recebido',      '#8e6bd8', 1, false),
    (p_company, 'lead_stage', 'Primeiro contato',   '#2f80ed', 2, false),
    (p_company, 'lead_stage', 'Reunião',            '#0e9aa7', 3, false),
    (p_company, 'lead_stage', 'Proposta enviada',   '#b97d00', 4, false),
    (p_company, 'lead_stage', 'Negociação',         '#ea5c2a', 5, false),
    (p_company, 'lead_stage', 'Fechado',            '#2e9e6a', 6, true),
    (p_company, 'lead_stage', 'Perdido',            '#c0392b', 7, true),

    (p_company, 'lead_origin', 'Instagram',         '#d6336c', 1, false),
    (p_company, 'lead_origin', 'WhatsApp',          '#2e9e6a', 2, false),
    (p_company, 'lead_origin', 'Indicação',         '#2f80ed', 3, false),
    (p_company, 'lead_origin', 'Site / Formulário', '#0e9aa7', 4, false),
    (p_company, 'lead_origin', 'Prospecção ativa',  '#ea5c2a', 5, false),
    (p_company, 'lead_origin', 'Outro',             '#55555f', 6, false),

    (p_company, 'client_status', 'Em negociação',   '#b97d00', 1, false),
    (p_company, 'client_status', 'Em onboarding',   '#2f80ed', 2, false),
    (p_company, 'client_status', 'Ativo',           '#2e9e6a', 3, false),
    (p_company, 'client_status', 'Pausado',         '#8e6bd8', 4, false),
    (p_company, 'client_status', 'Encerrado',       '#55555f', 5, true),

    (p_company, 'project_status', 'Planejado',      '#8e6bd8', 1, false),
    (p_company, 'project_status', 'Em andamento',   '#2f80ed', 2, false),
    (p_company, 'project_status', 'Pausado',        '#b97d00', 3, false),
    (p_company, 'project_status', 'Concluído',      '#2e9e6a', 4, true),

    (p_company, 'task_status', 'Pendente',          '#8e6bd8', 1, false),
    (p_company, 'task_status', 'Em andamento',      '#2f80ed', 2, false),
    (p_company, 'task_status', 'Em revisão',        '#b97d00', 3, false),
    (p_company, 'task_status', 'Concluída',         '#2e9e6a', 4, true),

    (p_company, 'content_status', 'Ideia',               '#8e6bd8', 1, false),
    (p_company, 'content_status', 'Planejado',           '#2f80ed', 2, false),
    (p_company, 'content_status', 'Em produção',         '#0e9aa7', 3, false),
    (p_company, 'content_status', 'Aguardando aprovação','#b97d00', 4, false),
    (p_company, 'content_status', 'Aprovado',            '#2e9e6a', 5, false),
    (p_company, 'content_status', 'Ajustes',             '#ea5c2a', 6, false),
    (p_company, 'content_status', 'Publicado',           '#2e9e6a', 7, true),

    (p_company, 'content_format', 'Reels',          '#d6336c', 1, false),
    (p_company, 'content_format', 'Carrossel',      '#2f80ed', 2, false),
    (p_company, 'content_format', 'Post estático',  '#0e9aa7', 3, false),
    (p_company, 'content_format', 'Stories',        '#ea5c2a', 4, false),
    (p_company, 'content_format', 'Vídeo institucional', '#5b4bdb', 5, false),

    (p_company, 'campaign_status', 'Planejada',     '#2f80ed', 1, false),
    (p_company, 'campaign_status', 'Ativa',         '#2e9e6a', 2, false),
    (p_company, 'campaign_status', 'Pausada',       '#b97d00', 3, false),
    (p_company, 'campaign_status', 'Encerrada',     '#55555f', 4, true),

    (p_company, 'bill_category', 'Equipe / Freelancer',  '#5b4bdb', 1, false),
    (p_company, 'bill_category', 'Ferramentas / Softwares', '#2f80ed', 2, false),
    (p_company, 'bill_category', 'Tráfego / Mídia',      '#ea5c2a', 3, false),
    (p_company, 'bill_category', 'Estrutura / Escritório','#0e9aa7', 4, false),
    (p_company, 'bill_category', 'Impostos / Contábil',  '#b97d00', 5, false),
    (p_company, 'bill_category', 'Marketing / Eventos',  '#d6336c', 6, false),
    (p_company, 'bill_category', 'Equipamentos',         '#2e9e6a', 7, false),
    (p_company, 'bill_category', 'Outros',               '#55555f', 8, false)
  on conflict (company_id, set_key, label) do nothing;

  -- 3) Checklist base de onboarding para novos contratos da empresa
  if not exists (select 1 from public.checklist_templates where company_id = p_company and service_id is null) then
    insert into public.checklist_templates (company_id, service_id, name, active)
    values (p_company, null, 'Onboarding Geral', true)
    returning id into v_tpl;

    insert into public.checklist_template_items (company_id, template_id, title, due_offset_days, sort) values
      (p_company, v_tpl, 'Conferir assinatura do contrato e condições', 1, 1),
      (p_company, v_tpl, 'Criar pasta e acessos do cliente', 2, 2),
      (p_company, v_tpl, 'Realizar reunião de alinhamento / briefing', 3, 3),
      (p_company, v_tpl, 'Preencher Briefing completo na ficha do cliente', 5, 4);
  end if;
end $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid;
  v_role text;
  v_super boolean := false;
begin
  v_company := nullif(new.raw_app_meta_data->>'company_id', '')::uuid;
  if v_company is not null and not exists (select 1 from public.companies where id = v_company) then
    v_company := null;
  end if;

  if v_company is null then
    select id into v_company from public.companies order by created_at asc limit 1;
  end if;

  -- Bootstrap: o primeiro perfil do banco (ou empresa sem nenhum usuário quando app_metadata vazio)
  if not exists (select 1 from public.profiles) then
    v_role := 'ceo';
    v_super := true;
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
    v_super
  );
  insert into public.profile_details (id, company_id, email)
  values (new.id, v_company, new.email);
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 6. Atualização de triggers de integridade por empresa
-- ---------------------------------------------------------------------
create or replace function public.guard_company() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not public.is_super_admin() then
    if new.active is distinct from old.active then
      raise exception 'Apenas o administrador da plataforma pode ativar ou suspender empresas';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists companies_guard on public.companies;
create trigger companies_guard before update on public.companies
for each row execute function public.guard_company();

create or replace function public.guard_company_scope() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_my uuid;
begin
  if auth.uid() is null then
    return new;
  end if;
  v_my := public.my_company_id();
  if v_my is null then
    raise exception 'Usuário sem empresa ativa vinculada';
  end if;
  if tg_op = 'INSERT' then
    if new.company_id is null then
      new.company_id := v_my;
    elsif new.company_id is distinct from v_my then
      raise exception 'Não é permitido criar registro em outra empresa';
    end if;
  elsif new.company_id is distinct from old.company_id or new.company_id is distinct from v_my then
    raise exception 'Não é permitido mover registro entre empresas';
  end if;
  return new;
end $$;

-- Garante que ninguém altere company_id ou is_super_admin pelo app
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    if new.company_id is distinct from old.company_id then
      raise exception 'Não é permitido alterar a empresa do usuário';
    end if;
    if new.is_super_admin is distinct from old.is_super_admin then
      raise exception 'Permissão de super-admin não pode ser alterada pelo aplicativo';
    end if;
    if not public.is_admin()
       and (new.role is distinct from old.role or new.active is distinct from old.active
            or new.weekly_capacity_hours is distinct from old.weekly_capacity_hours) then
      raise exception 'Apenas administradores alteram cargo, status ou capacidade';
    end if;
  end if;
  return new;
end $$;

create or replace function public.seed_role_permissions() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.role_permissions (company_id, role, module, scope, can_write, can_delete)
  select new.company_id, new.key, m.key, 'none', false, false from public.modules m
  on conflict (company_id, role, module) do nothing;
  return new;
end $$;

create or replace function public.guard_role_delete() returns trigger
language plpgsql as $$
begin
  if old.key = 'ceo' then raise exception 'O cargo de administrador não pode ser excluído'; end if;
  if exists (select 1 from public.profiles where company_id = old.company_id and role = old.key) then
    raise exception 'Este cargo ainda está atribuído a pessoas da equipe. Troque o cargo delas antes de excluir';
  end if;
  return old;
end $$;

create or replace function public.guard_role_permissions() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (tg_op = 'DELETE' and old.role = 'ceo' and old.module = 'configuracoes') then
    raise exception 'As permissões totais de configurações do cargo ceo não podem ser excluídas';
  end if;
  if (tg_op = 'UPDATE' and old.role = 'ceo' and old.module = 'configuracoes') then
    if new.scope <> 'all' or not new.can_write or not new.can_delete then
      raise exception 'As permissões totais de configurações do cargo ceo não podem ser revogadas';
    end if;
  end if;
  return coalesce(new, old);
end $$;

-- Cada empresa com usuários ativos deve manter ao menos 1 administrador ativo
create or replace function public.ensure_admin_exists() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_missing uuid;
begin
  perform pg_advisory_xact_lock(hashtext('nanu.ensure_admin_exists'));

  select c.id into v_missing
    from public.companies c
   where c.active
     and exists (select 1 from public.profiles p0 where p0.company_id = c.id)
     and not exists (
       select 1
         from public.profiles p
         left join public.role_permissions rp
           on rp.company_id = p.company_id and rp.role = p.role and rp.module = 'configuracoes'
         left join public.user_permissions up
           on up.company_id = p.company_id and up.user_id = p.id and up.module = 'configuracoes'
        where p.company_id = c.id
          and p.active
          and coalesce(up.scope, rp.scope, 'none') = 'all'
          and coalesce(up.can_write, rp.can_write, false)
     )
   limit 1;

  if v_missing is not null then
    raise exception 'O sistema precisa manter ao menos um administrador ativo (acesso total a Configurações)';
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- 7. Funções e triggers operacionais adaptados ao company_id
-- ---------------------------------------------------------------------
create or replace function public.client_services(p_client uuid default null)
returns table(client_id uuid, service_id uuid, service_name text, offer_label text, contract_status text)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.client_id, i.service_id, s.name, o.label, c.status
    from public.contracts c
    join public.contract_items i on i.contract_id = c.id and i.company_id = c.company_id
    join public.services s on s.id = i.service_id
    left join public.service_offers o on o.id = i.offer_id
   where public.can_read('clientes')
     and c.company_id = public.my_company_id()
     and c.status = 'ativo'
     and (p_client is null or c.client_id = p_client)
$$;

create or replace function public.activate_contract(p_contract uuid, p_owner uuid default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c public.contracts%rowtype;
  v_project uuid;
  v_status_open uuid;
  v_task_status uuid;
  v_client_active uuid;
  v_client_name text;
  it record;
begin
  if not (public.can_write('contratos') and public.can_write('financeiro')) then
    raise exception 'Sem permissão para ativar contratos';
  end if;

  select * into c
    from public.contracts
   where id = p_contract
     and company_id = public.my_company_id()
   for update;
  if not found then raise exception 'Contrato não encontrado'; end if;
  if c.status <> 'rascunho' then raise exception 'Só contratos em rascunho podem ser ativados'; end if;
  if not exists (select 1 from public.contract_items where contract_id = c.id) then
    raise exception 'Adicione ao menos um serviço ao contrato';
  end if;

  if p_owner is not null and not exists (
    select 1 from public.profiles where id = p_owner and company_id = c.company_id
  ) then
    raise exception 'Responsável não pertence a esta empresa';
  end if;

  perform set_config('app.activating_contract', 'on', true);

  update public.contracts
     set status = 'ativo', activated_at = now(), activated_by = auth.uid(),
         start_date = coalesce(start_date, current_date)
   where id = c.id;

  select id into v_client_active
    from public.options
   where company_id = c.company_id and set_key = 'client_status' and label = 'Ativo'
   limit 1;

  update public.clients set status_id = coalesce(v_client_active, status_id)
   where id = c.client_id and company_id = c.company_id
  returning name into v_client_name;

  if c.lead_id is not null then
    update public.leads
       set client_id = c.client_id,
           stage_id = coalesce((select id from public.options where company_id = c.company_id and set_key = 'lead_stage' and label = 'Fechado' limit 1), stage_id)
     where id = c.lead_id and company_id = c.company_id;
  end if;

  select id into v_status_open from public.options where company_id = c.company_id and set_key = 'project_status' order by sort limit 1;
  select id into v_task_status from public.options where company_id = c.company_id and set_key = 'task_status' order by sort limit 1;

  insert into public.projects (company_id, client_id, contract_id, name, objective, owner_id, status_id, priority, start_date)
  values (c.company_id, c.client_id, c.id, 'Onboarding · ' || v_client_name, 'Colocar o cliente em operação',
          coalesce(p_owner, auth.uid()), v_status_open, 'alta', current_date)
  returning id into v_project;

  for it in
    select ti.title, ti.due_offset_days, ti.sort, t.service_id
      from public.checklist_template_items ti
      join public.checklist_templates t on t.id = ti.template_id and t.active
     where t.company_id = c.company_id
       and (t.service_id is null
         or t.service_id in (select service_id from public.contract_items where contract_id = c.id))
     order by (t.service_id is not null), ti.sort
  loop
    insert into public.tasks (company_id, project_id, client_id, title, owner_id, status_id, start_date, due_date)
    values (c.company_id, v_project, c.client_id, it.title, coalesce(p_owner, auth.uid()), v_task_status, current_date,
            case when it.due_offset_days is not null then current_date + it.due_offset_days end);
  end loop;

  return v_project;
end $$;

create or replace function public.generate_next_recurring_task() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_freq   text;
  v_step   interval;
  v_status uuid;
  v_next   uuid;
  v_start  date;
  v_due    date;
begin
  if new.done_at is null or old.done_at is not null then return null; end if;
  if new.parent_id is not null or new.recurrence is null then return null; end if;

  v_freq := new.recurrence->>'freq';
  if v_freq not in ('daily', 'weekly', 'monthly') then return null; end if;

  if exists (select 1 from public.tasks where recurrence_source_id = new.id) then
    return null;
  end if;

  v_step := case v_freq
    when 'daily'   then interval '1 day'
    when 'weekly'  then interval '7 days'
    else                interval '1 month'
  end;

  v_start := case when new.start_date is not null then (new.start_date + v_step)::date else current_date end;
  v_due   := case when new.due_date   is not null then (new.due_date   + v_step)::date else null end;

  select id into v_status
    from public.options
   where company_id = new.company_id and set_key = 'task_status' and not is_final and active
   order by sort
   limit 1;

  insert into public.tasks (
    company_id, project_id, client_id, title, description, owner_id, status_id, priority,
    start_date, due_date, effort_hours, recurrence, recurrence_source_id, created_by
  )
  values (
    new.company_id, new.project_id, new.client_id, new.title, new.description, new.owner_id, v_status, new.priority,
    v_start, v_due, new.effort_hours, new.recurrence, new.id, coalesce(auth.uid(), new.created_by)
  )
  returning id into v_next;

  insert into public.task_collaborators (company_id, task_id, profile_id)
  select new.company_id, v_next, profile_id
    from public.task_collaborators
   where task_id = new.id
  on conflict do nothing;

  insert into public.task_checklist (company_id, task_id, title, done, sort)
  select new.company_id, v_next, title, false, sort
    from public.task_checklist
   where task_id = new.id;

  return null;
end $$;

-- Notificações estritamente dentro da mesma empresa
drop function if exists public.notify(uuid, text, text, text, text, text, text, boolean);
create or replace function public.notify(
  p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_source text,
  p_module text default null, p_allow_self boolean default false, p_company uuid default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_company uuid;
begin
  if p_user is null then return; end if;
  if not p_allow_self and p_user = auth.uid() then return; end if;

  select p.company_id into v_company
    from public.profiles p
    join public.companies c on c.id = p.company_id
   where p.id = p_user and p.active and c.active;
  if v_company is null then return; end if;

  if p_company is not null and v_company is distinct from p_company then return; end if;
  if p_module is not null and not public.user_can_read(p_user, p_module) then return; end if;

  insert into public.notifications (company_id, user_id, kind, title, body, link, source)
  values (v_company, p_user, p_kind, left(p_title, 200), left(p_body, 400), p_link, p_source)
  on conflict (user_id, source) where source is not null do nothing;
end $$;

create or replace function public.notify_task() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_link text := '/projetos?tarefa=' || new.id;
begin
  if coalesce(current_setting('app.activating_contract', true), '') = 'on' then return null; end if;

  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    perform public.notify(new.owner_id, 'task_assigned', public.actor_name() || ' atribuiu uma tarefa a você',
      new.title || coalesce(' · vence ' || to_char(new.due_date, 'DD/MM'), ''), v_link,
      'task_assigned:' || new.id || ':' || new.owner_id, 'projetos', false, new.company_id);
  end if;

  if tg_op = 'UPDATE' and new.done_at is not null and old.done_at is null and new.created_by is not null then
    perform public.notify(new.created_by, 'task_done', public.actor_name() || ' concluiu uma tarefa', new.title, v_link,
      'task_done:' || new.id || ':' || to_char(new.done_at, 'YYYYMMDDHH24MISS'), 'projetos', false, new.company_id);
  end if;
  return null;
end $$;

create or replace function public.notify_task_collaborator() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_title text; v_company uuid;
begin
  select title, company_id into v_title, v_company from public.tasks where id = new.task_id;
  perform public.notify(new.profile_id, 'task_shared', public.actor_name() || ' incluiu você em uma tarefa', v_title,
    '/projetos?tarefa=' || new.task_id, 'task_shared:' || new.task_id || ':' || new.profile_id, 'projetos', false, v_company);
  return null;
end $$;

create or replace function public.notify_project() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    perform public.notify(new.owner_id, 'project_assigned',
      case when coalesce(current_setting('app.activating_contract', true), '') = 'on'
           then 'Novo onboarding sob sua responsabilidade' else public.actor_name() || ' deixou um projeto com você' end,
      new.name, '/projetos?aba=projetos&projeto=' || new.id, 'project_assigned:' || new.id || ':' || new.owner_id,
      'projetos', false, new.company_id);
  end if;
  return null;
end $$;

create or replace function public.notify_project_member() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text; v_company uuid;
begin
  select name, company_id into v_name, v_company from public.projects where id = new.project_id;
  perform public.notify(new.profile_id, 'project_member', public.actor_name() || ' incluiu você em um projeto', v_name,
    '/projetos?aba=projetos&projeto=' || new.project_id, 'project_member:' || new.project_id || ':' || new.profile_id,
    'projetos', false, v_company);
  return null;
end $$;

create or replace function public.notify_content() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_link text := '/conteudo?conteudo=' || new.id;
  v_status text;
  v_stamp text := to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS');
begin
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    perform public.notify(new.owner_id, 'content_assigned', public.actor_name() || ' deixou um conteúdo com você', new.title,
      v_link, 'content_assigned:' || new.id || ':' || new.owner_id, 'producao', false, new.company_id);
  end if;
  if new.reviewer_id is not null and (tg_op = 'INSERT' or new.reviewer_id is distinct from old.reviewer_id) then
    perform public.notify(new.reviewer_id, 'content_review', public.actor_name() || ' indicou você para revisar', new.title,
      v_link, 'content_review:' || new.id || ':' || new.reviewer_id, 'producao', false, new.company_id);
  end if;
  if tg_op = 'UPDATE' and new.status_id is distinct from old.status_id then
    select label into v_status from public.options where id = new.status_id;
    perform public.notify(new.owner_id, 'content_status', new.title || ' → ' || coalesce(v_status, 'novo status'),
      'Alterado por ' || public.actor_name(), v_link, 'content_status:' || new.id || ':' || v_stamp, 'producao', false, new.company_id);
    if new.reviewer_id is distinct from new.owner_id then
      perform public.notify(new.reviewer_id, 'content_status', new.title || ' → ' || coalesce(v_status, 'novo status'),
        'Alterado por ' || public.actor_name(), v_link, 'content_status:' || new.id || ':' || v_stamp, 'producao', false, new.company_id);
    end if;
  end if;
  return null;
end $$;

create or replace function public.notify_lead() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    perform public.notify(new.owner_id, 'lead_assigned', public.actor_name() || ' passou um lead para você',
      new.name || coalesce(' · ' || new.company, ''), '/comercial?lead=' || new.id,
      'lead_assigned:' || new.id || ':' || new.owner_id, 'crm', false, new.company_id);
  end if;
  return null;
end $$;

create or replace function public.notify_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_body text := to_char(new.date, 'DD/MM') || coalesce(' às ' || to_char(new.time, 'HH24:MI'), '');
  r record;
begin
  if new.profile_id is not null then
    perform public.notify(new.profile_id, 'event', public.actor_name() || ' marcou um compromisso para você: ' || new.title,
      v_body, '/agenda', 'event:' || new.id || ':' || new.profile_id, 'dashboard', false, new.company_id);
  elsif tg_op = 'INSERT' then
    -- Apenas usuários ativos DA MESMA EMPRESA
    for r in select id from public.profiles where active and company_id = new.company_id loop
      perform public.notify(r.id, 'event', 'Compromisso da equipe: ' || new.title, v_body, '/agenda',
        'event:' || new.id || ':' || r.id, 'dashboard', false, new.company_id);
    end loop;
  end if;
  return null;
end $$;

create or replace function public.notify_strategy() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    perform public.notify(new.owner_id, 'strategy_assigned', public.actor_name() || ' deixou uma estratégia com você',
      new.title, '/estrategia?estrategia=' || new.id, 'strategy_assigned:' || new.id || ':' || new.owner_id,
      'estrategia', false, new.company_id);
  end if;
  return null;
end $$;

create or replace function public.notify_comment() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_title text; v_link text; v_module text; v_company uuid;
  v_people uuid[] := '{}';
  v_body text := public.actor_name() || ': ' || left(regexp_replace(new.body, '\s+', ' ', 'g'), 160);
  p uuid;
begin
  case new.entity
    when 'task' then
      select t.title, t.company_id, array_remove(array[t.owner_id, t.created_by], null) || coalesce(array_agg(c.profile_id) filter (where c.profile_id is not null), '{}')
        into v_title, v_company, v_people
        from public.tasks t left join public.task_collaborators c on c.task_id = t.id where t.id = new.entity_id group by t.id;
      v_link := '/projetos?tarefa=' || new.entity_id; v_module := 'projetos';
    when 'project' then
      select pr.name, pr.company_id, array_remove(array[pr.owner_id, pr.created_by], null) || coalesce(array_agg(m.profile_id) filter (where m.profile_id is not null), '{}')
        into v_title, v_company, v_people
        from public.projects pr left join public.project_members m on m.project_id = pr.id where pr.id = new.entity_id group by pr.id;
      v_link := '/projetos?aba=projetos&projeto=' || new.entity_id; v_module := 'projetos';
    when 'lead' then
      select name, company_id, array_remove(array[owner_id, created_by], null) into v_title, v_company, v_people from public.leads where id = new.entity_id;
      v_link := '/comercial?lead=' || new.entity_id; v_module := 'crm';
    when 'client' then
      select name, company_id, array_remove(array[created_by], null) into v_title, v_company, v_people from public.clients where id = new.entity_id;
      v_link := '/clientes/' || new.entity_id; v_module := 'clientes';
    when 'content' then
      select title, company_id, array_remove(array[owner_id, reviewer_id, created_by], null) into v_title, v_company, v_people from public.contents where id = new.entity_id;
      v_link := '/conteudo?conteudo=' || new.entity_id; v_module := 'producao';
    when 'strategy' then
      select title, company_id, array_remove(array[owner_id, created_by], null) into v_title, v_company, v_people from public.strategies where id = new.entity_id;
      v_link := '/estrategia?estrategia=' || new.entity_id; v_module := 'estrategia';
    else return null;
  end case;

  foreach p in array coalesce((select array_agg(distinct x) from unnest(v_people) x), '{}'::uuid[]) loop
    perform public.notify(p, 'comment', 'Novo comentário em ' || coalesce(v_title, 'um registro'), v_body, v_link,
      'comment:' || new.id || ':' || p, v_module, false, v_company);
  end loop;
  return null;
end $$;

create or replace function public.generate_my_notifications() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me uuid := auth.uid();
  v_company uuid := public.my_company_id();
  d date := current_date;
  r record;
  v_count int; v_sum numeric;
  v_before int; v_after int;
begin
  if me is null or v_company is null or not public.is_active_user() then return 0; end if;
  select count(*) into v_before from public.notifications where user_id = me and company_id = v_company;

  delete from public.notifications where user_id = me and company_id = v_company
    and ((read_at is not null and read_at < now() - interval '60 days') or created_at < now() - interval '180 days');

  if public.user_can_read(me, 'projetos') then
    for r in
      select t.id, t.title, t.due_date from public.tasks t
      where t.company_id = v_company and t.done_at is null and t.due_date is not null and t.due_date <= d + 1
        and (t.owner_id = me or exists (select 1 from public.task_collaborators c where c.task_id = t.id and c.profile_id = me))
    loop
      if r.due_date < d then
        perform public.notify(me, 'task_late', 'Tarefa atrasada', r.title || ' · venceu ' || to_char(r.due_date, 'DD/MM'),
          '/projetos?tarefa=' || r.id, 'task_late:' || r.id || ':' || r.due_date, null, true, v_company);
      elsif r.due_date = d then
        perform public.notify(me, 'task_due', 'Tarefa vence hoje', r.title, '/projetos?tarefa=' || r.id,
          'task_due:' || r.id || ':' || r.due_date, null, true, v_company);
      else
        perform public.notify(me, 'task_due', 'Tarefa vence amanhã', r.title, '/projetos?tarefa=' || r.id,
          'task_due_soon:' || r.id || ':' || r.due_date, null, true, v_company);
      end if;
    end loop;
  end if;

  if public.user_can_read(me, 'producao') then
    for r in
      select c.id, c.title, c.publish_time from public.contents c
      where c.company_id = v_company and c.posted_at is null and c.publish_date = d and (c.owner_id = me or c.reviewer_id = me)
    loop
      perform public.notify(me, 'content_publish', 'Publicação prevista para hoje',
        r.title || coalesce(' · ' || to_char(r.publish_time, 'HH24:MI'), ''), '/conteudo?conteudo=' || r.id,
        'content_publish:' || r.id || ':' || d, null, true, v_company);
    end loop;
  end if;

  if public.user_can_read(me, 'crm') then
    for r in
      select l.id, l.name, l.follow_up, l.next_action from public.leads l
      join public.options o on o.id = l.stage_id
      where l.company_id = v_company and l.owner_id = me and l.follow_up is not null and l.follow_up <= d and not o.is_final
    loop
      perform public.notify(me, 'lead_followup', case when r.follow_up < d then 'Retorno de lead atrasado' else 'Retorno de lead hoje' end,
        r.name || coalesce(' · ' || r.next_action, ''), '/comercial?lead=' || r.id,
        'lead_followup:' || r.id || ':' || r.follow_up, null, true, v_company);
    end loop;
  end if;

  if public.user_can_read(me, 'contratos') then
    for r in
      select k.id, cl.name as client_name,
             (k.start_date + make_interval(months => k.min_months))::date as min_end,
             k.notice_days
      from public.contracts k
      join public.clients cl on cl.id = k.client_id
      where k.company_id = v_company
        and k.status = 'ativo'
        and k.start_date is not null
        and k.min_months is not null
        and (k.start_date + make_interval(months => k.min_months))::date >= d - 30
        and (
          (k.start_date + make_interval(months => k.min_months))::date <= d + 30
          or ((k.start_date + make_interval(months => k.min_months))::date - coalesce(k.notice_days, 0)) <= d + 15
        )
    loop
      perform public.notify(
        me, 'contract_ending',
        case when r.min_end < d then 'Prazo mínimo de contrato vencido' else 'Contrato perto do fim do prazo mínimo' end,
        r.client_name || ' · até ' || to_char(r.min_end, 'DD/MM/YYYY') ||
          case when r.notice_days is not null then ' (aviso ' || r.notice_days || 'd)' else '' end,
        '/contratos/' || r.id, 'contract_ending:' || r.id || ':' || r.min_end, null, true, v_company
      );
    end loop;
  end if;

  if public.user_can_read(me, 'financeiro') then
    select count(*), coalesce(sum(amount), 0) into v_count, v_sum from public.payments
      where company_id = v_company and status = 'previsto' and due_date < d;
    if v_count > 0 then
      perform public.notify(me, 'pay_late', v_count || ' recebimento(s) em atraso',
        'Total de R$ ' || to_char(v_sum, 'FM999G999G990D00'), '/financeiro', 'pay_late:' || d, null, true, v_company);
    end if;
    select count(*), coalesce(sum(amount), 0) into v_count, v_sum from public.bills
      where company_id = v_company and status = 'aberto' and due_date <= d + 3;
    if v_count > 0 then
      perform public.notify(me, 'bills_due', v_count || ' conta(s) a pagar vencendo ou vencida(s)',
        'Total de R$ ' || to_char(v_sum, 'FM999G999G990D00') || ' até ' || to_char(d + 3, 'DD/MM'),
        '/financeiro?aba=pagar', 'bills_due:' || d, null, true, v_company);
    end if;
  end if;

  select count(*) into v_after from public.notifications where user_id = me and company_id = v_company;
  return greatest(v_after - v_before, 0);
end $$;

-- ---------------------------------------------------------------------
-- 8. Aprovação pública de conteúdo por token (permanece 100% pública para anon)
-- ---------------------------------------------------------------------
drop function if exists public.get_content_for_approval(text);
create or replace function public.get_content_for_approval(p_token text)
returns table(
  content_id    uuid,
  title         text,
  client_name   text,
  company_name  text,
  format_label  text,
  status_label  text,
  status_color  text,
  channel       text,
  objective     text,
  caption       text,
  links         text,
  publish_date  date,
  publish_time  time,
  expires_at    timestamptz,
  decision      text,
  reviewer_name text,
  feedback      text,
  decided_at    timestamptz
)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.id, c.title, cl.name, co.name, fmt.label, st.label, st.color,
         c.channel, c.objective, c.caption, c.links, c.publish_date, c.publish_time,
         l.expires_at, a.decision, a.reviewer_name, a.comment, a.created_at
    from public.content_approval_links l
    join public.contents c on c.id = l.content_id
    join public.companies co on co.id = c.company_id and co.active
    left join public.clients cl on cl.id = c.client_id
    left join public.options fmt on fmt.id = c.format_id
    left join public.options st on st.id = c.status_id
    left join public.content_approvals a on a.link_id = l.id
   where l.token = trim(p_token)
     and l.revoked_at is null
     and l.expires_at > now()
$$;

create or replace function public.submit_content_approval(
  p_token         text,
  p_decision      text,
  p_reviewer_name text,
  p_comment       text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_link    public.content_approval_links%rowtype;
  v_content public.contents%rowtype;
  v_name    text := trim(coalesce(p_reviewer_name, ''));
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_status  uuid;
  v_kind    text;
  v_title   text;
begin
  if p_decision not in ('aprovado', 'ajustes') then
    raise exception 'Decisão inválida';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 120 then
    raise exception 'Informe seu nome';
  end if;
  if p_decision = 'ajustes' and v_comment is null then
    raise exception 'Descreva os ajustes desejados';
  end if;

  select * into v_link
    from public.content_approval_links
   where token = trim(coalesce(p_token, ''))
   for update;

  if not found or v_link.revoked_at is not null or v_link.expires_at <= now() then
    raise exception 'Link de aprovação inválido ou expirado';
  end if;
  if exists (select 1 from public.content_approvals where link_id = v_link.id) then
    raise exception 'Este link de aprovação já foi respondido';
  end if;

  select * into v_content from public.contents where id = v_link.content_id;
  if not found then
    raise exception 'Conteúdo não encontrado';
  end if;
  if not exists (select 1 from public.companies where id = v_content.company_id and active) then
    raise exception 'Empresa indisponível para aprovação';
  end if;

  insert into public.content_approvals (company_id, link_id, content_id, decision, reviewer_name, comment)
  values (v_content.company_id, v_link.id, v_content.id, p_decision, v_name, v_comment);

  select id into v_status
    from public.options
   where company_id = v_content.company_id
     and set_key = 'content_status'
     and label = case when p_decision = 'aprovado' then 'Aprovado' else 'Ajustes' end
   limit 1;

  if v_status is not null and v_status is distinct from v_content.status_id then
    update public.contents set status_id = v_status where id = v_content.id;
  end if;

  v_kind  := case when p_decision = 'aprovado' then 'content_approved' else 'content_changes' end;
  v_title := case when p_decision = 'aprovado'
    then v_name || ' aprovou: ' || v_content.title
    else v_name || ' pediu ajustes em ' || v_content.title
  end;

  perform public.notify(
    v_content.owner_id, v_kind, v_title, coalesce(v_comment, 'Aprovado pelo link externo'),
    '/conteudo?conteudo=' || v_content.id,
    v_kind || ':' || v_link.id || ':' || coalesce(v_content.owner_id::text, ''),
    'producao', true, v_content.company_id
  );
  if v_content.reviewer_id is distinct from v_content.owner_id then
    perform public.notify(
      v_content.reviewer_id, v_kind, v_title, coalesce(v_comment, 'Aprovado pelo link externo'),
      '/conteudo?conteudo=' || v_content.id,
      v_kind || ':' || v_link.id || ':' || coalesce(v_content.reviewer_id::text, ''),
      'producao', true, v_content.company_id
    );
  end if;
end $$;

revoke execute on function public.get_content_for_approval(text), public.submit_content_approval(text, text, text, text) from public;
grant execute on function public.get_content_for_approval(text), public.submit_content_approval(text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 9. Triggers de escopo de empresa em tabelas operacionais + políticas RLS isoladas
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'roles','role_permissions','user_permissions','options','services','service_offers',
    'offer_prices','checklist_templates','checklist_template_items','clients','client_briefings',
    'campaigns','campaign_budgets','strategies','leads','lead_values','contracts','contract_items',
    'payments','bills','projects','project_members','tasks','task_collaborators','task_dependencies',
    'task_checklist','contents','content_approval_links','comments','events','push_subscriptions'
  ]
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_guard_company_scope', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.guard_company_scope()', t || '_guard_company_scope', t);
  end loop;
end $$;

-- Políticas da tabela companies
alter table public.companies enable row level security;
revoke all on public.companies from anon;
grant select, insert, update on public.companies to authenticated;
grant all on public.companies to service_role;

create policy "ler própria empresa ou super-admin" on public.companies for select to authenticated
  using (id = (select p.company_id from public.profiles p where p.id = auth.uid()) or public.is_super_admin());
create policy "editar própria empresa ou super-admin" on public.companies for update to authenticated
  using ((id = public.my_company_id() and public.is_admin()) or public.is_super_admin())
  with check ((id = public.my_company_id() and public.is_admin()) or public.is_super_admin());
create policy "super-admin cria empresa" on public.companies for insert to authenticated
  with check (public.is_super_admin());

-- Regrava TODAS as políticas das tabelas com isolamento estrito company_id = public.my_company_id()
do $$
declare r record;
begin
  for r in
    select tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and tablename <> 'companies'
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy "ler módulos" on public.modules for select to authenticated
  using (public.is_active_user());

create policy "ler cargos" on public.roles for select to authenticated
  using (public.is_active_user() and company_id = public.my_company_id());
create policy "admin altera cargos" on public.roles for all to authenticated
  using (public.is_admin() and company_id = public.my_company_id())
  with check (public.is_admin() and company_id = public.my_company_id());

create policy "ler permissões de cargo" on public.role_permissions for select to authenticated
  using (public.is_active_user() and company_id = public.my_company_id());
create policy "admin altera permissões de cargo" on public.role_permissions for all to authenticated
  using (public.is_admin() and company_id = public.my_company_id())
  with check (public.is_admin() and company_id = public.my_company_id());

create policy "ler permissões próprias ou admin" on public.user_permissions for select to authenticated
  using (company_id = public.my_company_id() and (user_id = auth.uid() or public.is_admin()));
create policy "admin altera permissões de usuário" on public.user_permissions for all to authenticated
  using (public.is_admin() and company_id = public.my_company_id() and public.same_company_record('profiles', user_id))
  with check (public.is_admin() and company_id = public.my_company_id() and public.same_company_record('profiles', user_id));

create policy "ler perfis" on public.profiles for select to authenticated
  using (id = auth.uid() or (public.is_active_user() and company_id = public.my_company_id()));
create policy "editar próprio perfil ou admin" on public.profiles for update to authenticated
  using (company_id = public.my_company_id() and (id = auth.uid() or public.is_admin()))
  with check (company_id = public.my_company_id() and (id = auth.uid() or public.is_admin()));

create policy "ler contatos da equipe" on public.profile_details for select to authenticated
  using (id = auth.uid() or (public.can_read('equipe') and company_id = public.my_company_id()));
create policy "editar contatos" on public.profile_details for update to authenticated
  using (company_id = public.my_company_id() and (id = auth.uid() or public.can_write_all('equipe')))
  with check (company_id = public.my_company_id() and (id = auth.uid() or public.can_write_all('equipe')));

create policy "admin lê auditoria" on public.audit_log for select to authenticated
  using (public.is_admin() and company_id = public.my_company_id());

create policy "ler opções" on public.options for select to authenticated
  using (public.is_active_user() and company_id = public.my_company_id());
create policy "admin altera opções" on public.options for all to authenticated
  using (public.can_write_all('configuracoes') and company_id = public.my_company_id())
  with check (public.can_write_all('configuracoes') and company_id = public.my_company_id());

create policy "ler serviços" on public.services for select to authenticated
  using (public.is_active_user() and company_id = public.my_company_id());
create policy "config altera serviços" on public.services for all to authenticated
  using (public.can_write_all('configuracoes') and company_id = public.my_company_id())
  with check (public.can_write_all('configuracoes') and company_id = public.my_company_id());

create policy "ler ofertas" on public.service_offers for select to authenticated
  using (public.is_active_user() and company_id = public.my_company_id());
create policy "config altera ofertas" on public.service_offers for all to authenticated
  using (public.can_write_all('configuracoes') and company_id = public.my_company_id()
    and exists (select 1 from public.services s where s.id = service_id and s.company_id = public.my_company_id()))
  with check (public.can_write_all('configuracoes') and company_id = public.my_company_id()
    and exists (select 1 from public.services s where s.id = service_id and s.company_id = public.my_company_id()));

create policy "financeiro lê preços" on public.offer_prices for select to authenticated
  using (public.can_read('financeiro') and company_id = public.my_company_id());
create policy "financeiro+config altera preços" on public.offer_prices for all to authenticated
  using (public.can_write('financeiro') and public.can_read('configuracoes') and company_id = public.my_company_id()
    and exists (select 1 from public.service_offers o where o.id = offer_id and o.company_id = public.my_company_id()))
  with check (public.can_write('financeiro') and public.can_read('configuracoes') and company_id = public.my_company_id()
    and exists (select 1 from public.service_offers o where o.id = offer_id and o.company_id = public.my_company_id()));

create policy "ler modelos de checklist" on public.checklist_templates for select to authenticated
  using (public.is_active_user() and company_id = public.my_company_id());
create policy "config altera modelos" on public.checklist_templates for all to authenticated
  using (public.can_write_all('configuracoes') and company_id = public.my_company_id())
  with check (public.can_write_all('configuracoes') and company_id = public.my_company_id()
    and (service_id is null or exists (select 1 from public.services s where s.id = service_id and s.company_id = public.my_company_id())));

create policy "ler itens de checklist" on public.checklist_template_items for select to authenticated
  using (public.is_active_user() and company_id = public.my_company_id());
create policy "config altera itens" on public.checklist_template_items for all to authenticated
  using (public.can_write_all('configuracoes') and company_id = public.my_company_id()
    and exists (select 1 from public.checklist_templates t where t.id = template_id and t.company_id = public.my_company_id()))
  with check (public.can_write_all('configuracoes') and company_id = public.my_company_id()
    and exists (select 1 from public.checklist_templates t where t.id = template_id and t.company_id = public.my_company_id()));

create policy "ler clientes" on public.clients for select to authenticated
  using (public.can_read('clientes') and company_id = public.my_company_id());
create policy "criar clientes" on public.clients for insert to authenticated
  with check (public.can_write('clientes') and company_id = public.my_company_id());
create policy "editar clientes" on public.clients for update to authenticated
  using (public.can_write('clientes') and company_id = public.my_company_id())
  with check (public.can_write('clientes') and company_id = public.my_company_id());
create policy "excluir clientes" on public.clients for delete to authenticated
  using (public.can_delete('clientes') and company_id = public.my_company_id());

create policy "ler briefings" on public.client_briefings for select to authenticated
  using (public.can_read('clientes') and company_id = public.my_company_id());
create policy "alterar briefings" on public.client_briefings for insert to authenticated
  with check (public.can_write('clientes') and company_id = public.my_company_id()
    and exists (select 1 from public.clients c where c.id = client_id and c.company_id = public.my_company_id()));
create policy "editar briefings" on public.client_briefings for update to authenticated
  using (public.can_write('clientes') and company_id = public.my_company_id())
  with check (public.can_write('clientes') and company_id = public.my_company_id());
create policy "excluir briefings" on public.client_briefings for delete to authenticated
  using (public.can_delete('clientes') and company_id = public.my_company_id());

create policy "ler campanhas" on public.campaigns for select to authenticated
  using (public.can_read('clientes') and company_id = public.my_company_id());
create policy "criar campanhas" on public.campaigns for insert to authenticated
  with check (public.can_write('clientes') and company_id = public.my_company_id()
    and exists (select 1 from public.clients c where c.id = client_id and c.company_id = public.my_company_id()));
create policy "editar campanhas" on public.campaigns for update to authenticated
  using (public.can_write('clientes') and company_id = public.my_company_id())
  with check (public.can_write('clientes') and company_id = public.my_company_id()
    and exists (select 1 from public.clients c where c.id = client_id and c.company_id = public.my_company_id()));
create policy "excluir campanhas" on public.campaigns for delete to authenticated
  using (public.can_delete('clientes') and company_id = public.my_company_id());

create policy "financeiro lê verba de campanha" on public.campaign_budgets for select to authenticated
  using (public.can_read('financeiro') and public.can_read('clientes') and company_id = public.my_company_id());
create policy "financeiro altera verba de campanha" on public.campaign_budgets for all to authenticated
  using (public.can_write('financeiro') and public.can_write('clientes') and company_id = public.my_company_id()
    and exists (select 1 from public.campaigns ca where ca.id = campaign_id and ca.company_id = public.my_company_id()))
  with check (public.can_write('financeiro') and public.can_write('clientes') and company_id = public.my_company_id()
    and exists (select 1 from public.campaigns ca where ca.id = campaign_id and ca.company_id = public.my_company_id()));

create policy "ler estratégias" on public.strategies for select to authenticated
  using (company_id = public.my_company_id()
    and (public.can_read_all('estrategia') or (public.can_read('estrategia') and public.is_strategy_mine(strategies))));
create policy "criar estratégias" on public.strategies for insert to authenticated
  with check (company_id = public.my_company_id()
    and (public.can_write_all('estrategia') or (public.can_write('estrategia') and coalesce(owner_id, auth.uid()) = auth.uid()))
    and public.same_company_record('clients', client_id));
create policy "editar estratégias" on public.strategies for update to authenticated
  using (company_id = public.my_company_id()
    and (public.can_write_all('estrategia') or (public.can_write('estrategia') and public.is_strategy_mine(strategies))))
  with check (company_id = public.my_company_id() and public.can_write('estrategia')
    and public.same_company_record('clients', client_id));
create policy "excluir estratégias" on public.strategies for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('estrategia')
    and (public.can_read_all('estrategia') or created_by = auth.uid()));

create policy "ler leads" on public.leads for select to authenticated
  using (company_id = public.my_company_id()
    and (public.can_read_all('crm') or (public.can_read('crm') and (owner_id = auth.uid() or created_by = auth.uid()))));
create policy "criar leads" on public.leads for insert to authenticated
  with check (company_id = public.my_company_id() and public.can_write('crm')
    and public.same_company_record('clients', client_id));
create policy "editar leads" on public.leads for update to authenticated
  using (company_id = public.my_company_id()
    and (public.can_write_all('crm') or (public.can_write('crm') and (owner_id = auth.uid() or created_by = auth.uid()))))
  with check (company_id = public.my_company_id() and public.can_write('crm'));
create policy "excluir leads" on public.leads for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('crm'));

create policy "financeiro lê valor de lead" on public.lead_values for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('financeiro') and public.can_read('crm'));
create policy "financeiro altera valor de lead" on public.lead_values for all to authenticated
  using (company_id = public.my_company_id() and public.can_write('financeiro') and public.can_write('crm')
    and exists (select 1 from public.leads l where l.id = lead_id and l.company_id = public.my_company_id()))
  with check (company_id = public.my_company_id() and public.can_write('financeiro') and public.can_write('crm')
    and exists (select 1 from public.leads l where l.id = lead_id and l.company_id = public.my_company_id()));

create policy "ler contratos" on public.contracts for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('contratos'));
create policy "criar contratos" on public.contracts for insert to authenticated
  with check (company_id = public.my_company_id() and public.can_write('contratos')
    and public.same_company_record('clients', client_id) and public.same_company_record('leads', lead_id));
create policy "editar contratos" on public.contracts for update to authenticated
  using (company_id = public.my_company_id() and public.can_write('contratos'))
  with check (company_id = public.my_company_id() and public.can_write('contratos')
    and public.same_company_record('clients', client_id) and public.same_company_record('leads', lead_id));
create policy "excluir contratos" on public.contracts for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('contratos') and status = 'rascunho');

create policy "ler itens de contrato" on public.contract_items for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('contratos') and public.can_read('financeiro'));
create policy "alterar itens de contrato" on public.contract_items for all to authenticated
  using (company_id = public.my_company_id()
    and (public.is_admin() or (public.can_write('contratos') and public.can_write('financeiro')
      and exists (select 1 from public.contracts c where c.id = contract_id and c.company_id = public.my_company_id() and c.status = 'rascunho'))))
  with check (company_id = public.my_company_id()
    and public.same_company_record('services', service_id) and public.same_company_record('service_offers', offer_id)
    and (public.is_admin() or (public.can_write('contratos') and public.can_write('financeiro')
      and exists (select 1 from public.contracts c where c.id = contract_id and c.company_id = public.my_company_id() and c.status = 'rascunho'))));

create policy "ler pagamentos" on public.payments for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('financeiro'));
create policy "alterar pagamentos" on public.payments for all to authenticated
  using (company_id = public.my_company_id() and public.can_write('financeiro'))
  with check (company_id = public.my_company_id() and public.can_write('financeiro')
    and public.same_company_record('contracts', contract_id));

create policy "financeiro lê contas a pagar" on public.bills for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('financeiro'));
create policy "financeiro cria contas a pagar" on public.bills for insert to authenticated
  with check (company_id = public.my_company_id() and public.can_write('financeiro'));
create policy "financeiro edita contas a pagar" on public.bills for update to authenticated
  using (company_id = public.my_company_id() and public.can_write('financeiro'))
  with check (company_id = public.my_company_id() and public.can_write('financeiro'));
create policy "financeiro exclui contas a pagar" on public.bills for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('financeiro'));

create policy "ler projetos" on public.projects for select to authenticated
  using (company_id = public.my_company_id()
    and (public.can_read_all('projetos') or (public.can_read('projetos') and public.is_project_mine(id))));
create policy "criar projetos" on public.projects for insert to authenticated
  with check (company_id = public.my_company_id() and public.can_write_all('projetos')
    and public.same_company_record('clients', client_id) and public.same_company_record('services', service_id));
create policy "editar projetos" on public.projects for update to authenticated
  using (company_id = public.my_company_id()
    and (public.can_write_all('projetos') or (public.can_write('projetos') and public.is_project_mine(id))))
  with check (company_id = public.my_company_id() and public.can_write('projetos')
    and public.same_company_record('clients', client_id) and public.same_company_record('services', service_id));
create policy "excluir projetos" on public.projects for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('projetos') and public.can_read_all('projetos'));

create policy "ler membros" on public.project_members for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('projetos'));
create policy "alterar membros" on public.project_members for all to authenticated
  using (company_id = public.my_company_id() and public.can_write_all('projetos'))
  with check (company_id = public.my_company_id() and public.can_write_all('projetos')
    and exists (select 1 from public.projects p where p.id = project_id and p.company_id = public.my_company_id()));

create policy "ler tarefas" on public.tasks for select to authenticated
  using (company_id = public.my_company_id()
    and (public.can_read_all('projetos') or (public.can_read('projetos') and public.is_task_mine(tasks))));
create policy "criar tarefas" on public.tasks for insert to authenticated
  with check (company_id = public.my_company_id()
    and (public.can_write_all('projetos') or (public.can_write('projetos') and coalesce(owner_id, auth.uid()) = auth.uid()))
    and public.same_company_record('clients', client_id) and public.same_company_record('projects', project_id));
create policy "editar tarefas" on public.tasks for update to authenticated
  using (company_id = public.my_company_id()
    and (public.can_write_all('projetos') or (public.can_write('projetos') and public.is_task_mine(tasks))))
  with check (company_id = public.my_company_id() and public.can_write('projetos')
    and public.same_company_record('clients', client_id) and public.same_company_record('projects', project_id));
create policy "excluir tarefas" on public.tasks for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('projetos')
    and (public.can_read_all('projetos') or created_by = auth.uid()));

create policy "ler colaboradores" on public.task_collaborators for select to authenticated
  using (company_id = public.my_company_id() and exists (select 1 from public.tasks t where t.id = task_id));
create policy "alterar colaboradores" on public.task_collaborators for all to authenticated
  using (company_id = public.my_company_id()
    and (public.can_write_all('projetos') or (public.can_write('projetos')
      and exists (select 1 from public.tasks t where t.id = task_id and t.company_id = public.my_company_id() and (t.owner_id = auth.uid() or t.created_by = auth.uid())))))
  with check (company_id = public.my_company_id()
    and public.same_company_record('profiles', profile_id)
    and (public.can_write_all('projetos') or (public.can_write('projetos')
      and exists (select 1 from public.tasks t where t.id = task_id and t.company_id = public.my_company_id() and (t.owner_id = auth.uid() or t.created_by = auth.uid())))));

create policy "ler dependências" on public.task_dependencies for select to authenticated
  using (company_id = public.my_company_id() and exists (select 1 from public.tasks t where t.id = task_id));
create policy "alterar dependências" on public.task_dependencies for all to authenticated
  using (company_id = public.my_company_id()
    and (public.can_write_all('projetos') or (public.can_write('projetos')
      and exists (select 1 from public.tasks t where t.id = task_id and t.company_id = public.my_company_id() and (t.owner_id = auth.uid() or t.created_by = auth.uid())))))
  with check (company_id = public.my_company_id()
    and public.same_company_record('tasks', depends_on)
    and (public.can_write_all('projetos') or (public.can_write('projetos')
      and exists (select 1 from public.tasks t where t.id = task_id and t.company_id = public.my_company_id() and (t.owner_id = auth.uid() or t.created_by = auth.uid())))));

create policy "ler checklist" on public.task_checklist for select to authenticated
  using (company_id = public.my_company_id() and exists (select 1 from public.tasks t where t.id = task_id));
create policy "alterar checklist" on public.task_checklist for all to authenticated
  using (company_id = public.my_company_id() and public.can_write('projetos')
    and exists (select 1 from public.tasks t where t.id = task_id and t.company_id = public.my_company_id()))
  with check (company_id = public.my_company_id() and public.can_write('projetos')
    and exists (select 1 from public.tasks t where t.id = task_id and t.company_id = public.my_company_id()));

create policy "ler conteúdos" on public.contents for select to authenticated
  using (company_id = public.my_company_id()
    and (public.can_read_all('producao') or (public.can_read('producao') and public.is_content_mine(contents))));
create policy "criar conteúdos" on public.contents for insert to authenticated
  with check (company_id = public.my_company_id()
    and (public.can_write_all('producao') or (public.can_write('producao') and coalesce(owner_id, auth.uid()) = auth.uid()))
    and public.same_company_record('clients', client_id) and public.same_company_record('projects', project_id));
create policy "editar conteúdos" on public.contents for update to authenticated
  using (company_id = public.my_company_id()
    and (public.can_write_all('producao') or (public.can_write('producao') and public.is_content_mine(contents))))
  with check (company_id = public.my_company_id() and public.can_write('producao')
    and public.same_company_record('clients', client_id) and public.same_company_record('projects', project_id));
create policy "excluir conteúdos" on public.contents for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('producao')
    and (public.can_read_all('producao') or created_by = auth.uid()));

create policy "ler histórico de conteúdo" on public.content_history for select to authenticated
  using (company_id = public.my_company_id() and exists (select 1 from public.contents c where c.id = content_id));

create policy "ler links de aprovação" on public.content_approval_links for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('producao')
    and exists (select 1 from public.contents c where c.id = content_id and c.company_id = public.my_company_id()));
create policy "criar links de aprovação" on public.content_approval_links for insert to authenticated
  with check (company_id = public.my_company_id() and public.can_write('producao')
    and exists (select 1 from public.contents c where c.id = content_id and c.company_id = public.my_company_id()));
create policy "revogar links de aprovação" on public.content_approval_links for update to authenticated
  using (company_id = public.my_company_id() and public.can_write('producao')
    and exists (select 1 from public.contents c where c.id = content_id and c.company_id = public.my_company_id()))
  with check (company_id = public.my_company_id() and public.can_write('producao'));
create policy "excluir links de aprovação" on public.content_approval_links for delete to authenticated
  using (company_id = public.my_company_id() and public.can_delete('producao')
    and exists (select 1 from public.contents c where c.id = content_id and c.company_id = public.my_company_id()));

create policy "ler respostas de aprovação" on public.content_approvals for select to authenticated
  using (company_id = public.my_company_id() and public.can_read('producao')
    and exists (select 1 from public.contents c where c.id = content_id and c.company_id = public.my_company_id()));

create policy "ler comentários" on public.comments for select to authenticated
  using (company_id = public.my_company_id() and (
    case entity
      when 'task'     then exists (select 1 from public.tasks      x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'project'  then exists (select 1 from public.projects   x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'lead'     then exists (select 1 from public.leads      x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'client'   then exists (select 1 from public.clients    x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'content'  then exists (select 1 from public.contents   x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'strategy' then exists (select 1 from public.strategies x where x.id = entity_id and x.company_id = public.my_company_id())
    end
  ));
create policy "comentar" on public.comments for insert to authenticated
  with check (company_id = public.my_company_id() and author_id = auth.uid() and public.is_active_user() and (
    case entity
      when 'task'     then exists (select 1 from public.tasks      x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'project'  then exists (select 1 from public.projects   x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'lead'     then exists (select 1 from public.leads      x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'client'   then exists (select 1 from public.clients    x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'content'  then exists (select 1 from public.contents   x where x.id = entity_id and x.company_id = public.my_company_id())
      when 'strategy' then exists (select 1 from public.strategies x where x.id = entity_id and x.company_id = public.my_company_id())
    end
  ));
create policy "editar próprio comentário" on public.comments for update to authenticated
  using (company_id = public.my_company_id() and (author_id = auth.uid() or public.is_admin()))
  with check (company_id = public.my_company_id() and (author_id = auth.uid() or public.is_admin()));
create policy "excluir próprio comentário" on public.comments for delete to authenticated
  using (company_id = public.my_company_id() and (author_id = auth.uid() or public.is_admin()));

create policy "ler agenda" on public.events for select to authenticated
  using (company_id = public.my_company_id() and public.is_active_user());
create policy "criar evento" on public.events for insert to authenticated
  with check (company_id = public.my_company_id() and public.is_active_user()
    and (client_id is null or exists (select 1 from public.clients c where c.id = client_id and c.company_id = public.my_company_id()))
    and (profile_id is null or exists (select 1 from public.profiles p where p.id = profile_id and p.company_id = public.my_company_id())));
create policy "editar evento" on public.events for update to authenticated
  using (company_id = public.my_company_id() and (created_by = auth.uid() or public.is_admin()))
  with check (company_id = public.my_company_id() and (created_by = auth.uid() or public.is_admin()));
create policy "excluir evento" on public.events for delete to authenticated
  using (company_id = public.my_company_id() and (created_by = auth.uid() or public.is_admin()));

create policy "ler minhas notificações" on public.notifications for select to authenticated
  using (user_id = auth.uid() and company_id = public.my_company_id());
create policy "marcar como lida" on public.notifications for update to authenticated
  using (user_id = auth.uid() and company_id = public.my_company_id())
  with check (user_id = auth.uid() and company_id = public.my_company_id());
create policy "dispensar minhas notificações" on public.notifications for delete to authenticated
  using (user_id = auth.uid() and company_id = public.my_company_id());

create policy "gerenciar próprias inscrições push" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid() and company_id = public.my_company_id() and public.is_active_user())
  with check (user_id = auth.uid() and company_id = public.my_company_id() and public.is_active_user());

-- Atualiza content_history_log para gravar company_id do conteúdo
create or replace function public.content_history_log() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' or new.status_id is distinct from old.status_id then
    insert into public.content_history (company_id, content_id, actor, from_label, to_label)
    values (new.company_id, new.id, auth.uid(),
            case when tg_op = 'UPDATE' then (select label from public.options where id = old.status_id) end,
            (select label from public.options where id = new.status_id));
  end if;
  return new;
end $$;

-- Permissões de execução das funções (princípio do menor privilégio)
revoke execute on function public.my_company_id(), public.current_or_default_company_id(), public.is_super_admin(),
  public.guard_company(), public.guard_company_scope(), public.guard_profile(), public.guard_role_delete(),
  public.guard_role_permissions(), public.ensure_admin_exists(), public.seed_role_permissions(),
  public.generate_next_recurring_task(), public.audit(), public.content_history_log(),
  public.notify(uuid, text, text, text, text, text, text, boolean, uuid),
  public.notify_task(), public.notify_task_collaborator(), public.notify_project(), public.notify_project_member(),
  public.notify_content(), public.notify_lead(), public.notify_event(), public.notify_strategy(), public.notify_comment()
  from public, anon, authenticated;

grant execute on function public.my_company_id(), public.current_or_default_company_id(), public.is_super_admin(), public.same_company_record(text, uuid) to authenticated;

revoke execute on function public.seed_company_defaults(uuid) from public, anon, authenticated;
grant execute on function public.seed_company_defaults(uuid) to service_role;

grant execute on function public.get_content_for_approval(text), public.submit_content_approval(text, text, text, text) to anon, authenticated;
