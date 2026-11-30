export type ModuleKey =
  | 'dashboard' | 'crm' | 'clientes' | 'contratos' | 'financeiro'
  | 'projetos' | 'producao' | 'estrategia' | 'equipe' | 'configuracoes'

export type Scope = 'none' | 'own' | 'all'

export interface Permission {
  module: ModuleKey
  scope: Scope
  can_write: boolean
  can_delete: boolean
}

export interface Company {
  id: string
  name: string
  legal_name: string | null
  document: string | null
  representative_name: string | null
  representative_cpf: string | null
  address: string | null
  phone: string | null
  email: string | null
  default_forum_city: string
  active: boolean
  created_at?: string
}

export interface Profile {
  id: string
  name: string
  role: string | null
  link: 'Efetivo' | 'Estagiário'
  active: boolean
  company_id?: string
  is_super_admin?: boolean
}

export interface Option {
  id: string
  set_key: string
  label: string
  color: string | null
  sort: number
  is_final: boolean
  active: boolean
}
