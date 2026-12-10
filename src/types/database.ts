export type UserRole =
  | 'SUPERADMIN'
  | 'ADMINISTRADOR'
  | 'RECEPCIONISTA'
  | 'CAJERO'
  | 'ENTRENADOR'
  | 'CONTADOR'

export type SaasPlan = 'BASICO' | 'PROFESIONAL' | 'EMPRESARIAL'

export interface Gym {
  id: string
  commercial_name: string
  legal_name: string | null
  tax_id: string | null
  logo_url: string | null
  address: string | null
  phone: string | null
  email: string | null
  currency_code: string
  timezone: string
  saas_plan: SaasPlan
  subscription_active: boolean
  subscription_expires_at: string | null
  active: boolean
  created_at: string
}

export interface Profile {
  id: string
  gym_id: string | null
  full_name: string
  email: string
  phone: string | null
  avatar_url: string | null
  role: UserRole
  permissions: Record<string, boolean>
  active: boolean
  last_login_at: string | null
  created_at: string
}

export interface DashboardKPIs {
  total_clients: number
  active_clients: number
  inactive_clients: number
  expiring_memberships: number
  expired_memberships: number
  today_income: number
  month_income: number
  today_expenses: number
  month_expenses: number
  pending_payments_total: number
  pending_payments_count: number
  entries_today: number
  currently_inside: number
}

export interface ActiveCashRegisterSummary {
  id: string
  opened_at: string
  opened_by_name: string | null
  opening_balance: number
  cash_income: number
  transfer_income: number
  card_income: number
  other_income: number
  cash_expenses: number
  non_cash_expenses: number
  expected_cash: number
  total_electronic_income: number
}

export interface CashflowPoint {
  day: string
  income: number
  expenses: number
}

export interface PaymentMethodStat {
  method: string
  is_cash: boolean
  count: number
  total: number
}

export interface DashboardAlerts {
  cash_register_closed: boolean
  low_stock_products: number
  offline_devices: number
  denied_access_today: number
}

export interface RecentAccessItem {
  id: string
  accessed_at: string
  direction: 'ENTRADA' | 'SALIDA'
  method: string
  access_granted: boolean
  denial_reason: string | null
  client_name: string
  document_id: string | null
}

export interface DashboardMetrics {
  kpis: DashboardKPIs
  cash_register: ActiveCashRegisterSummary | null
  cashflow_series: CashflowPoint[]
  payment_methods: PaymentMethodStat[]
  alerts: DashboardAlerts
  recent_access: RecentAccessItem[]
}

export interface NotificationItem {
  id: string
  gym_id: string
  title: string
  message: string
  severity: 'info' | 'warning' | 'error' | 'success'
  read: boolean
  created_at: string
}
