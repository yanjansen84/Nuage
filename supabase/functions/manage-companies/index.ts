// Na.Nu · Gestão de empresas (Multi-tenant)
// Somente super-administradores (profiles.is_super_admin = true) podem criar empresas e seus primeiros administradores.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'

function allowedOrigins(): string[] {
  return (Deno.env.get('ALLOWED_ORIGIN') ?? '')
    .split(',')
    .map((s: string) => s.trim().replace(/\/+$/, ''))
    .filter((s: string) => s && s !== '*')
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const u = new URL(origin)
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true
    return allowedOrigins().includes(u.origin)
  } catch {
    return false
  }
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
  if (origin && isAllowedOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

const SETS = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '@#$%&*!?']
function randomIndex(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max
  const buf = new Uint32Array(1)
  do crypto.getRandomValues(buf); while (buf[0] >= limit)
  return buf[0] % max
}
function temporaryPassword(length = 14): string {
  const all = SETS.join('')
  const chars = SETS.map((s) => s[randomIndex(s.length)])
  while (chars.length < length) chars.push(all[randomIndex(all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

const optStr = (v: unknown, max = 300) => {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return s ? s.slice(0, max) : null
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  if (req.method !== 'POST') return json(req, { error: 'Método não permitido' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  const asCaller = createClient(url, anon, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const { data: authData, error: authErr } = await asCaller.auth.getUser()
  if (authErr || !authData?.user) return json(req, { error: 'Não autenticado' }, 401)

  const admin = createClient(url, service, { auth: { persistSession: false } })
  const { data: callerProfile } = await admin
    .from('profiles')
    .select('id, company_id, active, is_super_admin')
    .eq('id', authData.user.id)
    .maybeSingle()

  if (!callerProfile?.active || !callerProfile.is_super_admin) {
    return json(req, { error: 'Apenas o super-administrador pode gerenciar empresas' }, 403)
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json(req, { error: 'Corpo da requisição inválido' }, 400)
  }

  const action = typeof body.action === 'string' ? body.action : 'create'

  if (action === 'update') {
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (!id) return json(req, { error: 'Informe a empresa' }, 400)
    if (id === callerProfile.company_id && body.active === false) {
      return json(req, { error: 'Não é possível desativar a empresa principal do super-administrador' }, 400)
    }
    const patch: Record<string, unknown> = {}
    if (typeof body.name === 'string') {
      const n = body.name.trim()
      if (!n || n.length > 120) return json(req, { error: 'Nome da empresa inválido' }, 400)
      patch.name = n
    }
    if ('legal_name' in body) patch.legal_name = optStr(body.legal_name, 200)
    if ('document' in body) patch.document = optStr(body.document, 40)
    if ('representative_name' in body) patch.representative_name = optStr(body.representative_name, 120)
    if ('representative_cpf' in body) patch.representative_cpf = optStr(body.representative_cpf, 30)
    if ('address' in body) patch.address = optStr(body.address, 300)
    if ('phone' in body) patch.phone = optStr(body.phone, 40)
    if ('email' in body) patch.email = optStr(body.email, 254)
    if ('default_forum_city' in body) patch.default_forum_city = optStr(body.default_forum_city, 120) ?? 'São Luís - MA'
    if (typeof body.active === 'boolean') patch.active = body.active

    const { data: updated, error: updErr } = await admin.from('companies').update(patch).eq('id', id).select('*').single()
    if (updErr || !updated) return json(req, { error: 'Não foi possível atualizar a empresa' }, 400)
    return json(req, { company: updated })
  }

  // action === 'create'
  const name = optStr(body.name, 120)
  const adminName = optStr(body.admin_name, 120)
  const adminEmailRaw = typeof body.admin_email === 'string' ? body.admin_email.trim().toLowerCase() : ''
  if (!name || !adminName || !adminEmailRaw) {
    return json(req, { error: 'Informe o nome da empresa, nome e e-mail do administrador inicial' }, 400)
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmailRaw) || adminEmailRaw.length > 254) {
    return json(req, { error: 'E-mail do administrador inválido' }, 400)
  }

  const companyInsert = {
    name,
    legal_name: optStr(body.legal_name, 200),
    document: optStr(body.document, 40),
    representative_name: optStr(body.representative_name, 120),
    representative_cpf: optStr(body.representative_cpf, 30),
    address: optStr(body.address, 300),
    phone: optStr(body.phone, 40),
    email: optStr(body.email, 254),
    default_forum_city: optStr(body.default_forum_city, 120) ?? 'São Luís - MA',
    active: true,
  }

  const { data: company, error: compErr } = await admin.from('companies').insert(companyInsert).select('*').single()
  if (compErr || !company) {
    console.error('Falha ao criar empresa:', compErr?.message)
    return json(req, { error: 'Não foi possível criar a empresa' }, 400)
  }

  const { error: seedErr } = await admin.rpc('seed_company_defaults', { p_company: company.id })
  if (seedErr) {
    console.error('Falha no seed_company_defaults:', seedErr.message)
    await admin.from('companies').delete().eq('id', company.id)
    return json(req, { error: 'Erro ao inicializar dados padrão da empresa' }, 500)
  }

  const password = temporaryPassword()
  const { data: userData, error: userErr } = await admin.auth.admin.createUser({
    email: adminEmailRaw,
    password,
    email_confirm: true,
    user_metadata: { name: adminName, must_change_password: true },
    app_metadata: { role: 'ceo', company_id: company.id },
  })
  if (userErr || !userData?.user) {
    console.error('Falha ao criar admin da empresa:', userErr?.message)
    await admin.from('companies').delete().eq('id', company.id)
    const already = /already|exists|registered/i.test(userErr?.message ?? '')
    return json(req, {
      error: already ? 'Já existe um usuário com este e-mail no sistema.' : 'Não foi possível criar o administrador da empresa.',
    }, already ? 409 : 400)
  }

  const [{ error: profErr }, { error: detErr }] = await Promise.all([
    admin.from('profiles').update({
      company_id: company.id,
      role: 'ceo',
      name: adminName,
      active: true,
      is_super_admin: false,
    }).eq('id', userData.user.id),
    admin.from('profile_details').update({ company_id: company.id }).eq('id', userData.user.id),
  ])
  if (profErr || detErr) {
    console.error('Falha ao vincular admin à empresa:', profErr?.message ?? detErr?.message)
    await admin.auth.admin.deleteUser(userData.user.id)
    await admin.from('companies').delete().eq('id', company.id)
    return json(req, { error: 'Erro ao inicializar o administrador da empresa' }, 500)
  }

  return json(req, {
    company,
    admin: { id: userData.user.id, email: adminEmailRaw, password },
  })
})
