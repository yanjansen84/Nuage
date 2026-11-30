import { ArrowDown, ArrowUp, Building2, Check, Copy, Download, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { db, type NewCompanyResult } from '../data/db'
import { useOptions, usePeople, useRun, useTable } from '../data/hooks'
import type { BillingType, Company, OptionRow, RolePermission, RoleRow, Service, ServiceOffer } from '../data/types'
import { useAuth } from '../lib/auth'
import { downloadCsv } from '../lib/csv'
import { useFeedback } from '../ui/Feedback'
import { Modal } from '../ui/Modal'
import { Empty, Field, fdt, Loading, maskInteger, maskMoney, money, nn, num, parseMoney, PageHead, Select, Tabs, Tag } from '../ui/kit'
import { Pagination } from '../ui/Pagination'
import ManualSistema from '../components/ManualSistema'
import { useQuery } from '@tanstack/react-query'
import type { Table } from '../data/types'

type Aba = 'permissoes' | 'servicos' | 'etapas' | 'checklists' | 'empresa' | 'empresas' | 'auditoria' | 'manual'

export default function Configuracoes() {
  const { can, isSuperAdmin } = useAuth()
  const admin = can('configuracoes', 'write')
  const seeConfig = can('configuracoes')
  const [sp, setSp] = useSearchParams()
  const requested = sp.get('aba')
  // a equipe virou página própria: links antigos (?aba=equipe / ?aba=usuarios) vão para lá
  if (requested === 'equipe' || requested === 'usuarios') return <Navigate to="/equipe" replace />
  const aba: Aba = (requested as Aba | null) ?? (admin ? 'permissoes' : 'servicos')
  return (
    <>
      <PageHead title="Configurações" sub={admin ? 'Tudo aqui é editável sem mexer no código' : 'Consulta das configurações. Somente administradores alteram.'} />
      <Tabs value={aba} onChange={(v) => setSp({ aba: v }, { replace: true })} items={[
        { key: 'permissoes', label: 'Permissões', hidden: !admin },
        { key: 'servicos', label: 'Serviços e preços', hidden: !seeConfig },
        { key: 'etapas', label: 'Etapas e status', hidden: !seeConfig },
        { key: 'checklists', label: 'Checklists', hidden: !seeConfig },
        { key: 'empresa', label: 'Dados da empresa', hidden: !seeConfig },
        { key: 'empresas', label: 'Empresas', hidden: !isSuperAdmin },
        { key: 'auditoria', label: 'Auditoria', hidden: !admin },
        { key: 'manual', label: 'Manual do sistema', hidden: !seeConfig },
      ]} />
      {aba === 'permissoes' && admin && <Permissoes />}
      {aba === 'servicos' && seeConfig && <Servicos />}
      {aba === 'etapas' && seeConfig && <Etapas />}
      {aba === 'checklists' && seeConfig && <Checklists />}
      {aba === 'empresa' && seeConfig && <DadosEmpresa />}
      {aba === 'empresas' && isSuperAdmin && <Empresas />}
      {aba === 'auditoria' && admin && <Auditoria />}
      {aba === 'manual' && seeConfig && <ManualSistema />}
    </>
  )
}

// ---------------------------------------------------------------- Permissões
const SCOPES = [{ value: 'none', label: 'Sem acesso' }, { value: 'own', label: 'Só os próprios' }, { value: 'all', label: 'Todos' }]
const scopeLabel = (s: string) => SCOPES.find((x) => x.value === s)?.label ?? s

function Permissoes() {
  const [mode, setMode] = useState<'cargo' | 'pessoa'>('cargo')
  return (
    <>
      <div className="toolbar">
        <div className="seg">
          <button className={`btn ${mode === 'cargo' ? 'on' : ''}`} onClick={() => setMode('cargo')}>Por cargo</button>
          <button className={`btn ${mode === 'pessoa' ? 'on' : ''}`} onClick={() => setMode('pessoa')}>Ajuste por pessoa</button>
        </div>
      </div>
      {mode === 'cargo' ? <RoleMatrix /> : <UserMatrix />}
      <p className="money-note">As permissões valem no banco de dados, não só na tela: quem não tem acesso não consegue ler os dados nem por consulta direta</p>
    </>
  )
}

function RoleMatrix() {
  const { reload, company } = useAuth()
  const run = useRun()
  const { confirm } = useFeedback()
  const people = usePeople()
  const [roleForm, setRoleForm] = useState<'new' | 'rename' | null>(null)
  const roles = useTable('roles', { order: { column: 'sort' } })
  const modules = useTable('modules', { order: { column: 'sort' } })
  const perms = useTable('role_permissions')
  const [role, setRole] = useState('ceo')
  const get = (m: string) => perms.data?.find((p) => p.role === role && p.module === m) ?? { company_id: company?.id, role, module: m, scope: 'none', can_write: false, can_delete: false } as RolePermission
  const current = roles.data?.find((r) => r.key === role)
  const inUse = (people.data ?? []).filter((p) => p.role === role).length
  async function removeRole() {
    if (!current) return
    if (inUse) return run(async () => { throw new Error('Este cargo ainda está atribuído a ' + inUse + ' pessoa(s). Troque o cargo delas em Equipe e usuários antes de excluir') })
    if (!(await confirm(`Excluir o cargo "${current.name}"? As permissões dele também serão removidas.`, { danger: true, confirmLabel: 'Excluir' }))) return
    const m = company?.id ? { company_id: company.id, key: current.key } : { key: current.key }
    if (await run(() => db.remove('roles', m), 'Cargo excluído')) setRole('ceo')
  }
  async function change(m: string, patch: Partial<RolePermission>) {
    const cur = get(m)
    const next = { ...cur, ...patch, ...(company?.id ? { company_id: company.id } : {}) }
    if (next.scope === 'none') { next.can_write = false; next.can_delete = false }
    if (await run(() => db.upsert('role_permissions', next, 'company_id,role,module'), 'Permissão atualizada')) reload()
  }
  return (
    <>
      <div className="toolbar">
        <Select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Cargo"
          options={(roles.data ?? []).map((r) => ({ value: r.key, label: r.name }))} />
        <span className="mu" style={{ fontSize: 13 }}>{inUse} {inUse === 1 ? 'pessoa' : 'pessoas'} com este cargo</span>
        <span className="spacer" />
        <button className="btn" onClick={() => setRoleForm('rename')} disabled={!current}><Pencil aria-hidden />Renomear</button>
        <button className="btn danger" onClick={removeRole} disabled={!current || role === 'ceo'} title={role === 'ceo' ? 'O cargo de administrador não pode ser excluído' : undefined}><Trash2 aria-hidden />Excluir cargo</button>
        <button className="btn primary" onClick={() => setRoleForm('new')}><Plus aria-hidden />Novo cargo</button>
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead><tr><th>Módulo</th><th>Leitura</th><th>Criar e editar</th><th>Excluir</th></tr></thead>
          <tbody>
            {(modules.data ?? []).map((m) => {
              const p = get(m.key)
              const locked = role === 'ceo' && m.key === 'configuracoes'
              return (
                <tr key={m.key}>
                  <td><b>{m.name}</b></td>
                  <td><Select value={p.scope} disabled={locked} onChange={(e) => change(m.key, { scope: e.target.value as RolePermission['scope'] })} options={SCOPES} aria-label={`Leitura em ${m.name}`} /></td>
                  <td><input type="checkbox" checked={p.can_write} disabled={locked || p.scope === 'none'} onChange={(e) => change(m.key, { can_write: e.target.checked })} aria-label={`Criar e editar em ${m.name}`} /></td>
                  <td><input type="checkbox" checked={p.can_delete} disabled={locked || p.scope === 'none'} onChange={(e) => change(m.key, { can_delete: e.target.checked })} aria-label={`Excluir em ${m.name}`} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {roleForm && <RoleForm role={roleForm === 'rename' ? current ?? null : null} roles={roles.data ?? []}
        onClose={() => setRoleForm(null)} onSaved={(k) => { setRole(k); reload() }} />}
    </>
  )
}

const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)

function RoleForm({ role, roles, onClose, onSaved }: { role: RoleRow | null; roles: RoleRow[]; onClose: () => void; onSaved: (key: string) => void }) {
  const { company } = useAuth()
  const run = useRun()
  const [name, setName] = useState(role?.name ?? '')
  const dup = roles.some((r) => r.key !== role?.key && r.name.trim().toLowerCase() === name.trim().toLowerCase())
  async function save() {
    const n = name.trim()
    if (!n || dup) return
    if (role) {
      const m = company?.id ? { company_id: company.id, key: role.key } : { key: role.key }
      if (await run(() => db.update('roles', m, { name: n }), 'Cargo renomeado')) { onSaved(role.key); onClose() }
      return
    }
    let key = slug(n) || 'cargo'
    while (roles.some((r) => r.key === key)) key += '_2'
    const sort = Math.max(0, ...roles.map((r) => r.sort)) + 1
    if (await run(() => db.insert('roles', { ...(company?.id ? { company_id: company.id } : {}), key, name: n, sort }), 'Cargo criado · agora defina as permissões')) { onSaved(key); onClose() }
  }
  return (
    <Modal open onClose={onClose} title={role ? 'Renomear cargo' : 'Novo cargo'} size="sm"
      footer={<><button className="btn primary" onClick={save} disabled={!name.trim() || dup}>{role ? 'Salvar' : 'Criar cargo'}</button><button className="btn" onClick={onClose}>Cancelar</button></>}>
      <Field label="Nome do cargo *" hint={dup ? 'Já existe um cargo com esse nome' : role ? undefined : 'O cargo nasce sem nenhum acesso. Depois de criar, marque o que ele pode ver e fazer em cada módulo'}>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Ex.: Editor de vídeo" onKeyDown={(e) => e.key === 'Enter' && save()} />
      </Field>
    </Modal>
  )
}

function UserMatrix() {
  const { reload, company } = useAuth()
  const run = useRun()
  const people = usePeople()
  const modules = useTable('modules', { order: { column: 'sort' } })
  const rolePerms = useTable('role_permissions')
  const userPerms = useTable('user_permissions')
  const [uid, setUid] = useState('')
  const person = people.data?.find((p) => p.id === uid)
  const base = (m: string) => rolePerms.data?.find((p) => p.role === person?.role && p.module === m)
  const over = (m: string) => userPerms.data?.find((p) => p.user_id === uid && p.module === m)
  const tri = (v: boolean | null | undefined) => (v == null ? '' : v ? 'sim' : 'nao')
  const fromTri = (v: string) => (v === '' ? null : v === 'sim')

  async function change(m: string, patch: { scope?: string | null; can_write?: boolean | null; can_delete?: boolean | null }) {
    const cur = over(m)
    const next = {
      ...(company?.id ? { company_id: company.id } : {}),
      user_id: uid, module: m, scope: cur?.scope ?? null, can_write: cur?.can_write ?? null, can_delete: cur?.can_delete ?? null, ...patch,
    }
    const ok = await run(() => (next.scope == null && next.can_write == null && next.can_delete == null
      ? db.remove('user_permissions', { user_id: uid, module: m })
      : db.upsert('user_permissions', next as never, 'user_id,module')), 'Ajuste salvo')
    if (ok) reload()
  }

  return (
    <>
      <Field label="Pessoa"><Select value={uid} onChange={(e) => setUid(e.target.value)} placeholder="Selecione" options={people.active.map((p) => ({ value: p.id, label: p.name }))} /></Field>
      {!person ? <p className="mu">Escolha uma pessoa para ajustar permissões além do padrão do cargo</p> : (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="t">
            <thead><tr><th>Módulo</th><th>Leitura</th><th>Criar e editar</th><th>Excluir</th></tr></thead>
            <tbody>
              {(modules.data ?? []).map((m) => {
                const b = base(m.key), o = over(m.key)
                return (
                  <tr key={m.key} style={o ? { background: 'var(--acs)' } : undefined}>
                    <td><b>{m.name}</b></td>
                    <td><Select value={o?.scope ?? ''} onChange={(e) => change(m.key, { scope: e.target.value || null })} aria-label={`Leitura em ${m.name}`}
                      options={[{ value: '', label: `Do cargo (${scopeLabel(b?.scope ?? 'none')})` }, ...SCOPES]} /></td>
                    <td><Select value={tri(o?.can_write)} onChange={(e) => change(m.key, { can_write: fromTri(e.target.value) })} aria-label={`Editar em ${m.name}`}
                      options={[{ value: '', label: `Do cargo (${b?.can_write ? 'sim' : 'não'})` }, { value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' }]} /></td>
                    <td><Select value={tri(o?.can_delete)} onChange={(e) => change(m.key, { can_delete: fromTri(e.target.value) })} aria-label={`Excluir em ${m.name}`}
                      options={[{ value: '', label: `Do cargo (${b?.can_delete ? 'sim' : 'não'})` }, { value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' }]} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- Serviços
function Servicos() {
  const { can } = useAuth()
  const services = useTable('services', { order: { column: 'sort' } })
  const offers = useTable('service_offers', { order: { column: 'sort' } })
  const prices = useTable('offer_prices', { enabled: can('financeiro') })
  const [editing, setEditing] = useState<Service | 'new' | null>(null)
  const price = (id: string) => prices.data?.find((p) => p.offer_id === id)?.price
  return (
    <>
      <div className="toolbar"><span className="mu">O preço padrão é sugerido nos contratos; mudanças aqui não alteram contratos já firmados</span><span className="spacer" />
        {can('configuracoes', 'write') && <button className="btn primary" onClick={() => setEditing('new')}>Novo serviço</button>}</div>
      <div className="cards">
        {(services.data ?? []).map((s) => (
          <button key={s.id} type="button" className="card plain" onClick={() => setEditing(s)} style={s.active ? undefined : { opacity: .55 }}>
            <b>{s.name}</b>
            <small className="mu">{s.description}</small>
            <small className="mu">{s.billing_type === 'recorrente' ? 'Recorrente' : s.billing_type === 'pacote' ? 'Pacote' : 'Avulso'}{s.min_months ? ` · mínimo ${s.min_months} meses` : ''}{s.delivery_note ? ` · ${s.delivery_note}` : ''}</small>
            <div className="foot">
              {(offers.data ?? []).filter((o) => o.service_id === s.id && o.active).map((o) => (
                <span key={o.id}>{o.label}{can('financeiro') && price(o.id) != null ? ` · ${money(price(o.id))}` : ''}</span>
              ))}
              {!s.active && <span>Inativo</span>}
            </div>
          </button>
        ))}
      </div>
      {editing && <ServiceForm service={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function ServiceForm({ service, onClose }: { service: Service | null; onClose: () => void }) {
  const { can } = useAuth()
  const run = useRun()
  const { confirm } = useFeedback()
  const offers = useTable('service_offers', { match: { service_id: service?.id ?? '' }, order: { column: 'sort' }, enabled: !!service })
  const prices = useTable('offer_prices', { enabled: can('financeiro') })
  const canEdit = can('configuracoes', 'write')
  const canPrice = can('financeiro', 'write') && can('configuracoes')
  const [f, setF] = useState({
    name: service?.name ?? '', description: service?.description ?? '', category: service?.category ?? '',
    billing_type: service?.billing_type ?? 'recorrente', delivery_days: service?.delivery_days?.toString() ?? '',
    delivery_note: service?.delivery_note ?? '', min_months: service?.min_months?.toString() ?? '',
    deliverables: (service?.deliverables ?? []).join('\n'), notes: service?.notes ?? '', active: service?.active ?? true,
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const [newOffer, setNewOffer] = useState({ label: '', quantity: '', price: '' })
  const priceOf = (id: string) => prices.data?.find((p) => p.offer_id === id)?.price

  async function save() {
    const p = {
      name: f.name.trim(), description: nn(f.description), category: nn(f.category), billing_type: f.billing_type as BillingType,
      delivery_days: num(f.delivery_days), delivery_note: nn(f.delivery_note), min_months: num(f.min_months),
      deliverables: f.deliverables.split('\n').map((x) => x.trim()).filter(Boolean), notes: nn(f.notes), active: f.active,
    }
    if (!p.name) return
    const ok = await run(async () => { if (service) await db.update('services', { id: service.id }, p); else await db.insert('services', p) }, 'Serviço salvo')
    if (ok) onClose()
  }
  async function addOffer() {
    if (!service || !newOffer.label.trim()) return
    const ok = await run(async () => {
      const o = await db.insert('service_offers', { service_id: service.id, label: newOffer.label.trim(), quantity: num(newOffer.quantity), sort: (offers.data?.length ?? 0) + 1 })
      if (canPrice && newOffer.price !== '') await db.upsert('offer_prices', { offer_id: o.id, price: parseMoney(newOffer.price) ?? 0 }, 'offer_id')
    }, 'Opção adicionada')
    if (ok) setNewOffer({ label: '', quantity: '', price: '' })
  }
  const updOffer = (o: ServiceOffer, patch: Partial<ServiceOffer>) => run(() => db.update('service_offers', { id: o.id }, patch))
  const setPrice = (o: ServiceOffer, v: string) => {
    const p = parseMoney(v)
    if (p != null && p !== priceOf(o.id)) {
      run(() => db.upsert('offer_prices', { offer_id: o.id, price: p }, 'offer_id'), 'Preço atualizado')
    }
  }
  async function removeOffer(o: ServiceOffer) {
    if (!(await confirm(`Remover a opção "${o.label}"? Se já estiver em contratos, desative em vez de remover.`, { danger: true, confirmLabel: 'Remover' }))) return
    await run(() => db.remove('service_offers', { id: o.id }), 'Opção removida')
  }

  return (
    <Modal open onClose={onClose} size="lg" title={service ? service.name : 'Novo serviço'}
      footer={<>{canEdit && <button className="btn primary" onClick={save} disabled={!f.name.trim()}>Salvar</button>}<button className="btn" onClick={onClose}>Fechar</button></>}>
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="form-grid">
          <Field label="Nome *"><input value={f.name} onChange={set('name')} placeholder="Ex.: Nuage Studio" /></Field>
          <Field label="Categoria"><input value={f.category} onChange={set('category')} placeholder="Ex.: Audiovisual" /></Field>
          <Field label="Descrição comercial" full><input value={f.description} onChange={set('description')} placeholder="Resumo comercial do serviço" /></Field>
          <Field label="Tipo de cobrança"><Select value={f.billing_type} onChange={set('billing_type')} options={[{ value: 'recorrente', label: 'Recorrente' }, { value: 'pacote', label: 'Pacote' }, { value: 'avulso', label: 'Avulso' }]} /></Field>
          <Field label="Contrato mínimo (meses)"><input type="text" inputMode="numeric" value={f.min_months} onChange={(e) => setF({ ...f, min_months: maskInteger(e.target.value) })} placeholder="Ex.: 6" /></Field>
          <Field label="Prazo de execução (dias)"><input type="text" inputMode="numeric" value={f.delivery_days} onChange={(e) => setF({ ...f, delivery_days: maskInteger(e.target.value) })} placeholder="Ex.: 2" /></Field>
          <Field label="Observação do prazo"><input value={f.delivery_note} onChange={set('delivery_note')} placeholder="Ex.: até 48h após a captação" /></Field>
          <Field label="Entregáveis (um por linha)" full><textarea rows={6} value={f.deliverables} onChange={set('deliverables')} placeholder="Um entregável por linha" /></Field>
          <Field label="Condições e observações internas" full><textarea value={f.notes} onChange={set('notes')} placeholder="Condições comerciais e observações internas" /></Field>
        </div>
        <label className="checks" style={{ marginTop: 12 }}><label><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Serviço ativo</label></label>
      </fieldset>

      {service && (
        <fieldset className="box">
          <legend>Opções contratáveis e preço padrão</legend>
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Opção</th><th>Qtd.</th>{can('financeiro') && <th>Preço (R$)</th>}<th>Ativa</th><th /></tr></thead>
              <tbody>
                {(offers.data ?? []).map((o) => (
                  <tr key={o.id}>
                    <td><input defaultValue={o.label} disabled={!canEdit} onBlur={(e) => e.target.value.trim() && e.target.value !== o.label && updOffer(o, { label: e.target.value.trim() })} aria-label="Nome da opção" /></td>
                    <td><input type="text" inputMode="numeric" style={{ width: 72 }} defaultValue={o.quantity ?? ''} disabled={!canEdit} onBlur={(e) => num(maskInteger(e.target.value)) !== o.quantity && updOffer(o, { quantity: num(maskInteger(e.target.value)) })} aria-label="Quantidade" /></td>
                    {can('financeiro') && <td><input type="text" inputMode="numeric" style={{ width: 112 }} key={priceOf(o.id)} defaultValue={priceOf(o.id) != null ? maskMoney(priceOf(o.id)) : ''} disabled={!canPrice} onBlur={(e) => setPrice(o, e.target.value)} aria-label="Preço" placeholder="0,00" /></td>}
                    <td><input type="checkbox" checked={o.active} disabled={!canEdit} onChange={(e) => updOffer(o, { active: e.target.checked })} aria-label="Ativa" /></td>
                    <td>{canEdit && <button className="btn ghost sm danger" onClick={() => removeOffer(o)}>Remover</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canEdit && (
            <div className="toolbar" style={{ marginTop: 12, marginBottom: 0 }}>
              <input placeholder="Nova opção (ex.: 3 vídeos)" value={newOffer.label} onChange={(e) => setNewOffer({ ...newOffer, label: e.target.value })} aria-label="Nova opção" />
              <input type="text" inputMode="numeric" placeholder="Qtd." style={{ width: 80 }} value={newOffer.quantity} onChange={(e) => setNewOffer({ ...newOffer, quantity: maskInteger(e.target.value) })} aria-label="Quantidade" />
              {canPrice && <input type="text" inputMode="numeric" placeholder="Preço (R$)" style={{ width: 112 }} value={newOffer.price} onChange={(e) => setNewOffer({ ...newOffer, price: maskMoney(e.target.value) })} aria-label="Preço" />}
              <button className="btn" onClick={addOffer} disabled={!newOffer.label.trim()}>Adicionar</button>
            </div>
          )}
          {!can('financeiro') && <p className="money-note">Preços visíveis apenas para quem acessa o Financeiro</p>}
        </fieldset>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------- Etapas e status
const SETS: { key: string; label: string; final?: string }[] = [
  { key: 'lead_stage', label: 'Etapas do funil comercial', final: 'Encerra o lead' },
  { key: 'lead_origin', label: 'Origens de lead' },
  { key: 'client_status', label: 'Status de cliente', final: 'Cliente encerrado' },
  { key: 'project_status', label: 'Status de projeto', final: 'Encerra o projeto' },
  { key: 'task_status', label: 'Status de tarefa', final: 'Conclui a tarefa' },
  { key: 'content_status', label: 'Status de conteúdo', final: 'Marca como postado' },
  { key: 'content_format', label: 'Formatos de conteúdo' },
  { key: 'campaign_status', label: 'Status de campanha', final: 'Encerra a campanha' },
  { key: 'bill_category', label: 'Categorias de contas a pagar' },
]

function Etapas() {
  const { can } = useAuth()
  const run = useRun()
  const { confirm } = useFeedback()
  const [set, setSet] = useState('lead_stage')
  const opts = useOptions(set, true)
  const [label, setLabel] = useState('')
  const canEdit = can('configuracoes', 'write')
  const meta = SETS.find((s) => s.key === set)!
  const L = opts.data ?? []

  const upd = (o: OptionRow, patch: Partial<OptionRow>) => run(() => db.update('options', { id: o.id }, patch))
  async function move(i: number, dir: -1 | 1) {
    const a = L[i], b = L[i + dir]
    if (!a || !b) return
    await run(async () => { await db.update('options', { id: a.id }, { sort: b.sort }); await db.update('options', { id: b.id }, { sort: a.sort }) })
  }
  async function add() {
    if (!label.trim()) return
    if (await run(() => db.insert('options', { set_key: set, label: label.trim(), sort: ((L[L.length - 1]?.sort) ?? 0) + 1, color: '#55555f' }), 'Opção adicionada')) setLabel('')
  }
  async function remove(o: OptionRow) {
    if (!(await confirm(`Excluir "${o.label}"? Se estiver em uso, prefira desativar para preservar o histórico.`, { danger: true, confirmLabel: 'Excluir' }))) return
    await run(() => db.remove('options', { id: o.id }), 'Opção excluída')
  }

  return (
    <>
      <Field label="Cadastro"><Select value={set} onChange={(e) => setSet(e.target.value)} options={SETS.map((s) => ({ value: s.key, label: s.label }))} /></Field>
      {opts.isLoading ? <Loading /> : (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="t">
            <thead><tr><th>Ordem</th><th>Nome</th>{set !== 'lead_origin' && <th>Cor</th>}{meta.final && <th>{meta.final}</th>}<th>Ativa</th><th /></tr></thead>
            <tbody>
              {L.map((o, i) => (
                <tr key={o.id} style={o.active ? undefined : { opacity: .55 }}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn sm ghost icon" disabled={!canEdit || i === 0} onClick={() => move(i, -1)} aria-label="Subir"><ArrowUp aria-hidden /></button>
                    <button className="btn sm ghost icon" disabled={!canEdit || i === L.length - 1} onClick={() => move(i, 1)} aria-label="Descer"><ArrowDown aria-hidden /></button>
                  </td>
                  <td><input key={o.label} defaultValue={o.label} disabled={!canEdit} onBlur={(e) => e.target.value.trim() && e.target.value !== o.label && upd(o, { label: e.target.value.trim() })} aria-label="Nome" /></td>
                  {set !== 'lead_origin' && <td><input type="color" value={o.color ?? '#55555f'} disabled={!canEdit} onChange={(e) => upd(o, { color: e.target.value })} aria-label="Cor" style={{ width: 44, padding: 2, height: 32, borderRadius: 6 }} /></td>}
                  {meta.final && <td><input type="checkbox" checked={o.is_final} disabled={!canEdit} onChange={(e) => upd(o, { is_final: e.target.checked })} aria-label={meta.final} /></td>}
                  <td><input type="checkbox" checked={o.active} disabled={!canEdit} onChange={(e) => upd(o, { active: e.target.checked })} aria-label="Ativa" /></td>
                  <td>{canEdit && <button className="btn ghost sm danger" onClick={() => remove(o)}>Excluir</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && <div className="toolbar" style={{ marginTop: 12 }}>
        <input placeholder="Nova opção" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Nova opção" />
        <button className="btn" onClick={add} disabled={!label.trim()}>Adicionar</button>
      </div>}
    </>
  )
}

// ---------------------------------------------------------------- Checklists
function Checklists() {
  const { can } = useAuth()
  const run = useRun()
  const { confirm } = useFeedback()
  const templates = useTable('checklist_templates')
  const services = useTable('services', { order: { column: 'sort' } })
  const [tid, setTid] = useState('')
  const T = templates.data ?? []
  const current = T.find((t) => t.id === tid) ?? T[0]
  const items = useTable('checklist_template_items', { match: { template_id: current?.id ?? '' }, order: { column: 'sort' }, enabled: !!current })
  const [title, setTitle] = useState('')
  const [newTplSvc, setNewTplSvc] = useState('')
  const canEdit = can('configuracoes', 'write')
  const svcName = (id: string | null) => (id ? services.data?.find((s) => s.id === id)?.name : 'Todo contrato')
  const L = items.data ?? []

  async function add() {
    if (!current || !title.trim()) return
    if (await run(() => db.insert('checklist_template_items', { template_id: current.id, title: title.trim(), sort: ((L[L.length - 1]?.sort) ?? 0) + 1 }))) setTitle('')
  }
  async function move(i: number, dir: -1 | 1) {
    const a = L[i], b = L[i + dir]
    if (a && b) await run(async () => { await db.update('checklist_template_items', { id: a.id }, { sort: b.sort }); await db.update('checklist_template_items', { id: b.id }, { sort: a.sort }) })
  }
  async function newTemplate() {
    const s = services.data?.find((x) => x.id === newTplSvc)
    if (!s) return
    const t = await run(() => db.insert('checklist_templates', { service_id: s.id, name: `Onboarding · ${s.name}` }), 'Checklist criado')
    if (t && t !== true) { setTid(t.id); setNewTplSvc('') }
  }

  return (
    <>
      <p className="mu">Ao ativar um contrato, o sistema cria uma tarefa para cada item: os do checklist geral e os dos serviços contratados</p>
      <div className="toolbar">
        <Select value={current?.id ?? ''} onChange={(e) => setTid(e.target.value)} aria-label="Checklist"
          options={T.map((t) => ({ value: t.id, label: `${t.name} (${svcName(t.service_id)})${t.active ? '' : ' · inativo'}` }))} />
        {current && canEdit && <label className="checks"><label><input type="checkbox" checked={current.active} onChange={(e) => run(() => db.update('checklist_templates', { id: current.id }, { active: e.target.checked }))} />Ativo</label></label>}
        <span className="spacer" />
        {canEdit && <>
          <Select value={newTplSvc} onChange={(e) => setNewTplSvc(e.target.value)} placeholder="Checklist específico de…" aria-label="Serviço do novo checklist"
            options={(services.data ?? []).filter((s) => !T.some((t) => t.service_id === s.id)).map((s) => ({ value: s.id, label: s.name }))} />
          <button className="btn" onClick={newTemplate} disabled={!newTplSvc}>Criar</button>
        </>}
      </div>
      {!current ? <Empty>Nenhum checklist cadastrado</Empty> : (
        <div className="table-wrap">
          <table className="t">
            <thead><tr><th>Ordem</th><th>Tarefa</th><th>Prazo (dias após ativação)</th><th /></tr></thead>
            <tbody>
              {L.map((it, i) => (
                <tr key={it.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn sm ghost icon" disabled={!canEdit || i === 0} onClick={() => move(i, -1)} aria-label="Subir"><ArrowUp aria-hidden /></button>
                    <button className="btn sm ghost icon" disabled={!canEdit || i === L.length - 1} onClick={() => move(i, 1)} aria-label="Descer"><ArrowDown aria-hidden /></button>
                  </td>
                  <td><input key={it.title} defaultValue={it.title} disabled={!canEdit} style={{ width: '100%' }} onBlur={(e) => e.target.value.trim() && e.target.value !== it.title && run(() => db.update('checklist_template_items', { id: it.id }, { title: e.target.value.trim() }))} aria-label="Tarefa" /></td>
                  <td><input type="number" min="0" style={{ width: 88 }} defaultValue={it.due_offset_days ?? ''} disabled={!canEdit} onBlur={(e) => num(e.target.value) !== it.due_offset_days && run(() => db.update('checklist_template_items', { id: it.id }, { due_offset_days: num(e.target.value) }))} aria-label="Prazo em dias" /></td>
                  <td>{canEdit && <button className="btn ghost sm danger" onClick={async () => (await confirm(`Remover "${it.title}"?`, { danger: true, confirmLabel: 'Remover' })) && run(() => db.remove('checklist_template_items', { id: it.id }))}>Remover</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && current && <div className="toolbar" style={{ marginTop: 12 }}>
        <input placeholder="Nova tarefa do checklist" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Nova tarefa" style={{ flex: 1, maxWidth: 420 }} />
        <button className="btn" onClick={add} disabled={!title.trim()}>Adicionar</button>
      </div>}
    </>
  )
}

// ---------------------------------------------------------------- Auditoria
const TABLE_LABEL: Record<string, string> = {
  companies: 'Empresa',
  profiles: 'Usuário', profile_details: 'Contatos', role_permissions: 'Permissão de cargo', user_permissions: 'Permissão pessoal',
  options: 'Cadastro', services: 'Serviço', service_offers: 'Opção de serviço', offer_prices: 'Preço', checklist_templates: 'Checklist',
  checklist_template_items: 'Item de checklist', clients: 'Cliente', client_briefings: 'Briefing de cliente',
  campaigns: 'Campanha', campaign_budgets: 'Verba de campanha', strategies: 'Estratégia',
  leads: 'Lead', lead_values: 'Valor de lead', contracts: 'Contrato',
  contract_items: 'Item de contrato', payments: 'Pagamento', bills: 'Conta a pagar', projects: 'Projeto', project_members: 'Equipe do projeto', tasks: 'Tarefa',
  task_dependencies: 'Dependência', events: 'Agenda', roles: 'Cargo', contents: 'Conteúdo',
  content_approval_links: 'Link de aprovação', content_approvals: 'Aprovação de conteúdo',
}
const ACTION: Record<string, string> = { insert: 'criou', update: 'alterou', delete: 'excluiu' }

function Auditoria() {
  const people = usePeople()
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(25)
  const [kind, setKind] = useState('')
  const q = useQuery({
    queryKey: ['t', 'audit_log', 'page', page, size, kind],
    queryFn: () => db.page('audit_log', {
      match: kind ? { table_name: kind } : undefined,
      order: { column: 'at', ascending: false },
      from: (page - 1) * size, to: page * size - 1,
    }),
    placeholderData: (prev) => prev,
  })
  const desc = (r: Record<string, unknown> | null) => (r ? String(r.name ?? r.title ?? r.label ?? r.notes ?? r.key ?? '') : '')
  const rows = q.data?.rows ?? []
  const kinds = Object.entries(TABLE_LABEL).sort((a, b) => a[1].localeCompare(b[1])) as [Table, string][]

  return (
    <>
      <div className="toolbar">
        <span className="mu">Todas as alterações feitas no sistema. O registro não pode ser editado por usuários</span>
        <span className="spacer" />
        <Select value={kind} onChange={(e) => { setKind(e.target.value); setPage(1) }} placeholder="Todos os registros" aria-label="Tipo de registro"
          options={kinds.map(([v, l]) => ({ value: v, label: l }))} />
        {rows.length > 0 && (
          <button className="btn" onClick={() => downloadCsv(
            `auditoria-p${page}.csv`,
            ['Quando', 'Quem', 'Ação', 'Tipo', 'Registro'],
            rows.map((a) => [
              a.at, people.name(a.actor) || 'Sistema', ACTION[a.action] ?? a.action,
              TABLE_LABEL[a.table_name] ?? a.table_name, desc(a.new_data) || desc(a.old_data),
            ]),
          )}><Download aria-hidden />Exportar CSV</button>
        )}
      </div>
      {q.isLoading ? <Loading /> : !rows.length ? <Empty>Nenhuma alteração registrada{kind ? ' para esse tipo' : ''}</Empty> : (
        <>
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Registro</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fdt(a.at)}</td>
                    <td>{people.name(a.actor) || 'Sistema'}</td>
                    <td>{ACTION[a.action] ?? a.action} {TABLE_LABEL[a.table_name]?.toLowerCase() ?? a.table_name}</td>
                    <td>{desc(a.new_data) || desc(a.old_data) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={size} total={q.data?.total ?? 0} onPage={setPage} onPageSize={setSize} />
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------- Dados da empresa
function DadosEmpresa() {
  const { can, company, reload } = useAuth()
  const run = useRun()
  const canEdit = can('configuracoes', 'write')
  const [f, setF] = useState({
    name: company?.name ?? '',
    legal_name: company?.legal_name ?? '',
    document: company?.document ?? '',
    representative_name: company?.representative_name ?? '',
    representative_cpf: company?.representative_cpf ?? '',
    address: company?.address ?? '',
    phone: company?.phone ?? '',
    email: company?.email ?? '',
    default_forum_city: company?.default_forum_city ?? 'São Luís - MA',
  })

  useEffect(() => {
    if (!company) return
    setF({
      name: company.name ?? '',
      legal_name: company.legal_name ?? '',
      document: company.document ?? '',
      representative_name: company.representative_name ?? '',
      representative_cpf: company.representative_cpf ?? '',
      address: company.address ?? '',
      phone: company.phone ?? '',
      email: company.email ?? '',
      default_forum_city: company.default_forum_city ?? 'São Luís - MA',
    })
  }, [company])

  if (!company) return <Loading />
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!company || !f.name.trim()) return
    const ok = await run(() => db.update('companies', { id: company.id }, {
      name: f.name.trim(),
      legal_name: nn(f.legal_name),
      document: nn(f.document),
      representative_name: nn(f.representative_name),
      representative_cpf: nn(f.representative_cpf),
      address: nn(f.address),
      phone: nn(f.phone),
      email: nn(f.email),
      default_forum_city: f.default_forum_city.trim() || 'São Luís - MA',
    }), 'Dados da empresa salvos')
    if (ok) await reload()
  }

  return (
    <form className="panel" onSubmit={save} style={{ display: 'grid', gap: 14, maxWidth: 820 }}>
      <div>
        <h3 style={{ margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
          <Building2 size={18} aria-hidden />Identidade e qualificação jurídica da empresa
        </h3>
        <p className="mu" style={{ margin: 0, fontSize: 13 }}>
          Esses dados identificam a sua empresa como <b>CONTRATADA</b> nos PDFs de contratos, nos extratos financeiros e no cabeçalho do link público de aprovação.
        </p>
      </div>
      <fieldset disabled={!canEdit} style={{ border: 0, margin: 0, padding: 0, minInlineSize: 0 }}>
        <div className="form-grid">
          <Field label="Nome fantasia / Marca *"><input required value={f.name} onChange={set('name')} placeholder="Ex.: Agência Horizonte" /></Field>
          <Field label="Razão social"><input value={f.legal_name} onChange={set('legal_name')} placeholder="Razão social completa" /></Field>
          <Field label="CNPJ / CPF"><input value={f.document} onChange={set('document')} placeholder="00.000.000/0001-00" /></Field>
          <Field label="Foro padrão dos contratos"><input value={f.default_forum_city} onChange={set('default_forum_city')} placeholder="Ex.: São Luís - MA" /></Field>
          <Field label="Representante legal"><input value={f.representative_name} onChange={set('representative_name')} placeholder="Nome do representante na assinatura" /></Field>
          <Field label="CPF do representante"><input value={f.representative_cpf} onChange={set('representative_cpf')} placeholder="000.000.000-00" /></Field>
          <Field label="Telefone"><input value={f.phone} onChange={set('phone')} placeholder="(00) 00000-0000" /></Field>
          <Field label="E-mail institucional"><input type="email" value={f.email} onChange={set('email')} placeholder="contato@suaempresa.com.br" /></Field>
          <Field label="Endereço completo" full><input value={f.address} onChange={set('address')} placeholder="Rua, número, bairro, cidade - UF" /></Field>
        </div>
      </fieldset>
      {canEdit && (
        <div className="bar">
          <button className="btn primary" type="submit" disabled={!f.name.trim()}>Salvar dados da empresa</button>
        </div>
      )}
    </form>
  )
}

// ---------------------------------------------------------------- Empresas (Super-Admin)
function Empresas() {
  const { company: myCompany, reload } = useAuth()
  const run = useRun()
  const { confirm } = useFeedback()
  const companies = useTable('companies', { order: { column: 'name' } })
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Company | null>(null)
  const [createdResult, setCreatedResult] = useState<NewCompanyResult | null>(null)
  const [copied, setCopied] = useState(false)

  async function toggleActive(c: Company) {
    if (c.id === myCompany?.id) return
    const next = !c.active
    const ok = await confirm(
      next
        ? `Reativar a empresa "${c.name}"? Os usuários dela voltarão a acessar o sistema.`
        : `Suspender a empresa "${c.name}"? Todos os usuários dela perderão o acesso imediatamente até a reativação.`,
      { danger: !next, confirmLabel: next ? 'Reativar' : 'Suspender' },
    )
    if (!ok) return
    await run(() => db.updateCompany({ id: c.id, active: next }), next ? 'Empresa reativada' : 'Empresa suspensa')
  }

  function copyCreds() {
    if (!createdResult) return
    const text = `Empresa: ${createdResult.company.name}\nAcesso: ${window.location.origin}/login\nE-mail: ${createdResult.admin.email}\nSenha provisória: ${createdResult.admin.password}`
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  return (
    <>
      <div className="toolbar">
        <span className="mu">Painel de super-administrador: cada empresa tem usuários, clientes, contratos e dados 100% isolados.</span>
        <span className="spacer" />
        <button className="btn primary" onClick={() => setCreating(true)}><Plus aria-hidden />Nova empresa</button>
      </div>

      {companies.isLoading ? <Loading /> : !(companies.data?.length) ? <Empty>Nenhuma empresa cadastrada</Empty> : (
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr><th>Empresa</th><th>CNPJ / CPF</th><th>Foro</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {(companies.data ?? []).map((c) => (
                <tr key={c.id}>
                  <td>
                    <b>{c.name}</b>
                    {c.legal_name && <div className="mu" style={{ fontSize: 12 }}>{c.legal_name}</div>}
                  </td>
                  <td>{c.document || '—'}</td>
                  <td>{c.default_forum_city}</td>
                  <td><Tag color={c.active ? '#2e9e6a' : '#c0392b'}>{c.active ? 'Ativa' : 'Suspensa'}</Tag></td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn sm ghost" onClick={() => setEditing(c)}><Pencil aria-hidden />Editar</button>
                    {c.id !== myCompany?.id && (
                      <button className={`btn sm ${c.active ? 'danger' : ''}`} onClick={() => toggleActive(c)}>
                        {c.active ? 'Suspender' : 'Reativar'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <CompanyCreateModal
          onClose={() => setCreating(false)}
          onCreated={(res) => { setCreating(false); setCreatedResult(res) }}
        />
      )}
      {editing && (
        <CompanyEditModal
          company={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); if (editing.id === myCompany?.id) await reload() }}
        />
      )}
      {createdResult && (
        <Modal open onClose={() => setCreatedResult(null)} title="Empresa e administrador criados" size="sm"
          footer={<>
            <button className="btn" onClick={copyCreds}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copiado' : 'Copiar acesso'}</button>
            <button className="btn primary" onClick={() => setCreatedResult(null)}>Fechar</button>
          </>}>
          <div style={{ display: 'grid', gap: 10 }}>
            <p className="mu" style={{ margin: 0 }}>
              A empresa <b>{createdResult.company.name}</b> foi criada com cargos, etapas e checklist inicial isolados.
              Envie os dados abaixo ao administrador inicial — esta senha provisória só é exibida agora:
            </p>
            <div className="panel" style={{ fontSize: 13, display: 'grid', gap: 4 }}>
              <div><b>E-mail:</b> {createdResult.admin.email}</div>
              <div><b>Senha provisória:</b> <code>{createdResult.admin.password}</code></div>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function CompanyCreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: (r: NewCompanyResult) => void }) {
  const run = useRun()
  const [f, setF] = useState({
    name: '', legal_name: '', document: '', representative_name: '', representative_cpf: '',
    address: '', phone: '', email: '', default_forum_city: 'São Luís - MA',
    admin_name: '', admin_email: '',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!f.name.trim() || !f.admin_name.trim() || !f.admin_email.trim()) return
    const res = await run(() => db.createCompany({
      name: f.name.trim(),
      legal_name: nn(f.legal_name),
      document: nn(f.document),
      representative_name: nn(f.representative_name),
      representative_cpf: nn(f.representative_cpf),
      address: nn(f.address),
      phone: nn(f.phone),
      email: nn(f.email),
      default_forum_city: f.default_forum_city.trim() || 'São Luís - MA',
      admin_name: f.admin_name.trim(),
      admin_email: f.admin_email.trim().toLowerCase(),
    }), 'Empresa criada com sucesso')
    if (res && typeof res === 'object') onCreated(res as NewCompanyResult)
  }

  return (
    <Modal open onClose={onClose} title="Nova empresa" footer={<>
      <button className="btn primary" type="submit" form="form-nova-empresa" disabled={!f.name.trim() || !f.admin_name.trim() || !f.admin_email.trim()}>Criar empresa</button>
      <button className="btn" type="button" onClick={onClose}>Cancelar</button>
    </>}>
      <form id="form-nova-empresa" onSubmit={save} style={{ display: 'grid', gap: 14 }}>
        <div className="form-grid">
          <Field label="Nome da empresa *"><input required autoFocus value={f.name} onChange={set('name')} placeholder="Ex.: Agência Alfa" /></Field>
          <Field label="Foro padrão"><input value={f.default_forum_city} onChange={set('default_forum_city')} placeholder="São Luís - MA" /></Field>
          <Field label="Razão social"><input value={f.legal_name} onChange={set('legal_name')} /></Field>
          <Field label="CNPJ / CPF"><input value={f.document} onChange={set('document')} /></Field>
          <Field label="Representante legal"><input value={f.representative_name} onChange={set('representative_name')} /></Field>
          <Field label="Telefone"><input value={f.phone} onChange={set('phone')} /></Field>
          <Field label="E-mail da empresa"><input type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Endereço"><input value={f.address} onChange={set('address')} /></Field>
        </div>
        <div style={{ borderTop: '1px solid var(--ln)', paddingTop: 12 }}>
          <b style={{ display: 'block', marginBottom: 8 }}>Administrador inicial da empresa</b>
          <div className="form-grid">
            <Field label="Nome do administrador *"><input required value={f.admin_name} onChange={set('admin_name')} placeholder="Ex.: João Silva" /></Field>
            <Field label="E-mail de acesso *"><input required type="email" value={f.admin_email} onChange={set('admin_email')} placeholder="joao@empresa.com" /></Field>
          </div>
        </div>
      </form>
    </Modal>
  )
}

function CompanyEditModal({ company, onClose, onSaved }: { company: Company; onClose: () => void; onSaved: () => void }) {
  const run = useRun()
  const [f, setF] = useState({
    name: company.name ?? '',
    legal_name: company.legal_name ?? '',
    document: company.document ?? '',
    representative_name: company.representative_name ?? '',
    representative_cpf: company.representative_cpf ?? '',
    address: company.address ?? '',
    phone: company.phone ?? '',
    email: company.email ?? '',
    default_forum_city: company.default_forum_city ?? 'São Luís - MA',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!f.name.trim()) return
    const ok = await run(() => db.updateCompany({
      id: company.id,
      name: f.name.trim(),
      legal_name: nn(f.legal_name),
      document: nn(f.document),
      representative_name: nn(f.representative_name),
      representative_cpf: nn(f.representative_cpf),
      address: nn(f.address),
      phone: nn(f.phone),
      email: nn(f.email),
      default_forum_city: f.default_forum_city.trim() || 'São Luís - MA',
    }), 'Empresa atualizada')
    if (ok) onSaved()
  }

  return (
    <Modal open onClose={onClose} title={`Editar · ${company.name}`} footer={<>
      <button className="btn primary" type="submit" form="form-edita-empresa" disabled={!f.name.trim()}>Salvar</button>
      <button className="btn" type="button" onClick={onClose}>Cancelar</button>
    </>}>
      <form id="form-edita-empresa" onSubmit={save} className="form-grid">
        <Field label="Nome fantasia *"><input required value={f.name} onChange={set('name')} /></Field>
        <Field label="Razão social"><input value={f.legal_name} onChange={set('legal_name')} /></Field>
        <Field label="CNPJ / CPF"><input value={f.document} onChange={set('document')} /></Field>
        <Field label="Foro padrão"><input value={f.default_forum_city} onChange={set('default_forum_city')} /></Field>
        <Field label="Representante legal"><input value={f.representative_name} onChange={set('representative_name')} /></Field>
        <Field label="CPF do representante"><input value={f.representative_cpf} onChange={set('representative_cpf')} /></Field>
        <Field label="Telefone"><input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="E-mail"><input type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Endereço" full><input value={f.address} onChange={set('address')} /></Field>
      </form>
    </Modal>
  )
}
