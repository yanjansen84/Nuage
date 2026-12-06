import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('../migrations', import.meta.url))
const db = new PGlite()
const q = (s, p) => db.query(s, p)
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1 }

await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
`)
for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(`${dir}/${f}`, 'utf8'))
  console.log('aplicado', f)
}
// As permissões vêm só das migrations (como em produção). Conceder tudo de novo
// aqui escondia os revoke das migrations e deixava passar testes de acesso.

ok((await q("select count(*)::int n from roles")).rows[0].n === 1, 'sistema começa só com o cargo de administrador')

// Cenário: o administrador cria os cargos Designer e Financeiro e define as permissões
// (é o que ele faria em Configurações → Permissões).
await db.exec(`
insert into roles (key, name, sort) values ('designer','Designer',2), ('financeiro','Responsável financeiro',3);
update role_permissions set scope='all', can_write=false where role='designer' and module in ('clientes');
update role_permissions set scope='own', can_write=false where role='designer' and module='dashboard';
update role_permissions set scope='own', can_write=true where role='designer' and module in ('projetos','producao');
update role_permissions set scope='all', can_write=false where role='financeiro' and module in ('dashboard','clientes','configuracoes');
update role_permissions set scope='all', can_write=true where role='financeiro' and module='contratos';
update role_permissions set scope='all', can_write=true, can_delete=true where role='financeiro' and module='financeiro';
`)

const U = { ceo: '00000000-0000-0000-0000-000000000001', des: '00000000-0000-0000-0000-000000000002', fin: '00000000-0000-0000-0000-000000000003', novo: '00000000-0000-0000-0000-000000000004' }
await q(`insert into auth.users (id,email,raw_user_meta_data) values ($1,'ceo@x.com','{"name":"Magno CEO"}')`, [U.ceo])
await q(`insert into auth.users (id,email,raw_app_meta_data) values ($1,'des@x.com','{"role":"designer"}')`, [U.des])
await q(`insert into auth.users (id,email,raw_app_meta_data) values ($1,'fin@x.com','{"role":"financeiro"}')`, [U.fin])
await q(`insert into auth.users (id,email,raw_user_meta_data) values ($1,'novo@x.com','{"role":"ceo"}')`, [U.novo])

const p = (await q(`select id,role,active from profiles order by id`)).rows
ok(p[0].role === 'ceo' && p[0].active, 'primeiro usuário vira CEO')
ok(p[1].role === 'designer', 'convidado recebe cargo do app_metadata')
ok(p[3].role === null && !p[3].active, 'user_metadata não concede cargo (sem auto-promoção)')

let currentUid = null
let currentRole = null

const as = async (uid, fn) => {
  const prevUid = currentUid
  const prevRole = currentRole
  currentUid = uid
  currentRole = uid ? 'authenticated' : (uid === null ? 'anon' : null)
  if (currentRole === 'authenticated') {
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${uid}',false);`)
  } else if (currentRole === 'anon') {
    await db.exec(`set role anon; select set_config('request.jwt.claim.sub','',false);`)
  } else {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`)
  }
  try {
    return await fn()
  } finally {
    currentUid = prevUid
    currentRole = prevRole
    if (prevRole === 'authenticated') {
      await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${prevUid}',false);`)
    } else if (prevRole === 'anon') {
      await db.exec(`set role anon; select set_config('request.jwt.claim.sub','',false);`)
    } else {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`)
    }
  }
}
// Cenário de teste: dados de catálogo e templates para validação de RLS e ativação
await db.exec(`
insert into services (code, name, category, billing_type, sort) values ('ag','Agência','Agência','recorrente',1), ('sm','Social Media','Social Media','recorrente',2), ('st','Studio','Studio','pacote',3) on conflict do nothing;
insert into service_offers (service_id, label, sort) select id, 'Mensal', 1 from services where code in ('ag','sm') on conflict do nothing;
insert into service_offers (service_id, label, sort) select id, 'Pacote', 1 from services where code = 'st' on conflict do nothing;
insert into service_offers (service_id, label, sort) select id, 'Pacote 2', 2 from services where code = 'st' on conflict do nothing;
insert into service_offers (service_id, label, sort) select id, 'Pacote 3', 3 from services where code = 'st' on conflict do nothing;
insert into service_offers (service_id, label, sort) select id, 'Pacote 4', 4 from services where code = 'st' on conflict do nothing;
insert into offer_prices (offer_id, price) select id, 1000 from service_offers on conflict do nothing;
insert into checklist_templates (id, name, active) values ('00000000-0000-0000-0000-000000000001', 'Onboarding Geral', true) on conflict do nothing;
insert into checklist_template_items (template_id, title, sort) select '00000000-0000-0000-0000-000000000001', 'Item ' || i, i from generate_series(1, 11) i on conflict do nothing;
`)

const count = (sql) => q(sql).then(r => Number(r.rows[0].n))

await as(U.ceo, async () => {
  ok(await count(`select count(*) n from offer_prices`) === 6, 'CEO lê preços')
  ok(await count(`select count(*) n from my_permissions() where scope='all'`) === 10, 'CEO tem acesso total aos 10 módulos')
  const c = (await q(`insert into clients (name) values ('Cliente A') returning id`)).rows[0].id
  const k = (await q(`insert into contracts (client_id, notice_days, due_day, payment_method) values ($1,15,10,'pix') returning id`, [c])).rows[0].id
  const s = (await q(`select s.id sid, o.id oid from services s join service_offers o on o.service_id=s.id where s.code='sm'`)).rows[0]
  await q(`insert into contract_items (contract_id, service_id, offer_id, negotiated_price, billing_type) values ($1,$2,$3,1400,'recorrente')`, [k, s.sid, s.oid])
  await q(`select activate_contract($1, $2)`, [k, U.des])
  ok(await count(`select count(*) n from tasks where owner_id='${U.des}'`) === 11, 'ativar contrato gera 11 tarefas de onboarding')
  ok((await q(`select o.label from clients c join options o on o.id=c.status_id`)).rows[0].label === 'Ativo', 'cliente passa a Ativo')
  await q(`insert into tasks (title, owner_id) values ('Tarefa só do CEO', $1)`, [U.ceo])
  ok(await count(`select count(*) n from audit_log`) > 0, 'auditoria registrada e legível pelo admin')
  ok(await count(`select count(*) n from client_services()`) === 1, 'serviços do cliente visíveis')
})

await as(U.des, async () => {
  ok(await count(`select count(*) n from offer_prices`) === 0, 'designer NÃO lê preços')
  ok(await count(`select count(*) n from contracts`) === 0, 'designer NÃO lê contratos')
  ok(await count(`select count(*) n from contract_items`) === 0, 'designer NÃO lê itens de contrato')
  ok(await count(`select count(*) n from audit_log`) === 0, 'designer NÃO lê auditoria')
  ok(await count(`select count(*) n from tasks`) === 11, 'designer vê só as próprias tarefas')
  ok(await count(`select count(*) n from profiles`) === 4, 'designer vê nomes da equipe')
  ok(await count(`select count(*) n from profile_details`) === 1, 'designer vê só os próprios contatos')
  ok(await count(`select count(*) n from client_services()`) === 1, 'designer vê quais serviços o cliente tem (sem valor)')
  let err = null
  try { await q(`update profiles set role='ceo' where id=$1`, [U.des]) } catch (e) { err = e.message }
  ok(!!err, 'designer não consegue se promover: ' + err)
  err = null
  try { await q(`select activate_contract(gen_random_uuid())`) } catch (e) { err = e.message }
  ok(err?.includes('Sem permissão'), 'designer não ativa contrato')
  const r = await q(`update tasks set title='x' where title='Tarefa só do CEO'`)
  ok(r.affectedRows === 0, 'designer não edita tarefa alheia')
})

await as(U.fin, async () => {
  ok(await count(`select count(*) n from offer_prices`) === 6, 'financeiro lê preços')
  ok(await count(`select count(*) n from contract_items`) === 1, 'financeiro lê itens de contrato')
  ok(await count(`select count(*) n from tasks`) === 0, 'financeiro não vê tarefas (projetos restrito)')
  await q(`update offer_prices set price=price where true`)
  let err = null
  try { await q(`update role_permissions set scope='all' where role='financeiro'`).then(r => { if (!r.affectedRows) err = 'bloqueado' }) } catch (e) { err = e.message }
  ok(!!err, 'financeiro não altera permissões')
})

await as(U.ceo, async () => {
  await q("insert into roles (key, name, sort) values ('estagio', 'Estágio', 9)")
  ok(await count("select count(*) n from role_permissions where role='estagio' and scope='none'") === 10, 'cargo novo nasce sem nenhuma permissão')
  await q("update roles set name='Estágio criativo' where key='estagio'")
  let err = null
  try { await q("delete from roles where key='designer'") } catch (e) { err = e.message }
  ok(err?.includes('atribuído'), 'não exclui cargo em uso')
  err = null
  try { await q("delete from roles where key='ceo'") } catch (e) { err = e.message }
  ok(await count("select count(*) n from roles where key='ceo'") === 1, 'não exclui o cargo de administrador')
  await q("delete from roles where key='estagio'")
  ok(await count("select count(*) n from role_permissions where role='estagio'") === 0, 'excluir cargo remove suas permissões')
})

await as(U.des, async () => {
  let err = null
  try { await q("insert into roles (key, name) values ('hack', 'Hack')") } catch (e) { err = e.message }
  ok(!!err, 'não-admin não cria cargo')
})

// ---------- Conteúdo ----------
await as(U.ceo, async () => {
  const st = (label) => q(`select id from options where set_key='content_status' and label=$1`, [label]).then((r) => r.rows[0].id)
  const c = (await q(`insert into contents (title, status_id, owner_id, publish_date) values ('Reels lançamento', $1, $2, current_date + 2) returning id, posted_at`, [await st('Planejado'), U.des])).rows[0]
  ok(c.posted_at === null, 'conteúdo novo não está postado')
  await q(`update contents set status_id=$1 where id=$2`, [await st('Publicado'), c.id])
  const after = (await q(`select posted_at from contents where id=$1`, [c.id])).rows[0]
  ok(after.posted_at !== null, 'marcar como Publicado registra a data de postagem')
  ok(await count(`select count(*) n from content_history where content_id='${c.id}'`) === 2, 'histórico registra criação e mudança de status')
  await q(`update contents set status_id=$1 where id=$2`, [await st('Agendado'), c.id])
  ok((await q(`select posted_at from contents where id=$1`, [c.id])).rows[0].posted_at === null, 'voltar de Publicado desmarca postado')
  await q(`insert into contents (title, owner_id) values ('Post do CEO', $1)`, [U.ceo])
  await q(`insert into comments (entity, entity_id, body) values ('content', $1, 'Ajustar legenda')`, [c.id])
})

await as(U.des, async () => {
  ok(await count(`select count(*) n from contents`) === 1, 'designer vê só os próprios conteúdos')
  ok(await count(`select count(*) n from comments where entity='content'`) === 1, 'designer vê comentários do próprio conteúdo')
  let err = null
  try { await q(`insert into contents (title, owner_id) values ('x', $1)`, [U.ceo]) } catch (e) { err = e.message }
  ok(!!err, 'designer não cria conteúdo em nome de outra pessoa')
})

await as(U.fin, async () => {
  ok(await count(`select count(*) n from contents`) === 0, 'financeiro sem acesso a conteúdo')
})

await as(U.novo, async () => {
  ok(await count(`select count(*) n from clients`) === 0, 'usuário sem cargo não vê nada')
})

// ======================================================================
// Testes de regressão (PoC de segurança confirmada)
// ======================================================================

// 1. Designer com escopo próprio NÃO se adiciona como colaborador em tarefa alheia
await as(U.ceo, async () => {
  const tid = (await q(`insert into tasks (title, owner_id) values ('Tarefa Secreta CEO', $1) returning id`, [U.ceo])).rows[0].id
  await as(U.des, async () => {
    let err = null
    try { await q(`insert into task_collaborators (task_id, profile_id) values ($1, $2)`, [tid, U.des]) } catch (e) { err = e.message }
    ok(!!err, 'PoC 1: designer com escopo próprio não se adiciona em tarefa alheia')
    ok(await count(`select count(*) n from task_collaborators where task_id='${tid}'`) === 0, 'PoC 1: designer não lista colaboradores de tarefa alheia')
    ok(await count(`select count(*) n from tasks where id='${tid}'`) === 0, 'PoC 1: tarefa alheia continua inacessível para o designer')
  })
})

// 2. Proteção de integridade contratual e ciclo de vida
await as(U.ceo, async () => {
  const cId = (await q(`insert into clients (name) values ('Cliente Contrato') returning id`)).rows[0].id

  // a) INSERT de contrato já como ativo deve falhar (exclusivo para rascunho)
  let errInsert = null
  try { await q(`insert into contracts (client_id, status) values ($1, 'ativo')`, [cId]) } catch (e) { errInsert = e.message }
  ok(!!errInsert, 'PoC 2: insert de contrato já como ativo é bloqueado')

  // b) Contrato criado em rascunho e ativado via activate_contract
  const kId = (await q(`insert into contracts (client_id, status) values ($1, 'rascunho') returning id`, [cId])).rows[0].id
  const smItem = (await q(`select s.id sid, o.id oid from services s join service_offers o on o.service_id=s.id where s.code='sm'`)).rows[0]
  await q(`insert into contract_items (contract_id, service_id, offer_id, negotiated_price, billing_type) values ($1,$2,$3,1400,'recorrente')`, [kId, smItem.sid, smItem.oid])
  await q(`select activate_contract($1, $2)`, [kId, U.des])
  ok((await q(`select status from contracts where id=$1`, [kId])).rows[0].status === 'ativo', 'PoC 2: contrato ativado corretamente via activate_contract')

  await q(`insert into payments (contract_id, due_date, amount, status, paid_at) values ($1, current_date, 500, 'pago', current_date)`, [kId])

  let err = null
  try { await q(`update contracts set status='rascunho' where id=$1`, [kId]) } catch (e) { err = e.message }
  ok(!!err, 'PoC 2: contrato ativo não pode ser revertido para rascunho')

  const kDraftWithPay = (await q(`insert into contracts (client_id, status) values ($1, 'rascunho') returning id`, [cId])).rows[0].id
  await q(`insert into payments (contract_id, due_date, amount, status, paid_at) values ($1, current_date, 500, 'pago', current_date)`, [kDraftWithPay])

  err = null
  try { await q(`delete from contracts where id=$1`, [kDraftWithPay]) } catch (e) { err = e.message }
  ok(!!err, 'PoC 2: contrato com pagamentos não pode ser excluído (ON DELETE RESTRICT)')
  ok(await count(`select count(*) n from payments where contract_id='${kDraftWithPay}'`) === 1, 'PoC 2: pagamentos continuam protegidos')

  // c) Tentativa de ativar sem chamar activate_contract
  const kDraft = (await q(`insert into contracts (client_id, status) values ($1, 'rascunho') returning id`, [cId])).rows[0].id
  await as(U.fin, async () => {
    let err2 = null
    try { await q(`update contracts set status='ativo' where id=$1`, [kDraft]) } catch (e) { err2 = e.message }
    ok(!!err2, 'PoC 2: não ativa contrato diretamente com update status=ativo')
  })

  // d) Cancelado -> Ativo não é permitido diretamente
  await q(`update contracts set status='cancelado' where id=$1`, [kDraft])
  let errCancel = null
  try { await q(`update contracts set status='ativo' where id=$1`, [kDraft]) } catch (e) { errCancel = e.message }
  ok(!!errCancel, 'PoC 2: contrato cancelado não pode ser reativado diretamente')

  // e) Usuário com Contratos mas SEM Financeiro não cancela contrato ativo nem altera termos
  await q(`insert into user_permissions (user_id, module, scope, can_write) values ($1, 'contratos', 'all', true) on conflict do nothing`, [U.des])
  await as(U.des, async () => {
    let errNoFin = null
    try { await q(`update contracts set status='cancelado' where id=$1`, [kId]) } catch (e) { errNoFin = e.message }
    ok(!!errNoFin, 'PoC 2: usuário com contratos e sem financeiro não cancela contrato ativo')
  })
})

// 3. Usuários sem cargo ou inativos não leem estrutura nem comentam
await as(U.novo, async () => {
  ok(await count(`select count(*) n from roles`) === 0, 'PoC 3: usuário inativo não lê roles')
  ok(await count(`select count(*) n from role_permissions`) === 0, 'PoC 3: usuário inativo não lê matriz de permissões')
  ok(await count(`select count(*) n from options`) === 0, 'PoC 3: usuário inativo não lê opções')

  let err = null
  try {
    const anyTask = (await q(`select id from tasks limit 1`)).rows[0]?.id
    if (anyTask) await q(`insert into comments (entity, entity_id, body) values ('task', $1, 'Spam')`, [anyTask])
    else err = 'blocked'
  } catch (e) { err = e.message }
  ok(!!err, 'PoC 3: usuário inativo não insere comentários')
})

// 4. Proteção contra desativação e lockout do último admin
await as(U.ceo, async () => {
  let err = null
  try { await q(`update profiles set active=false where id=$1`, [U.ceo]) } catch (e) { err = e.message }
  ok(!!err, 'PoC 4: bloqueia desativar o único administrador ativo do sistema')

  let errNull = null
  try { await q(`update profiles set role=null where id=$1`, [U.ceo]) } catch (e) { errNull = e.message }
  ok(!!errNull, 'PoC 4: bloqueia definir role=null no único administrador ativo')

  let errRole = null
  try { await q(`delete from role_permissions where role='ceo' and module='configuracoes'`) } catch (e) { errRole = e.message }
  ok(!!errRole, 'PoC 4: bloqueia excluir permissões de configurações do cargo ceo')
})

// 5. Anon / Público não consegue executar funções de banco
await as(null, async () => {
  let errAnon = null
  try { await q(`select is_admin()`) } catch (e) { errAnon = e.message }
  ok(!!errAnon, 'PoC 5: anon não executa funções no schema public (is_admin)')

  let errPerm = null
  try { await q(`select * from my_permissions()`) } catch (e) { errPerm = e.message }
  ok(!!errPerm, 'PoC 5: anon não executa my_permissions()')
  ok(/permission denied/i.test(errAnon ?? ''), 'PoC 5: o bloqueio do anon é por falta de permissão (não por outro erro)')
})

// 6. Contrato firmado: cliente, lead, dados de ativação e condições são protegidos
U.ven = '00000000-0000-0000-0000-000000000005'
await db.exec(`insert into roles (key,name) values ('vendas','Vendas');
update role_permissions set scope='all', can_write=true, can_delete=true where role='vendas' and module='contratos';`)
await q(`insert into auth.users (id,email,raw_app_meta_data) values ($1,'ven@x.com','{"role":"vendas"}')`, [U.ven])
const ativo = (await q(`select id from contracts where status='ativo' limit 1`)).rows[0].id
const outroCli = (await q(`insert into clients (name) values ('Outro cliente') returning id`)).rows[0].id

await as(U.ven, async () => {
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  ok(!!await tenta(`update contracts set client_id=$1 where id=$2`, [outroCli, ativo]), 'PoC 6: não troca o cliente de contrato ativo')
  ok(!!await tenta(`update contracts set installments=12 where id=$1`, [ativo]), 'PoC 6: sem financeiro não altera parcelas de contrato ativo')
  ok(!!await tenta(`update contracts set payment_terms='x' where id=$1`, [ativo]), 'PoC 6: sem financeiro não altera condições de pagamento')
  ok(!!await tenta(`update contracts set renewal='manual' where id=$1`, [ativo]), 'PoC 6: sem financeiro não altera renovação')
  ok(!!await tenta(`update contracts set activated_by=$1 where id=$2`, [U.ven, ativo]), 'PoC 6: não forja quem ativou o contrato')
  ok(!!await tenta(`insert into contracts (client_id, activated_at) values ($1, now())`, [outroCli]), 'PoC 6: não cria rascunho com data de ativação forjada')
  ok(!await tenta(`update contracts set notes='obs' where id=$1`, [ativo]), 'PoC 6: observações continuam editáveis por quem tem Contratos')
})
await as(U.ceo, async () => {
  let err = null
  try { await q(`update contracts set activated_at=now() - interval '1 year' where id=$1`, [ativo]) } catch (e) { err = e.message }
  ok(!!err, 'PoC 6: nem o admin forja a data de ativação')
  err = null
  try { await q(`update contracts set installments=3 where id=$1`, [ativo]) } catch (e) { err = e.message }
  ok(!err, 'PoC 6: quem tem Financeiro altera as condições do contrato ativo')
})

// 7. Sempre resta um administrador efetivo, mesmo com 2 CEOs e ajustes por pessoa
U.ceo2 = '00000000-0000-0000-0000-000000000006'
await q(`insert into auth.users (id,email,raw_app_meta_data) values ($1,'ceo2@x.com','{"role":"ceo"}')`, [U.ceo2])
await as(U.ceo, async () => {
  const restringe = (uid) => q(`insert into user_permissions (user_id,module,scope,can_write) values ($1,'configuracoes','none',false)
    on conflict (user_id,module) do update set scope='none', can_write=false`, [uid])
  let err = null
  try { await restringe(U.ceo2) } catch (e) { err = e.message }
  ok(!err, 'PoC 7: com outro admin ativo, é possível restringir o segundo CEO')
  err = null
  try { await restringe(U.ceo) } catch (e) { err = e.message }
  ok(!!err, 'PoC 7: o último admin efetivo não se restringe (2 CEOs, um já restringido)')
  err = null
  try { await q(`update profiles set active=false where id=$1`, [U.ceo]) } catch (e) { err = e.message }
  ok(!!err, 'PoC 7: o último admin efetivo não é desativado, mesmo havendo outro CEO restringido')
  await q(`delete from user_permissions where user_id=$1 and module='configuracoes'`, [U.ceo2])
  err = null
  try { await q(`update profiles set active=false where id=$1`, [U.ceo2]) } catch (e) { err = e.message }
  ok(!err, 'PoC 7: com dois admins efetivos, um deles pode ser desativado')
})

// 8. A chave de serviço (Edge Functions) precisa ler e gravar nas tabelas.
// Projetos Supabase novos não dão esse acesso automaticamente; sem ele, a
// função create-user não enxergava os cargos e falhava com 400.
{
  const priv = async (obj, p) => (await q(`select has_table_privilege('service_role', $1, $2) ok`, [obj, p])).rows[0].ok
  ok(await priv('public.roles', 'select'), 'PoC 8: service_role lê roles (create-user valida o cargo)')
  ok(await priv('public.profiles', 'update'), 'PoC 8: service_role atualiza profiles (create-user grava nome/cargo)')
  ok((await q(`select has_function_privilege('service_role', 'public.is_admin()', 'execute') ok`)).rows[0].ok, 'PoC 8: service_role executa funções do public')
}

// ---------- Contas a pagar ----------
{
  const cat = (await q(`select id from options where set_key='bill_category' and label='Aluguel e condomínio'`)).rows[0]?.id
  ok(!!cat, 'Contas a pagar: categorias padrão criadas')
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  let billId
  await as(U.fin, async () => {
    billId = (await q(`insert into bills (description, supplier, category_id, amount, due_date) values ('Aluguel do escritório', 'Imobiliária', $1, 3200, current_date - 2) returning id, status, created_by`, [cat])).rows[0]
    ok(billId.status === 'aberto' && billId.created_by === U.fin, 'Contas a pagar: financeiro cria conta (aberta, autor registrado)')
    billId = billId.id
    ok(!!await tenta(`update bills set status='pago' where id=$1`, [billId]), 'Contas a pagar: conta paga exige data de pagamento')
    ok(!await tenta(`update bills set status='pago', paid_at=current_date where id=$1`, [billId]), 'Contas a pagar: financeiro marca como paga')
    ok(!!await tenta(`update bills set paid_at=current_date, status='aberto' where id=$1`, [billId]), 'Contas a pagar: conta em aberto não tem data de pagamento')
    ok(!!await tenta(`insert into bills (description, amount, due_date) values ('x', -1, current_date)`), 'Contas a pagar: valor negativo é recusado')
  })
  await as(U.des, async () => {
    ok(await count(`select count(*) n from bills`) === 0, 'Contas a pagar: designer (sem Financeiro) não vê contas')
    ok(!!await tenta(`insert into bills (description, amount, due_date) values ('x', 10, current_date)`), 'Contas a pagar: designer não cria conta')
  })
  await as(U.ceo, async () => {
    ok(await count(`select count(*) n from bills`) === 1, 'Contas a pagar: admin vê as contas')
    ok(await count(`select count(*) n from audit_log where table_name='bills'`) >= 2, 'Contas a pagar: alterações vão para a auditoria')
  })
  // (o setup deste teste concede tudo ao anon depois das migrations; em produção o revoke também vale)
  await as(null, async () => {
    let n = 0
    try { n = await count(`select count(*) n from bills`) } catch { n = 0 }
    ok(n === 0, 'Contas a pagar: visitante não logado não vê nenhuma conta')
  })
}

// ---------- Notificações ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  const mine = (uid) => as(uid, () => q(`select kind, title, body, link, read_at from notifications order by created_at`).then((r) => r.rows))
  // o designer precisa estar ativo e com Projetos/Conteúdo (já está no cenário)
  let tid, cid
  await as(U.ceo, async () => {
    tid = (await q(`insert into tasks (title, owner_id, due_date) values ('Roteiro do reels', $1, current_date + 3) returning id`, [U.des])).rows[0].id
    await q(`insert into tasks (title, owner_id) values ('Tarefa do próprio CEO', $1)`, [U.ceo])
  })
  let n = await mine(U.des)
  const atrib = n.find((x) => x.kind === 'task_assigned' && x.link === `/projetos?tarefa=${tid}`)
  ok(!!atrib, 'Notificações: quem recebe uma tarefa é avisado (com link para ela)')
  ok(/atribuiu/.test(atrib?.title ?? ''), 'Notificações: o aviso diz quem fez a ação')
  ok(!(await mine(U.ceo)).some((x) => x.title.includes('Tarefa do próprio CEO')), 'Notificações: ninguém é avisado do que ele mesmo fez')
  ok(!(await mine(U.fin)).some((x) => x.kind === 'task_assigned'), 'Notificações: quem não tem relação com a tarefa não recebe nada')

  await as(U.ceo, () => q(`update tasks set title=title where id=$1`, [tid]))
  ok((await mine(U.des)).filter((x) => x.kind === 'task_assigned' && x.link.endsWith(tid)).length === 1, 'Notificações: o mesmo evento não gera aviso repetido')

  await as(U.des, async () => {
    await q(`insert into comments (entity, entity_id, body) values ('task', $1, 'Pode revisar o roteiro?')`, [tid])
  })
  ok((await mine(U.ceo)).some((x) => x.kind === 'comment' && x.body.includes('Pode revisar')), 'Notificações: comentário avisa o criador da tarefa')

  // não pode vazar: recebe só quem tem acesso ao módulo
  await as(U.ceo, async () => {
    cid = (await q(`insert into contents (title, owner_id) values ('Post secreto', $1) returning id`, [U.fin])).rows[0].id
  })
  ok(!(await mine(U.fin)).some((x) => x.link === `/conteudo?conteudo=${cid}`), 'Notificações: sem acesso ao módulo, não recebe aviso (nada vaza no título)')

  // o usuário não cria nem altera o texto de notificações; só marca como lida e dispensa as dele
  await as(U.des, async () => {
    ok(!!await tenta(`insert into notifications (user_id, kind, title) values ($1, 'x', 'falsa')`, [U.ceo]), 'Notificações: usuário não cria aviso para outra pessoa')
    ok(!!await tenta(`update notifications set title='alterado'`), 'Notificações: usuário não altera o texto do aviso')
    ok(!!await tenta(`select notify($1, 'x', 'falsa', null, null, null)`, [U.ceo]), 'Notificações: a função interna notify não é chamável pelo app')
    ok(await count(`select count(*) n from notifications where user_id <> '${U.des}'`) === 0, 'Notificações: cada um só vê as próprias')
    await q(`select mark_all_notifications_read()`)
    ok(await count(`select count(*) n from notifications where read_at is null`) === 0, 'Notificações: marcar todas como lidas')
    const before = await count(`select count(*) n from notifications`)
    await q(`delete from notifications where id = (select id from notifications limit 1)`)
    ok(await count(`select count(*) n from notifications`) === before - 1, 'Notificações: dispensar uma notificação')
  })
  ok(!!await as(U.ceo, () => tenta(`insert into notifications (user_id, kind, title, link) values ($1,'x','y','//site.com')`, [U.ceo])) ||
     !!await tenta(`insert into notifications (user_id, kind, title, link) values ($1,'x','y','//site.com')`, [U.ceo]), 'Notificações: link externo é recusado')

  // lembretes: idempotentes
  await as(U.ceo, () => q(`update tasks set due_date = current_date where id=$1`, [tid]))
  const g1 = await as(U.des, () => q(`select generate_my_notifications() n`).then((r) => r.rows[0].n))
  const g2 = await as(U.des, () => q(`select generate_my_notifications() n`).then((r) => r.rows[0].n))
  ok(g1 >= 1 && g2 === 0, `Notificações: lembrete "vence hoje" criado uma única vez (${g1} e depois ${g2})`)
  ok((await mine(U.des)).some((x) => x.kind === 'task_due' && x.title === 'Tarefa vence hoje'), 'Notificações: lembrete de tarefa que vence hoje')
}

// ---------- Administrador corrige contrato firmado ----------
{
  const tenta = async (sql, params) => { try { const r = await q(sql, params); return r.affectedRows } catch (e) { return 'ERRO: ' + e.message } }
  const item = (await q(`select id from contract_items where contract_id=$1 limit 1`, [ativo])).rows[0]?.id
  ok(!!item, 'Correção: contrato ativo de teste tem item')
  // financeiro (Contratos + Financeiro, sem ser admin) continua sem mexer em itens de contrato firmado
  const r1 = await as(U.fin, () => tenta(`update contract_items set negotiated_price=999 where id=$1`, [item]))
  ok(r1 === 0 || String(r1).startsWith('ERRO'), 'Correção: quem não é admin não altera serviços de contrato firmado')
  ok(String(await as(U.fin, () => tenta(`update contracts set client_id=$1 where id=$2`, [outroCli, ativo]))).startsWith('ERRO'), 'Correção: quem não é admin não troca o cliente de contrato firmado')
  // administrador corrige
  ok(await as(U.ceo, () => tenta(`update contract_items set negotiated_price=1500 where id=$1`, [item])) === 1, 'Correção: admin altera o valor de um serviço de contrato firmado')
  ok(await as(U.ceo, () => tenta(`update contracts set client_id=$1 where id=$2`, [outroCli, ativo])) === 1, 'Correção: admin corrige o cliente de contrato firmado')
  ok(String(await as(U.ceo, () => tenta(`update contracts set activated_at=now() - interval '2 days' where id=$1`, [ativo]))).startsWith('ERRO'), 'Correção: nem o admin altera a data de ativação')
  ok(await count(`select count(*) n from audit_log where table_name='contract_items' and action='update' and record_id='${item}'`) >= 1, 'Correção: a correção fica registrada na auditoria')
}

// ---------- Integridade de pagamentos e lembrete de fim de contrato ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  await as(U.fin, async () => {
    ok(!!await tenta(`insert into payments (contract_id, due_date, amount, status) values ($1, current_date, 100, 'pago')`, [ativo]), 'Pagamentos: status pago exige paid_at')
    ok(!!await tenta(`insert into payments (contract_id, due_date, amount, status, paid_at) values ($1, current_date, 100, 'previsto', current_date)`, [ativo]), 'Pagamentos: previsto não aceita paid_at')
  })
  await as(U.ceo, async () => {
    await q(`update contracts set start_date = (current_date - interval '5 months 20 days')::date, min_months = 6, notice_days = 15 where id = $1`, [ativo])
  })
  await as(U.ven, async () => {
    await q(`select generate_my_notifications()`)
    const list = (await q(`select kind, link from notifications where kind = 'contract_ending'`)).rows
    ok(list.some((x) => x.link === `/contratos/${ativo}`), 'Notificações: quem lê Contratos recebe lembrete de fim do prazo mínimo')
  })
  await as(U.des, async () => {
    // designer recebeu apenas 'contratos' em PoC 2, sem 'financeiro'; confirma que recebe sem vazar valor
    await q(`select generate_my_notifications()`)
    const list = (await q(`select title, body from notifications where kind = 'contract_ending'`)).rows
    ok(list.length >= 1 && !/R\$/.test(list[0].body ?? ''), 'Notificações: lembrete de contrato não expõe valores financeiros')
  })
}

// ---------- Fase 2: Tarefas recorrentes ----------
{
  const doneSt = (await q(`select id from options where set_key='task_status' and is_final limit 1`)).rows[0].id
  let recId
  await as(U.ceo, async () => {
    recId = (await q(`insert into tasks (title, owner_id, due_date, recurrence) values ('Relatório semanal', $1, current_date, '{"freq":"weekly"}') returning id`, [U.des])).rows[0].id
    await q(`insert into task_collaborators (task_id, profile_id) values ($1, $2)`, [recId, U.ceo])
    await q(`insert into task_checklist (task_id, title, done, sort) values ($1, 'Exportar métricas', true, 1)`, [recId])
    await q(`update tasks set status_id = $1 where id = $2`, [doneSt, recId])
    const next = (await q(`select id, due_date::text, done_at, recurrence_source_id from tasks where recurrence_source_id = $1`, [recId])).rows
    ok(next.length === 1 && next[0].done_at === null, 'Recorrência: concluir tarefa semanal cria a próxima ocorrência aberta')
    ok(await count(`select count(*) n from task_collaborators where task_id='${next[0].id}'`) === 1, 'Recorrência: copia colaboradores')
    ok(await count(`select count(*) n from task_checklist where task_id='${next[0].id}' and done=false`) === 1, 'Recorrência: copia checklist desmarcado')
    // reabrir e concluir de novo não duplica
    const openSt = (await q(`select id from options where set_key='task_status' and not is_final limit 1`)).rows[0].id
    await q(`update tasks set status_id = $1 where id = $2`, [openSt, recId])
    await q(`update tasks set status_id = $1 where id = $2`, [doneSt, recId])
    ok(await count(`select count(*) n from tasks where recurrence_source_id='${recId}'`) === 1, 'Recorrência: não duplica ao reabrir e concluir novamente')
  })
}

// ---------- Fase 2: Briefing, Campanhas e Estratégia ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  const cli = (await q(`select id from clients limit 1`)).rows[0].id
  let campId, stratCeo, stratDes
  await as(U.ceo, async () => {
    await q(`insert into client_briefings (client_id, audience, tone_of_voice) values ($1, 'Público A', 'Direto')`, [cli])
    campId = (await q(`insert into campaigns (client_id, name, channel) values ($1, 'Campanha Verão', 'Meta Ads') returning id`, [cli])).rows[0].id
    await q(`insert into campaign_budgets (campaign_id, monthly_budget, spent_amount) values ($1, 3000, 1200)`, [campId])
    stratCeo = (await q(`insert into strategies (client_id, title, owner_id, pillars) values ($1, 'Estratégia Q1', $2, array['Autoridade']) returning id`, [cli, U.ceo])).rows[0].id
  })
  await as(U.des, async () => {
    ok(await count(`select count(*) n from client_briefings`) === 1, 'Briefing: quem lê Clientes lê briefing')
    ok(await count(`select count(*) n from campaigns`) === 1, 'Campanhas: quem lê Clientes vê campanhas')
    ok(await count(`select count(*) n from campaign_budgets`) === 0, 'Campanhas: sem Financeiro NÃO lê verba')
    ok(!!await tenta(`insert into campaign_budgets (campaign_id, monthly_budget) values ($1, 500)`, [campId]), 'Campanhas: sem Financeiro não grava verba')
    ok(await count(`select count(*) n from strategies`) === 0, 'Estratégia: sem acesso não vê estratégias')
  })
  await as(U.fin, async () => {
    ok(await count(`select count(*) n from campaign_budgets`) === 1, 'Campanhas: Financeiro + Clientes lê verba')
  })
  // libera Estratégia com escopo own para designer e valida isolamento
  await as(U.ceo, async () => {
    await q(`update role_permissions set scope='own', can_write=true where role='designer' and module='estrategia'`)
  })
  await as(U.des, async () => {
    ok(await count(`select count(*) n from strategies where id='${stratCeo}'`) === 0, 'Estratégia: escopo own não lê estratégia alheia')
    stratDes = (await q(`insert into strategies (client_id, title, owner_id) values ($1, 'Estratégia Designer', $2) returning id`, [cli, U.des])).rows[0].id
    ok(await count(`select count(*) n from strategies`) === 1, 'Estratégia: escopo own vê apenas a própria')
    await q(`insert into comments (entity, entity_id, body) values ('strategy', $1, 'Revisar pilares')`, [stratDes])
    ok(await count(`select count(*) n from comments where entity='strategy'`) === 1, 'Estratégia: comentários funcionam na estratégia')
  })
}

// ---------- Fase 2: Aprovação pública por link ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  let contentId, token
  await as(U.ceo, async () => {
    const st = (await q(`select id from options where set_key='content_status' and label='Aguardando aprovação'`)).rows[0].id
    contentId = (await q(`insert into contents (title, status_id, owner_id, reviewer_id, briefing) values ('Post aprovação externa', $1, $2, $3, 'Briefing interno confidencial') returning id`, [st, U.des, U.ceo])).rows[0].id
    token = (await q(`insert into content_approval_links (content_id) values ($1) returning token`, [contentId])).rows[0].token
  })
  await as(null, async () => {
    ok(!!await tenta(`select * from contents`), 'Aprovação pública: anon continua bloqueado em SELECT direto de contents')
    ok(!!await tenta(`select * from content_approval_links`), 'Aprovação pública: anon não lista links de aprovação')
    const info = (await q(`select * from get_content_for_approval($1)`, [token])).rows
    ok(info.length === 1 && info[0].title === 'Post aprovação externa' && !('briefing' in info[0]), 'Aprovação pública: RPC lê apenas dados seguros do conteúdo')
    ok(!!await tenta(`select submit_content_approval($1, 'ajustes', 'Cliente X', '')`, [token]), 'Aprovação pública: pedir ajustes exige comentário')
    await q(`select submit_content_approval($1, 'ajustes', 'Maria Cliente', 'Trocar a cor do título')`, [token])
    ok(!!await tenta(`select submit_content_approval($1, 'aprovado', 'Maria Cliente', null)`, [token]), 'Aprovação pública: mesmo link não aceita segunda resposta')
  })
  await as(U.des, async () => {
    const c = (await q(`select o.label from contents c join options o on o.id=c.status_id where c.id=$1`, [contentId])).rows[0]
    ok(c.label === 'Ajustes', 'Aprovação pública: resposta do cliente move status do conteúdo para Ajustes')
    ok(await count(`select count(*) n from notifications where kind='content_changes' and link='/conteudo?conteudo=${contentId}'`) === 1, 'Aprovação pública: responsável é notificado da resposta')
  })
}

// ---------- Fase 2: Web Push subscriptions ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  await as(U.des, async () => {
    await q(`insert into push_subscriptions (endpoint, p256dh, auth) values ('https://push.exemplo/1', 'k1', 'a1')`)
  })
  await as(U.fin, async () => {
    ok(await count(`select count(*) n from push_subscriptions`) === 0, 'Push: usuário não vê inscrição de outro usuário')
  })
  await as(null, async () => {
    ok(!!await tenta(`select * from push_subscriptions`), 'Push: anon não acessa push_subscriptions')
  })
}

// ---------- Contrato jurídico & dados legais do cliente ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  const cli = (await q(`select id from clients limit 1`)).rows[0].id
  let cid
  await as(U.ceo, async () => {
    await q(`update clients set legal_name = 'Empresa Alpha Ltda', document = '12.345.678/0001-90', address = 'Av. Principal, 100, São Luís - MA', legal_rep_name = 'Maria Alpha', legal_rep_cpf = '111.222.333-44' where id = $1`, [cli])
    const cliRow = (await q(`select legal_name, document from clients where id = $1`, [cli])).rows[0]
    ok(cliRow.legal_name === 'Empresa Alpha Ltda' && cliRow.document === '12.345.678/0001-90', 'Cliente: grava razão social e CPF/CNPJ')

    ok(!!await tenta(`insert into contracts (client_id, publisher) values ($1, 'outro')`, [cli]), 'Contrato: publisher aceita apenas contratada ou contratante')
    ok(!!await tenta(`insert into contracts (client_id, templates) values ($1, array['invalido'])`, [cli]), 'Contrato: templates valida modelos permitidos')

    cid = (await q(
      `insert into contracts (client_id, notice_days, templates, platforms, publisher, video_quantity, shooting_location, portfolio_authorized, forum_city)
       values ($1, 30, array['social_media','studio'], 'Instagram', 'contratada', 5, 'Estúdio Nuage', false, 'São Luís - MA')
       returning id`,
      [cli],
    )).rows[0].id
    const row = (await q(`select notice_days, forum_city, portfolio_authorized from contracts where id = $1`, [cid])).rows[0]
    ok(row.notice_days === 30 && row.forum_city === 'São Luís - MA' && row.portfolio_authorized === false, 'Contrato: grava notice_days=30, templates e campos jurídicos')
  })
  // vendedor pode ler contratos, mas sem Financeiro não altera termos jurídicos de contrato já ativo
  await as(U.des, async () => {
    ok(String(await tenta(`update contracts set forum_city = 'Imperatriz - MA' where id = $1`, [ativo])).includes('Financeiro'),
      'Contrato firmado: quem não tem Financeiro não altera dados jurídicos/foro')
  })
}

// ---------- Multi-empresa: isolamento completo e link público de aprovação ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  const empB = '00000000-0000-0000-0000-000000000002'
  const uBAdmin = '00000000-0000-0000-0000-0000000000b1'
  const uBUser  = '00000000-0000-0000-0000-0000000000b2'
  const cliA = (await q(`select id from clients limit 1`)).rows[0].id
  const taskA = (await q(`select id from tasks limit 1`)).rows[0].id
  const svcA = (await q(`select id from services limit 1`)).rows[0].id
  let cliB, svcB, offB, conB, contentB, tokenB

  // Super-admin (U.ceo tem is_super_admin=true) cria empresa B? Via SQL/service_role como manage-companies faz
  await q(`insert into companies (id, name, legal_name, document) values ($1, 'Agência Beta', 'Agência Beta Comunicação Ltda', '99.888.777/0001-66')`, [empB])
  await q(`select seed_company_defaults($1)`, [empB])
  await q(`insert into roles (company_id, key, name, sort) values ($1, 'social', 'Social Media B', 2)`, [empB])
  await q(`update role_permissions set scope='all', can_write=true where company_id=$1 and role='social' and module in ('clientes','producao','projetos','dashboard')`, [empB])
  await q(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'admin@beta.com', $2::jsonb, '{"name":"Admin Beta"}')`,
    [uBAdmin, JSON.stringify({ role: 'ceo', company_id: empB })])
  await q(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'social@beta.com', $2::jsonb, '{"name":"Social Beta"}')`,
    [uBUser, JSON.stringify({ role: 'social', company_id: empB })])

  await as(uBAdmin, async () => {
    ok(await count(`select count(*) n from clients`) === 0, 'Multi-empresa: Empresa B não lê clientes da Empresa A')
    ok(await count(`select count(*) n from contracts`) === 0, 'Multi-empresa: Empresa B não lê contratos da Empresa A')
    ok(await count(`select count(*) n from bills`) === 0, 'Multi-empresa: Empresa B não lê contas a pagar da Empresa A')
    ok(await count(`select count(*) n from profiles`) === 2, 'Multi-empresa: Empresa B vê apenas os 2 perfis da própria empresa')
    ok(await count(`select count(*) n from audit_log where company_id <> '${empB}'`) === 0, 'Multi-empresa: Empresa B não lê auditoria da Empresa A')
    ok(await count(`select count(*) n from companies`) === 1, 'Multi-empresa: admin comum da Empresa B vê só a própria empresa')

    // Bloqueia associação ou criação forjada na Empresa A
    ok(!!await tenta(`insert into clients (name, company_id) values ('Invasor', '00000000-0000-0000-0000-000000000001')`),
      'Multi-empresa: bloqueia insert com company_id de outra empresa')
    ok(!!await tenta(`insert into contracts (client_id) values ($1)`, [cliA]),
      'Multi-empresa: bloqueia criar contrato para cliente da Empresa A')
    ok(!!await tenta(`insert into comments (entity, entity_id, body) values ('task', $1, 'x')`, [taskA]),
      'Multi-empresa: bloqueia comentar em tarefa da Empresa A')
    ok(!!await tenta(`update profiles set is_super_admin = true where id = $1`, [uBAdmin]),
      'Multi-empresa: usuário não se promove a super-admin')

    cliB = (await q(`insert into clients (name) values ('Cliente Beta') returning id`)).rows[0].id
    svcB = (await q(`insert into services (code, name, billing_type) values ('sm', 'Social Media Beta', 'recorrente') returning id`)).rows[0].id
    offB = (await q(`insert into service_offers (service_id, label) values ($1, 'Mensal') returning id`, [svcB])).rows[0].id
    await q(`insert into offer_prices (offer_id, price) values ($1, 2000)`, [offB])
    conB = (await q(`insert into contracts (client_id) values ($1) returning id`, [cliB])).rows[0].id
    await q(`insert into contract_items (contract_id, service_id, offer_id, negotiated_price, billing_type) values ($1,$2,$3,2000,'recorrente')`, [conB, svcB, offB])
    await q(`select activate_contract($1, $2)`, [conB, uBUser])
    ok(await count(`select count(*) n from projects`) === 1 && await count(`select count(*) n from tasks`) === 4,
      'Multi-empresa: ativar contrato na Empresa B gera projeto e tarefas com o checklist base da Empresa B')

    const stProd = (await q(`select id from options where set_key='content_status' and label='Aguardando aprovação'`)).rows[0].id
    contentB = (await q(`insert into contents (client_id, title, status_id, owner_id) values ($1, 'Reels Beta', $2, $3) returning id`, [cliB, stProd, uBUser])).rows[0].id
    tokenB = (await q(`insert into content_approval_links (content_id) values ($1) returning token`, [contentB])).rows[0].token

    // Evento geral da Empresa B não vaza notificação para Empresa A
    await q(`insert into events (title, date) values ('Reunião Geral Beta', current_date)`)
  })

  // Empresa A continua sem ver nada da Empresa B (inclusive notificações e admin)
  await as(U.ceo, async () => {
    ok(await count(`select count(*) n from clients where id = '${cliB}'`) === 0, 'Multi-empresa: Empresa A não vê clientes da Empresa B')
    ok(await count(`select count(*) n from notifications where body like '%Reunião Geral Beta%' or title like '%Reunião Geral Beta%'`) === 0,
      'Multi-empresa: evento geral da Empresa B não notifica Empresa A')
    ok(await count(`select count(*) n from companies`) === 1, 'Multi-empresa: gestor da Empresa A vê apenas a própria empresa (sem super-admin)')
    ok(await tenta(`insert into contract_items (contract_id, service_id, negotiated_price, billing_type) values ($1,$2,100,'avulso')`, [ativo, svcA]) === null,
      'Multi-empresa: sanity serviço A continua válido na Empresa A')
  })

  // Super-admin (atribuído manualmente no banco para uso futuro) enxerga todas as empresas
  await q(`update profiles set is_super_admin = true where id = $1`, [U.ceo])
  await as(U.ceo, async () => {
    ok(await count(`select count(*) n from companies`) === 2, 'Multi-empresa: super-admin manual enxerga as 2 empresas cadastradas')
  })

  // Link de aprovação continua 100% público para anon e usa company_name + opções da Empresa B
  await as(null, async () => {
    const infoB = (await q(`select * from get_content_for_approval($1)`, [tokenB])).rows[0]
    ok(infoB && infoB.company_name === 'Agência Beta' && infoB.title === 'Reels Beta',
      'Aprovação pública multi-empresa: anon lê conteúdo e nome da Empresa B pelo token sem login')
    await q(`select submit_content_approval($1, 'aprovado', 'Diretor Beta', null)`, [tokenB])
  })

  await as(uBUser, async () => {
    const cB = (await q(`select o.label, o.company_id from contents c join options o on o.id=c.status_id where c.id=$1`, [contentB])).rows[0]
    ok(cB.label === 'Aprovado' && cB.company_id === empB,
      'Aprovação pública multi-empresa: atualiza status usando opção da própria Empresa B')
    ok(await count(`select count(*) n from notifications where kind='content_approved'`) === 1,
      'Aprovação pública multi-empresa: notifica responsável da Empresa B')
  })

  // Desativar Empresa B bloqueia imediatamente usuários da Empresa B no RLS
  await q(`update companies set active = false where id = $1`, [empB])
  await q(`update profiles set is_super_admin = false where id = $1`, [U.ceo])
  await as(uBAdmin, async () => {
    ok(await count(`select count(*) n from clients`) === 0, 'Multi-empresa: empresa desativada bloqueia leitura de dados pelos seus usuários')
  })
}

// ---------- Recorrência em compromissos e conteúdos ----------
{
  await as(U.ceo, async () => {
    const cli = (await q(`select id from clients limit 1`)).rows[0]?.id ?? null
    const stInit = (await q(`select id from options where company_id='00000000-0000-0000-0000-000000000001' and set_key='content_status' and not is_final order by sort limit 1`)).rows[0].id
    const stFinal = (await q(`select id from options where company_id='00000000-0000-0000-0000-000000000001' and set_key='content_status' and is_final limit 1`)).rows[0].id

    const ct = (await q(
      `insert into contents (client_id, title, status_id, publish_date, recurrence) values ($1, 'Post semanal fixo', $2, '2026-12-01', '{"freq":"weekly"}') returning id`,
      [cli, stInit],
    )).rows[0].id
    await q(`update contents set status_id = $1 where id = $2`, [stFinal, ct])
    const nextCt = (await q(`select id, publish_date::text d, recurrence->>'freq' f, posted_at from contents where recurrence_source_id = $1`, [ct])).rows
    ok(nextCt.length === 1 && nextCt[0].d === '2026-12-08' && nextCt[0].f === 'weekly' && !nextCt[0].posted_at,
      'Recorrência conteúdo: marcar como postado cria próxima ocorrência semanal aberta')
    await q(`update contents set status_id = $1 where id = $2`, [stInit, ct])
    await q(`update contents set status_id = $1 where id = $2`, [stFinal, ct])
    ok(Number((await q(`select count(*) n from contents where recurrence_source_id = $1`, [ct])).rows[0].n) === 1,
      'Recorrência conteúdo: não duplica ao desmarcar e publicar novamente')

    // Compromisso recorrente em série notifica apenas o primeiro
    let nBefore = 0
    await as(U.des, async () => { nBefore = await count(`select count(*) n from notifications where kind='event'`) })
    const sid = '00000000-0000-0000-0000-000000000e01'
    const ev1 = (await q(
      `insert into events (title, date, series_id, recurrence, recurrence_source_id, profile_id) values ('Alinhamento semanal', '2026-12-01', $1, '{"freq":"weekly"}', null, $2) returning id`,
      [sid, U.des],
    )).rows[0].id
    await q(
      `insert into events (title, date, series_id, recurrence, recurrence_source_id, profile_id) values ('Alinhamento semanal', '2026-12-08', $1, '{"freq":"weekly"}', $2, $3)`,
      [sid, ev1, U.des],
    )
    let nAfter = 0
    await as(U.des, async () => { nAfter = await count(`select count(*) n from notifications where kind='event'`) })
    ok(nAfter - nBefore === 1, 'Recorrência agenda: série notifica apenas o primeiro compromisso criado')

    // Multi-participantes em compromissos
    let finEvBefore = 0
    await as(U.fin, async () => { finEvBefore = await count(`select count(*) n from notifications where kind='event'`) })
    const evMulti = (await q(
      `insert into events (title, date, all_company, profile_id) values ('Reunião multi', '2026-12-10', false, null) returning id`,
    )).rows[0].id
    await q(`insert into event_participants (event_id, profile_id) values ($1, $2), ($1, $3)`, [evMulti, U.des, U.fin])
    await as(U.fin, async () => {
      ok(await count(`select count(*) n from notifications where kind='event'`) === finEvBefore + 1,
        'Compromisso multi-participante: notifica cada participante selecionado')
      ok(await count(`select count(*) n from event_participants where event_id = '${evMulti}'`) === 2,
        'Compromisso multi-participante: membros da empresa leem os participantes')
    })

    // RPC finance_contracted_mrr funciona com permissão Financeiro
    const mrrCeo = Number((await q(`select public.finance_contracted_mrr() m`)).rows[0].m)
    ok(mrrCeo > 0, 'Financeiro: RPC finance_contracted_mrr retorna soma mensal contratada ativa')
    await as(U.des, async () => {
      ok(Number((await q(`select public.finance_contracted_mrr() m`)).rows[0].m) === 0,
        'Financeiro: usuário sem Financeiro recebe 0 na RPC finance_contracted_mrr')
    })
  })
}

// ---------- Correções de auditoria (save_event, RLS eventos e Financeiro own) ----------
{
  const tenta = async (sql, params) => { try { await q(sql, params); return null } catch (e) { return e.message } }
  const empB = '00000000-0000-0000-0000-000000000002'
  const uBAdmin = '00000000-0000-0000-0000-0000000000b1'
  const uBUser  = '00000000-0000-0000-0000-0000000000b2'
  await q(`update companies set active = true where id = $1`, [empB])
  const cliB = (await q(`select id from clients where company_id = $1 limit 1`, [empB])).rows[0].id
  let evMultiId

  // 1) save_event: criação atômica com 2 participantes + edição trocando participantes
  await as(U.ceo, async () => {
    evMultiId = (await q(
      `select public.save_event($1, $2::jsonb, $3::uuid[], $4, $5) id`,
      [
        null,
        JSON.stringify({ title: 'Auditoria multi', date: '2027-01-04', time: '10:00', all_company: false }),
        [U.des, U.fin],
        null,
        null,
      ],
    )).rows[0].id
    const evRow = (await q(`select all_company, profile_id from events where id = $1`, [evMultiId])).rows[0]
    const parts = (await q(`select profile_id from event_participants where event_id = $1 order by profile_id`, [evMultiId])).rows.map((r) => r.profile_id)
    ok(evRow && evRow.all_company === false && evRow.profile_id === null && parts.length === 2 && parts.includes(U.des) && parts.includes(U.fin),
      'save_event: cria evento atômico com 2 participantes')

    // Editar trocando os participantes
    await q(
      `select public.save_event($1, $2::jsonb, $3::uuid[], $4, $5)`,
      [
        evMultiId,
        JSON.stringify({ title: 'Auditoria multi editada', date: '2027-01-05', time: '11:00', all_company: false }),
        [U.ceo, U.des],
        null,
        null,
      ],
    )
    const partsAfter = (await q(`select profile_id from event_participants where event_id = $1 order by profile_id`, [evMultiId])).rows.map((r) => r.profile_id)
    ok(partsAfter.length === 2 && partsAfter.includes(U.ceo) && partsAfter.includes(U.des) && !partsAfter.includes(U.fin),
      'save_event: edita trocando os participantes do evento')

    // Série semanal de 3 ocorrências com participantes (notifica apenas o 1º)
    let desEvBefore = 0
    await as(U.des, async () => { desEvBefore = await count(`select count(*) n from notifications where kind='event'`) })
    const seriesRoot = (await q(
      `select public.save_event($1, $2::jsonb, $3::uuid[], $4, $5) id`,
      [
        null,
        JSON.stringify({ title: 'Daily semanal 3x', date: '2027-02-01', time: '09:30', all_company: false }),
        [U.des, U.fin],
        'weekly',
        3,
      ],
    )).rows[0].id
    const serRows = (await q(
      `select id, date::text d, series_id, recurrence_source_id from events where id = $1 or recurrence_source_id = $1 order by date`,
      [seriesRoot],
    )).rows
    const totalSerParts = Number((await q(
      `select count(*) n from event_participants where event_id in (select id from events where id = $1 or recurrence_source_id = $1)`,
      [seriesRoot],
    )).rows[0].n)
    let desEvAfter = 0
    await as(U.des, async () => { desEvAfter = await count(`select count(*) n from notifications where kind='event'`) })
    ok(
      serRows.length === 3
        && serRows[0].d === '2027-02-01' && serRows[0].recurrence_source_id === null
        && serRows[1].d === '2027-02-08' && serRows[1].recurrence_source_id === seriesRoot
        && serRows[2].d === '2027-02-15' && serRows[2].recurrence_source_id === seriesRoot
        && serRows[0].series_id && serRows[1].series_id === serRows[0].series_id && serRows[2].series_id === serRows[0].series_id
        && totalSerParts === 6
        && desEvAfter - desEvBefore === 1,
      'save_event: cria série semanal de 3 ocorrências com participantes e notifica só a primeira',
    )
  })

  // Não-criador / não-admin não edita evento de outro via save_event; rollback com participante de outra empresa;
  // update/insert bloqueados na política de events
  await as(U.des, async () => {
    const errEdit = await tenta(
      `select public.save_event($1, $2::jsonb, $3::uuid[], null, null)`,
      [evMultiId, JSON.stringify({ title: 'Sequestro', date: '2027-01-05', all_company: true }), []],
    )
    ok(!!errEdit, 'save_event: usuário que não é criador nem admin não consegue editar evento de outro')

    const beforeTotal = await count(`select count(*) n from events where title = 'Rollback cross-company'`)
    const errCross = await tenta(
      `select public.save_event(null, $1::jsonb, $2::uuid[], null, null)`,
      [JSON.stringify({ title: 'Rollback cross-company', date: '2027-03-01', all_company: false }), [U.des, uBUser]],
    )
    const afterTotal = await count(`select count(*) n from events where title = 'Rollback cross-company'`)
    ok(!!errCross && beforeTotal === 0 && afterTotal === 0,
      'save_event: participante de outra empresa é rejeitado e faz rollback sem gravar nada')

    const errFakeCreator = await tenta(
      `insert into events (title, date, created_by) values ('Falsificado', '2027-03-02', $1)`,
      [U.ceo],
    )
    ok(!!errFakeCreator, 'events RLS insert: bloqueia created_by forjado para outro usuário')

    const myEv = (await q(
      `insert into events (title, date, all_company, profile_id) values ('Meu evento válido', '2027-03-03', true, null) returning id`,
    )).rows[0].id
    const errCrossCli = await tenta(`update events set client_id = $1 where id = $2`, [cliB, myEv])
    const errCrossProf = await tenta(`update events set profile_id = $1 where id = $2`, [uBUser, myEv])
    ok(!!errCrossCli && !!errCrossProf,
      'events RLS editar evento: bloqueia update apontando client_id ou profile_id para outra empresa')
  })

  // 2) Financeiro com escopo own vê todo faturamento/pagamentos/contas da empresa, sem vazar outra empresa
  await as(U.ceo, async () => {
    await q(
      `insert into user_permissions (user_id, module, scope, can_write, can_delete)
       values ($1, 'financeiro', 'own', false, false)
       on conflict (user_id, module) do update set scope = 'own', can_write = false, can_delete = false`,
      [U.des],
    )
    await q(`insert into bills (description, amount, due_date, created_by) values ('Conta CEO Empresa A', 550, '2027-01-20', $1)`, [U.ceo])
    const conA = (await q(`select id from contracts where company_id = '00000000-0000-0000-0000-000000000001' limit 1`)).rows[0].id
    await q(`insert into payments (contract_id, notes, amount, due_date) values ($1, 'Mensalidade Empresa A', 1500, '2027-01-25')`, [conA])
  })
  await as(uBAdmin, async () => {
    await q(`insert into bills (description, amount, due_date) values ('Conta Empresa B', 999, '2027-01-20')`)
    const conB2 = (await q(`select id from contracts where company_id = $1 limit 1`, [empB])).rows[0].id
    await q(`insert into payments (contract_id, notes, amount, due_date) values ($1, 'Mensalidade Empresa B', 3000, '2027-01-25')`, [conB2])
  })

  await as(U.des, async () => {
    const payA = await count(`select count(*) n from payments where notes = 'Mensalidade Empresa A'`)
    const billA = await count(`select count(*) n from bills where description = 'Conta CEO Empresa A'`)
    const payB = await count(`select count(*) n from payments where notes = 'Mensalidade Empresa B'`)
    const billB = await count(`select count(*) n from bills where description = 'Conta Empresa B'`)
    const mrrOwn = Number((await q(`select public.finance_contracted_mrr() m`)).rows[0].m)
    ok(payA === 1 && billA === 1 && payB === 0 && billB === 0 && mrrOwn > 0,
      'Financeiro escopo own: lê pagamentos, contas de outros usuários e MRR da própria empresa, sem ver outra empresa')
  })

  await q(`update companies set active = false where id = $1`, [empB])
}
