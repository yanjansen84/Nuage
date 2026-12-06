import { ChevronLeft, ChevronRight, Pencil } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { db } from '../data/db'
import { usePeople, useRun, useTable } from '../data/hooks'
import type { Content, EventRow, Task } from '../data/types'
import { useAuth } from '../lib/auth'
import { useFeedback } from '../ui/Feedback'
import { Modal } from '../ui/Modal'
import { addDays, Empty, Field, fdFull, Loading, money, nn, PageHead, Seg, Select, today } from '../ui/kit'
import { minEnd } from './contratosUtil'
import { TaskForm } from './Projetos'
import { ContentForm } from './Conteudo'

type Kind = 'conteudo' | 'tarefa' | 'projeto' | 'compromisso' | 'pagamento' | 'contrato' | 'lead'
const KIND: Record<Kind, { label: string; color: string }> = {
  compromisso: { label: 'Compromissos', color: '#0e9aa7' },
  conteudo: { label: 'Conteúdos', color: '#2f80ed' },
  tarefa: { label: 'Tarefas', color: '#ea5c2a' },
  projeto: { label: 'Entregas de projeto', color: '#5b4bdb' },
  pagamento: { label: 'Vencimentos', color: '#2e9e6a' },
  contrato: { label: 'Contratos', color: '#b97d00' },
  lead: { label: 'Retornos comerciais', color: '#d6336c' },
}

interface Item {
  key: string; kind: Kind; date: string; time?: string | null; title: string; sub: string; done?: boolean
  clientId: string | null; open: () => void
}

const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`

export default function Agenda() {
  const { can } = useAuth()
  const navigate = useNavigate()
  const [sp, setSp] = useSearchParams()
  const client = sp.get('cliente') ?? ''
  const setClient = (v: string) => { const n = new URLSearchParams(sp); if (v) n.set('cliente', v); else n.delete('cliente'); setSp(n, { replace: true }) }
  const [view, setView] = useState<'mes' | 'lista'>('mes')
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [hidden, setHidden] = useState<Kind[]>([])
  const [day, setDay] = useState<string | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [event, setEvent] = useState<EventRow | { date: string } | null>(null)

  const clients = useTable('clients', { order: { column: 'name' }, enabled: can('clientes') })
  const events = useTable('events', { order: { column: 'date' } })
  const eventParticipants = useTable('event_participants')
  const tasks = useTable('tasks', { enabled: can('projetos') })
  const projects = useTable('projects', { enabled: can('projetos') })
  const contracts = useTable('contracts', { enabled: can('contratos') })
  const payments = useTable('payments', { enabled: can('financeiro') })
  const leads = useTable('leads', { enabled: can('crm') })
  const contents = useTable('contents', { enabled: can('producao') })
  const [content, setContent] = useState<Content | null>(null)
  const people = usePeople()

  const cname = (id: string | null | undefined) => clients.data?.find((c) => c.id === id)?.name
  const contractClient = (id: string) => contracts.data?.find((k) => k.id === id)?.client_id ?? null

  const all = useMemo<Item[]>(() => {
    const out: Item[] = []
    for (const e of events.data ?? []) {
      const partIds = (eventParticipants.data ?? []).filter((ep) => ep.event_id === e.id).map((ep) => ep.profile_id)
      const who = partIds.length
        ? partIds.map((pid) => people.name(pid)).filter(Boolean).join(', ')
        : e.profile_id
          ? people.name(e.profile_id)
          : e.all_company === false
            ? 'Sem participantes'
            : 'Toda a agência'
      out.push({
        key: `e${e.id}`, kind: 'compromisso', date: e.date, time: e.time?.slice(0, 5), title: e.title,
        sub: [cname(e.client_id), who].filter(Boolean).join(' · '),
        clientId: e.client_id, open: () => setEvent(e),
      })
    }
    for (const c of contents.data ?? []) if (c.publish_date) out.push({
      key: `c${c.id}`, kind: 'conteudo', date: c.publish_date, time: c.publish_time?.slice(0, 5), title: c.title, done: !!c.posted_at,
      sub: [cname(c.client_id), c.channel, c.posted_at ? 'postado' : 'a postar'].filter(Boolean).join(' · '),
      clientId: c.client_id, open: () => setContent(c),
    })
    for (const t of tasks.data ?? []) if (t.due_date) out.push({
      key: `t${t.id}`, kind: 'tarefa', date: t.due_date, title: t.title, done: !!t.done_at,
      sub: [cname(t.client_id), people.name(t.owner_id) || 'sem responsável'].filter(Boolean).join(' · '),
      clientId: t.client_id, open: () => setTask(t),
    })
    for (const p of projects.data ?? []) if (p.due_date) out.push({
      key: `p${p.id}`, kind: 'projeto', date: p.due_date, title: `Entrega: ${p.name}`,
      sub: [cname(p.client_id), people.name(p.owner_id)].filter(Boolean).join(' · '),
      clientId: p.client_id, open: () => navigate(`/projetos?projeto=${p.id}`),
    })
    for (const p of payments.data ?? []) if (p.status !== 'cancelado') out.push({
      key: `$${p.id}`, kind: 'pagamento', date: p.due_date, title: `Vencimento ${money(p.amount)}`, done: p.status === 'pago',
      sub: [cname(contractClient(p.contract_id)), p.notes].filter(Boolean).join(' · '),
      clientId: contractClient(p.contract_id), open: () => navigate('/financeiro'),
    })
    for (const k of contracts.data ?? []) {
      if (k.status === 'rascunho') continue
      const open = () => navigate(`/contratos/${k.id}`)
      if (k.start_date) out.push({ key: `ks${k.id}`, kind: 'contrato', date: k.start_date, title: 'Início do contrato', sub: cname(k.client_id) ?? '', clientId: k.client_id, open })
      const end = minEnd(k)
      if (end && k.status === 'ativo') {
        out.push({ key: `ke${k.id}`, kind: 'contrato', date: end, title: 'Fim do prazo mínimo', sub: `${cname(k.client_id) ?? ''} · renovação ${k.renewal === 'automatica' ? 'automática' : 'manual'}`, clientId: k.client_id, open })
        if (k.notice_days) out.push({ key: `kn${k.id}`, kind: 'contrato', date: addDays(end, -k.notice_days), title: `Limite do aviso prévio (${k.notice_days} dias)`, sub: cname(k.client_id) ?? '', clientId: k.client_id, open })
      }
    }
    for (const l of leads.data ?? []) if (l.follow_up && !l.client_id) out.push({
      key: `l${l.id}`, kind: 'lead', date: l.follow_up, title: `Retorno: ${l.name}`, sub: [l.company, people.name(l.owner_id)].filter(Boolean).join(' · '),
      clientId: l.client_id, open: () => navigate('/comercial'),
    })
    return out.sort((a, b) => (a.date + (a.time ?? '99')).localeCompare(b.date + (b.time ?? '99')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.data, eventParticipants.data, contents.data, tasks.data, projects.data, payments.data, contracts.data, leads.data, clients.data, people.data])

  const items = all.filter((i) => !hidden.includes(i.kind) && (!client || i.clientId === client))
  const kinds = (Object.keys(KIND) as Kind[]).filter((k) =>
    k === 'compromisso' || (k === 'conteudo' ? can('producao') : k === 'tarefa' || k === 'projeto' ? can('projetos') : k === 'pagamento' ? can('financeiro') : k === 'contrato' ? can('contratos') : can('crm')))
  const td = today()
  const loading = events.isLoading || tasks.isLoading

  // ---------- mês ----------
  const y = month.getFullYear(), m = month.getMonth()
  const first = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate()
  const byDay = (d: string) => items.filter((i) => i.date === d)
  const monthLabel = month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })

  // ---------- lista ----------
  const late = items.filter((i) => i.date < td && !i.done && (i.kind === 'tarefa' || i.kind === 'pagamento' || i.kind === 'conteudo'))
  const upcoming = items.filter((i) => i.date >= td && i.date <= addDays(td, 60))
  const groups = upcoming.reduce<Record<string, Item[]>>((a, i) => { (a[i.date] ||= []).push(i); return a }, {})

  const row = (i: Item) => (
    <button key={i.key} type="button" className="row" onClick={i.open} style={{ borderLeft: `5px solid ${KIND[i.kind].color}` }}>
      <div>
        <b style={i.done ? { textDecoration: 'line-through', opacity: .6 } : undefined}>{i.time ? `${i.time} · ` : ''}{i.title}</b><br />
        <small>{i.sub}</small>
      </div>
      <span className="tag" style={{ background: KIND[i.kind].color, color: '#fff' }}>{KIND[i.kind].label.replace(/s$/, '').replace('Entregas de projeto', 'Entrega').replace('Retornos comerciais', 'Retorno')}</span>
    </button>
  )
  const dayLabel = (d: string) => { const x = new Date(d + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }); return x.charAt(0).toUpperCase() + x.slice(1) }

  return (
    <>
      <PageHead title="Agenda" sub={client ? `Tudo o que está programado para ${cname(client) ?? 'o cliente'}.` : 'Tudo o que está programado na agência. Escolha um cliente para filtrar.'}
        actions={<button className="btn primary" onClick={() => setEvent({ date: td })}>Novo compromisso</button>} />

      <div className="toolbar">
        {can('clientes') && <Select value={client} onChange={(e) => setClient(e.target.value)} placeholder="Todos os clientes" aria-label="Cliente"
          options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />}
        <Seg value={view} onChange={setView} items={[['mes', 'Mês'], ['lista', 'Próximos 60 dias']]} />
        <div className="legend">
          {kinds.map((k) => (
            <label key={k} className={hidden.includes(k) ? 'off' : ''}>
              <input type="checkbox" checked={!hidden.includes(k)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((x) => x !== k) : [...hidden, k])} />
              <i style={{ background: KIND[k].color }} />{KIND[k].label}
            </label>
          ))}
        </div>
      </div>

      {loading ? <Loading /> : view === 'mes' ? (
        <>
          <div className="toolbar month-nav">
            <button className="btn icon" aria-label="Mês anterior" onClick={() => setMonth(new Date(y, m - 1, 1))}><ChevronLeft aria-hidden /></button>
            <b className="label">{monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)}</b>
            <button className="btn icon" aria-label="Próximo mês" onClick={() => setMonth(new Date(y, m + 1, 1))}><ChevronRight aria-hidden /></button>
            <button className="btn" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)) }}>Hoje</button>
          </div>
          <div className="mg" role="grid" aria-label={`Calendário de ${monthLabel}`}>
            {WEEK.map((w) => <div key={w} className="h" role="columnheader">{w}</div>)}
            {Array.from({ length: first }, (_, i) => <div key={`b${i}`} className="blank" />)}
            {Array.from({ length: days }, (_, i) => {
              const d = ymd(y, m, i + 1)
              const list = byDay(d)
              return (
                <button key={d} type="button" className={`day ${d === td ? 'today' : ''} ${d < td ? 'past' : ''}`} onClick={() => setDay(d)} aria-label={`${dayLabel(d)}, ${list.length} itens`}>
                  <b>{i + 1}</b>
                  {list.slice(0, 3).map((it) => (
                    <em key={it.key} style={{ background: KIND[it.kind].color, ...(it.done ? { opacity: .5, textDecoration: 'line-through' } : {}) }}>
                      {it.time ? `${it.time} ` : ''}{it.title}
                    </em>
                  ))}
                  {list.length > 3 && <small>+{list.length - 3}</small>}
                </button>
              )
            })}
          </div>
        </>
      ) : (
        <>
          {late.length > 0 && <><h2>Atrasados</h2>{late.map(row)}</>}
          {Object.keys(groups).length ? Object.entries(groups).map(([d, list]) => (
            <div key={d}>
              <h2>{d === td ? 'Hoje' : d === addDays(td, 1) ? 'Amanhã' : dayLabel(d)}</h2>
              {list.map(row)}
            </div>
          )) : <Empty>Nada programado nos próximos 60 dias{client ? ' para este cliente' : ''}.</Empty>}
        </>
      )}

      {day && (
        <Modal open onClose={() => setDay(null)} title={dayLabel(day)}
          footer={<><button className="btn primary" onClick={() => { setEvent({ date: day }); setDay(null) }}>Novo compromisso neste dia</button><button className="btn" onClick={() => setDay(null)}>Fechar</button></>}>
          {byDay(day).length ? byDay(day).map((i) => row({ ...i, open: () => { setDay(null); i.open() } })) : <p className="mu">Nada programado neste dia</p>}
        </Modal>
      )}
      {content && <ContentForm key={content.id} content={content} onClose={() => setContent(null)} />}
      {task && <TaskForm key={task.id} task={task} onClose={() => setTask(null)} onOpen={setTask} />}
      {event && <EventForm key={'id' in event ? event.id : `new-${event.date}`} event={'id' in event ? event : null} date={event.date} defaultClient={client} allEvents={events.data ?? []} onClose={() => setEvent(null)} />}
    </>
  )
}

function newUuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function shiftEventDate(isoDate: string, freq: 'daily' | 'weekly' | 'monthly', step: number) {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (freq === 'monthly') {
    const t = new Date(y, m - 1 + step, 1)
    const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
  }
  const dt = new Date(y, m - 1, d, 12)
  dt.setDate(dt.getDate() + (freq === 'weekly' ? step * 7 : step))
  return dt.toLocaleDateString('sv-SE')
}

const FREQ_LABEL: Record<string, string> = { daily: 'Diário', weekly: 'Semanal', monthly: 'Mensal' }

export function EventForm({ event, date, defaultClient, allEvents = [], onClose }: { event: EventRow | null; date: string; defaultClient: string; allEvents?: EventRow[]; onClose: () => void }) {
  const { can, profile } = useAuth()
  const run = useRun()
  const { confirm } = useFeedback()
  const people = usePeople()
  const clients = useTable('clients', { order: { column: 'name' }, enabled: can('clientes') })
  const existingParts = useTable('event_participants', { match: { event_id: event?.id ?? '' }, enabled: !!event })
  const me = db.currentUserId() ?? profile?.id
  const canEdit = !event || event.created_by === me || can('configuracoes', 'write')
  // compromisso existente abre só para leitura; "Editar" libera os campos
  const [editing, setEditing] = useState(!event)
  const initialAllCompany = event ? (event.all_company ?? (event.profile_id == null)) : true
  const initial = () => ({
    title: event?.title ?? '', date: event?.date ?? date, time: event?.time?.slice(0, 5) ?? '',
    client_id: event?.client_id ?? defaultClient, notes: event?.notes ?? '', recurrence: event?.recurrence?.freq ?? '',
  })
  const [f, setF] = useState(initial)
  const [allCompany, setAllCompany] = useState(initialAllCompany)
  const [partIds, setPartIds] = useState<string[] | null>(null)
  const [times, setTimes] = useState('12')

  const savedParts = (existingParts.data ?? []).map((p) => p.profile_id)
  const selectedIds = partIds ?? (savedParts.length ? savedParts : event?.profile_id ? [event.profile_id] : [])

  const cancelEdit = () => {
    setF(initial())
    setAllCompany(initialAllCompany)
    setPartIds(null)
    setEditing(false)
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const n = Math.min(52, Math.max(2, Math.trunc(Number(times)) || 0))
  const canRepeat = !event || !event.series_id
  const valid = Boolean(
    f.title.trim()
    && f.date
    && (allCompany || selectedIds.length > 0)
    && (!canRepeat || !f.recurrence || Number(times) >= 2),
  )
  const nextInSeries = event?.series_id ? allEvents.filter((e) => e.series_id === event.series_id && e.date >= event.date) : []

  async function syncParticipants(eventIds: string[], chosenIds: string[]) {
    for (const eid of eventIds) await db.remove('event_participants', { event_id: eid })
    if (!allCompany && chosenIds.length) {
      await db.insertMany('event_participants', eventIds.flatMap((eid) => chosenIds.map((pid) => ({ event_id: eid, profile_id: pid }))))
    }
  }

  async function save() {
    if (!valid) return
    const chosenIds = allCompany ? [] : selectedIds
    const primaryProfile = allCompany ? null : (chosenIds.length === 1 ? chosenIds[0] : null)
    const base = {
      title: f.title.trim(), date: f.date, time: f.time || null,
      all_company: allCompany, profile_id: primaryProfile,
      client_id: f.client_id || null, notes: nn(f.notes),
    }
    const freq = f.recurrence ? (f.recurrence as 'daily' | 'weekly' | 'monthly') : null
    const ok = await run(async () => {
      if (event) {
        if (canRepeat && freq) {
          const series_id = newUuid()
          await db.update('events', { id: event.id }, { ...base, series_id, recurrence: { freq }, recurrence_source_id: null })
          await syncParticipants([event.id], chosenIds)
          const extraIds = Array.from({ length: n - 1 }, () => newUuid())
          const extraRows: Partial<EventRow>[] = extraIds.map((eid, idx) => ({
            ...base,
            id: eid,
            date: shiftEventDate(f.date, freq, idx + 1),
            series_id,
            recurrence: { freq },
            recurrence_source_id: event.id,
          }))
          await db.insertMany('events', extraRows)
          if (!allCompany && chosenIds.length) {
            await db.insertMany('event_participants', extraIds.flatMap((eid) => chosenIds.map((pid) => ({ event_id: eid, profile_id: pid }))))
          }
          return
        }
        await db.update('events', { id: event.id }, base)
        await syncParticipants([event.id], chosenIds)
        return
      }

      if (!freq) {
        const created = await db.insert('events', { ...base, series_id: null, recurrence: null, recurrence_source_id: null })
        if (!allCompany && chosenIds.length) {
          await db.insertMany('event_participants', chosenIds.map((pid) => ({ event_id: created.id, profile_id: pid })))
        }
        return
      }

      const ids = Array.from({ length: n }, () => newUuid())
      const series_id = newUuid()
      // Todos os itens usam exatamente as mesmas chaves para compatibilidade com insert em lote do PostgREST
      const rows: Partial<EventRow>[] = ids.map((eid, i) => ({
        ...base,
        id: eid,
        date: i === 0 ? f.date : shiftEventDate(f.date, freq, i),
        series_id,
        recurrence: { freq },
        recurrence_source_id: i === 0 ? null : ids[0],
      }))
      await db.insertMany('events', rows)
      if (!allCompany && chosenIds.length) {
        await db.insertMany('event_participants', ids.flatMap((eid) => chosenIds.map((pid) => ({ event_id: eid, profile_id: pid }))))
      }
    }, canRepeat && freq ? `${n} compromissos recorrentes salvos` : 'Compromisso salvo')
    if (ok) onClose()
  }
  async function remove(scope: 'um' | 'proximos' = 'um') {
    if (!event) return
    const msg = scope === 'um' ? 'Excluir este compromisso?' : `Excluir este e os próximos ${nextInSeries.length - 1} compromisso(s) da série?`
    if (!(await confirm(msg, { danger: true, confirmLabel: 'Excluir' }))) return
    const ok = await run(async () => {
      if (scope === 'um') return db.remove('events', { id: event.id })
      for (const e of nextInSeries) await db.remove('events', { id: e.id })
    }, scope === 'um' ? 'Compromisso excluído' : 'Série de compromissos excluída')
    if (ok) onClose()
  }

  return (
    <Modal open onClose={onClose} title={!event ? 'Novo compromisso' : editing ? 'Editar compromisso' : 'Compromisso'}
      footer={<>
        {canEdit && !editing && <button className="btn primary" onClick={() => setEditing(true)}><Pencil aria-hidden />Editar</button>}
        {canEdit && editing && <button className="btn primary" onClick={save} disabled={!valid}>Salvar</button>}
        {event && editing
          ? <button className="btn" onClick={cancelEdit}>Cancelar edição</button>
          : <button className="btn" onClick={onClose}>{event ? 'Fechar' : 'Cancelar'}</button>}
        {event && editing && canEdit && <>
          <button className="btn danger push" onClick={() => remove('um')}>Excluir</button>
          {nextInSeries.length > 1 && <button className="btn danger" onClick={() => remove('proximos')}>Excluir este e os próximos</button>}
        </>}
      </>}>
      <fieldset disabled={!canEdit || !editing} className={editing ? undefined : 'readonly'} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="form-grid">
          <Field label="Título *" full><input value={f.title} onChange={set('title')} autoFocus={!event} placeholder="Ex.: Reunião de alinhamento, captação de vídeo" /></Field>
          <Field label="Data *"><input type="date" value={f.date} onChange={set('date')} /></Field>
          <Field label="Horário"><input type="time" value={f.time} onChange={set('time')} /></Field>
          {can('clientes') && <Field label="Cliente"><Select value={f.client_id} onChange={set('client_id')} placeholder="Sem cliente (interno)" options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.name }))} /></Field>}
          {canRepeat && (
            <>
              <Field label="Repetir" hint="Cria automaticamente as próximas ocorrências na agenda">
                <Select value={f.recurrence} onChange={(e) => {
                  const v = e.target.value
                  setF({ ...f, recurrence: v })
                  if (v === 'daily') setTimes('14')
                  else if (v === 'weekly' || v === 'monthly') setTimes('12')
                }} placeholder="Não repete"
                  options={[{ value: 'daily', label: 'Diariamente' }, { value: 'weekly', label: 'Semanalmente' }, { value: 'monthly', label: 'Mensalmente' }]} />
              </Field>
              {f.recurrence && (
                <Field label="Repetições" hint="Quantidade de ocorrências (2 a 52)">
                  <input type="number" min={2} max={52} value={times} onChange={(e) => setTimes(e.target.value)} />
                </Field>
              )}
            </>
          )}
          <Field label="Observações" full><textarea value={f.notes} onChange={set('notes')} placeholder="Pauta, local, link da reunião…" /></Field>
        </div>

        <fieldset className="box">
          <legend>Participantes</legend>
          <div className="toolbar" style={{ margin: '4px 0 8px' }}>
            <Seg
              value={allCompany ? 'all' : 'pick'}
              onChange={(v) => {
                if (v === 'all') setAllCompany(true)
                else {
                  setAllCompany(false)
                  if (!selectedIds.length && me) setPartIds([me])
                }
              }}
              items={[['all', 'Toda a agência'], ['pick', 'Selecionar participantes']]}
            />
            {!allCompany && editing && people.active.length > 0 && (
              <>
                <span className="spacer" />
                <button type="button" className="btn sm ghost" onClick={() => setPartIds(people.active.map((p) => p.id))}>Marcar todos</button>
                <button type="button" className="btn sm ghost" onClick={() => setPartIds([])}>Limpar</button>
              </>
            )}
          </div>
          {allCompany ? (
            <p className="mu" style={{ margin: 0, fontSize: 13 }}>Todos os integrantes ativos da empresa serão incluídos e notificados.</p>
          ) : (
            <div className="checks">
              {people.active.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(p.id)}
                    onChange={(e) => setPartIds(e.target.checked ? [...selectedIds, p.id] : selectedIds.filter((x) => x !== p.id))}
                  />
                  {p.name}
                </label>
              ))}
              {selectedIds.length === 0 && (
                <p className="mu" style={{ width: '100%', margin: '4px 0 0', color: 'var(--er)', fontSize: 12 }}>
                  Selecione ao menos um participante ou escolha "Toda a agência".
                </p>
              )}
            </div>
          )}
        </fieldset>
      </fieldset>
      {event?.recurrence?.freq && (
        <p className="money-note" style={{ marginTop: 12 }}>
          Compromisso recorrente ({FREQ_LABEL[event.recurrence.freq] ?? event.recurrence.freq}). Alterações aqui valem apenas para esta data.
        </p>
      )}
      {event && <p className="hist">Criado em {fdFull(event.created_at)}</p>}
    </Modal>
  )
}
