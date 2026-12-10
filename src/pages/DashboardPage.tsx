import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, RefreshCw } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime, formatShortDate } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { DashboardMetrics } from '@/types/database'

const MONO_PIE = ['#09090b', '#3f3f46', '#71717a', '#a1a1aa', '#d4d4d8']

export function DashboardPage() {
  const { activeGym } = useAuth()
  const queryClient = useQueryClient()
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(14)

  const currency = activeGym?.currency_code || 'USD'

  const { data, isLoading, isFetching, error, refetch } = useQuery<DashboardMetrics>({
    queryKey: ['dashboard-metrics', activeGym?.id, rangeDays],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data: rpcData, error: rpcError } = await supabase!.rpc('get_dashboard_metrics', {
        p_gym_id: activeGym!.id,
        p_days: rangeDays,
      })
      if (rpcError) throw new Error(rpcError.message)
      return rpcData as DashboardMetrics
    },
    refetchInterval: 60_000,
  })

  useEffect(() => {
    if (!supabase || !activeGym?.id) return
    const invalidate = () => {
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics', activeGym.id] })
    }
    const channel = supabase
      .channel(`dashboard-live-${activeGym.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments', filter: `gym_id=eq.${activeGym.id}` }, invalidate)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `gym_id=eq.${activeGym.id}` }, invalidate)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'access_logs', filter: `gym_id=eq.${activeGym.id}` }, invalidate)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'memberships', filter: `gym_id=eq.${activeGym.id}` }, invalidate)
      .subscribe()

    return () => {
      supabase?.removeChannel(channel)
    }
  }, [activeGym?.id, queryClient])

  if (error) {
    return (
      <div className="rounded-md border border-destructive/40 bg-card p-6">
        <p className="text-sm font-semibold text-destructive">Error al cargar el Dashboard</p>
        <p className="mt-1 text-xs text-muted-foreground">{error.message}</p>
        <Button variant="outline" size="sm" className="mt-4" onClick={() => refetch()}>
          Reintentar
        </Button>
      </div>
    )
  }

  const kpis = data?.kpis
  const cashRegister = data?.cash_register ?? null
  const alerts = data?.alerts
  const netProfitMonth = (kpis?.month_income ?? 0) - (kpis?.month_expenses ?? 0)

  const cashflowData = (data?.cashflow_series ?? []).map((item) => ({
    ...item,
    label: formatShortDate(item.day),
    income: Number(item.income),
    expenses: Number(item.expenses),
  }))

  const paymentMethodsData = (data?.payment_methods ?? [])
    .map((pm) => ({ ...pm, total: Number(pm.total), count: Number(pm.count) }))
    .filter((pm) => pm.total > 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Dashboard</h1>
          <p className="text-xs text-muted-foreground">
            {activeGym?.commercial_name} · Indicadores operativos y financieros
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-border bg-card p-0.5">
            {([7, 14, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={`rounded-sm px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  rangeDays === days
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {days}D
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Actualizar
          </Button>
        </div>
      </div>

      {/* Unified Architectural KPI Matrix (White & Black) */}
      <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-md border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Clientes
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
            {isLoading ? '—' : kpis?.total_clients ?? 0}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
            {kpis?.active_clients ?? 0} activos · {kpis?.inactive_clients ?? 0} inactivos
          </p>
        </div>

        <div className="p-5">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Membresías
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
            {isLoading ? '—' : kpis?.expiring_memberships ?? 0}
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">por vencer</span>
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
            {kpis?.expired_memberships ?? 0} vencidas · Próximos 7 días
          </p>
        </div>

        <div className="p-5">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Ingresos Hoy
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
            {isLoading ? '—' : formatCurrency(kpis?.today_income ?? 0, currency)}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
            Mes: {formatCurrency(kpis?.month_income ?? 0, currency)}
          </p>
        </div>

        <div className="p-5">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Ganancia Neta (Mes)
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
            {isLoading ? '—' : formatCurrency(netProfitMonth, currency)}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">
            Egresos hoy: {formatCurrency(kpis?.today_expenses ?? 0, currency)}
          </p>
        </div>
      </div>

      {/* Secondary Operational Strip */}
      <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-md border border-border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="flex items-center justify-between px-5 py-3.5">
          <span className="text-xs text-muted-foreground">Accesos hoy</span>
          <span className="text-base font-semibold tabular-nums">{kpis?.entries_today ?? 0}</span>
        </div>
        <div className="flex items-center justify-between px-5 py-3.5">
          <span className="text-xs text-muted-foreground">Clientes actualmente dentro</span>
          <span className="text-base font-semibold tabular-nums">{kpis?.currently_inside ?? 0}</span>
        </div>
        <div className="flex items-center justify-between px-5 py-3.5">
          <span className="text-xs text-muted-foreground">
            Pagos pendientes ({kpis?.pending_payments_count ?? 0})
          </span>
          <span className="text-base font-semibold tabular-nums">
            {formatCurrency(kpis?.pending_payments_total ?? 0, currency)}
          </span>
        </div>
      </div>

      {/* Cash Register & Alerts */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-md border border-border bg-card lg:col-span-2">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold">Resumen de Caja</h2>
              <p className="text-xs text-muted-foreground">
                Efectivo físico separado de transferencias y tarjetas
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={cashRegister ? 'default' : 'secondary'}>
                {cashRegister ? 'Abierta' : 'Cerrada'}
              </Badge>
              <Link
                to="/caja"
                className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline"
              >
                Ir a Caja <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <div className="p-5">
            {cashRegister ? (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="border-l-2 border-border pl-3">
                    <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                      Saldo Inicial
                    </p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">
                      {formatCurrency(Number(cashRegister.opening_balance), currency)}
                    </p>
                  </div>
                  <div className="border-l-2 border-foreground pl-3">
                    <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                      Efectivo Esperado
                    </p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">
                      {formatCurrency(Number(cashRegister.expected_cash), currency)}
                    </p>
                  </div>
                  <div className="border-l-2 border-border pl-3">
                    <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                      Pagos Electrónicos
                    </p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">
                      {formatCurrency(Number(cashRegister.total_electronic_income), currency)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-xs sm:grid-cols-4">
                  <div>
                    <span className="text-muted-foreground">Efectivo</span>
                    <p className="font-semibold tabular-nums">
                      {formatCurrency(Number(cashRegister.cash_income), currency)}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Transferencias</span>
                    <p className="font-semibold tabular-nums">
                      {formatCurrency(Number(cashRegister.transfer_income), currency)}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Tarjetas</span>
                    <p className="font-semibold tabular-nums">
                      {formatCurrency(Number(cashRegister.card_income), currency)}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Egresos Efectivo</span>
                    <p className="font-semibold tabular-nums text-destructive">
                      -{formatCurrency(Number(cashRegister.cash_expenses), currency)}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start justify-between gap-3 py-4 sm:flex-row sm:items-center">
                <div>
                  <p className="text-sm font-medium">No hay un turno de caja abierto.</p>
                  <p className="text-xs text-muted-foreground">
                    Abre la caja diaria para registrar cobros, egresos y realizar el cuadre.
                  </p>
                </div>
                <Link to="/caja">
                  <Button size="sm">Abrir Caja</Button>
                </Link>
              </div>
            )}
          </div>
        </div>

        {/* Alerts */}
        <div className="rounded-md border border-border bg-card">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold">Alertas Administrativas</h2>
          </div>
          <div className="divide-y divide-border px-5 text-xs">
            {alerts?.cash_register_closed && (
              <div className="flex items-center justify-between py-3">
                <span className="font-medium">Caja sin aperturar</span>
                <Link to="/caja" className="underline">
                  Abrir
                </Link>
              </div>
            )}
            {(kpis?.expiring_memberships ?? 0) > 0 && (
              <div className="flex items-center justify-between py-3">
                <span>{kpis?.expiring_memberships} membresía(s) por vencer</span>
                <Link to="/membresias" className="underline">
                  Ver
                </Link>
              </div>
            )}
            {(alerts?.low_stock_products ?? 0) > 0 && (
              <div className="flex items-center justify-between py-3">
                <span>{alerts?.low_stock_products} producto(s) con stock bajo</span>
                <Link to="/inventario" className="underline">
                  Revisar
                </Link>
              </div>
            )}
            {(alerts?.offline_devices ?? 0) > 0 && (
              <div className="flex items-center justify-between py-3">
                <span>{alerts?.offline_devices} dispositivo(s) sin conexión</span>
                <Link to="/accesos" className="underline">
                  Estado
                </Link>
              </div>
            )}
            {!alerts?.cash_register_closed &&
              (kpis?.expiring_memberships ?? 0) === 0 &&
              (alerts?.low_stock_products ?? 0) === 0 &&
              (alerts?.offline_devices ?? 0) === 0 && (
                <p className="py-6 text-muted-foreground">Sin alertas críticas pendientes.</p>
              )}
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-md border border-border bg-card lg:col-span-2">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold">Ingresos vs Egresos ({rangeDays} días)</h2>
          </div>
          <div className="h-64 p-5">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cashflowData} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value: number) => formatCurrency(value, currency)}
                  contentStyle={{
                    borderRadius: '0.25rem',
                    borderColor: 'var(--border)',
                    backgroundColor: 'var(--card)',
                    color: 'var(--foreground)',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="income" name="Ingresos" fill="#18181b" radius={[2, 2, 0, 0]} />
                <Bar dataKey="expenses" name="Egresos" fill="#a1a1aa" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-md border border-border bg-card">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold">Métodos de Pago (Mes)</h2>
          </div>
          <div className="p-5">
            {paymentMethodsData.length > 0 ? (
              <div className="space-y-4">
                <div className="h-40">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={paymentMethodsData}
                        dataKey="total"
                        nameKey="method"
                        cx="50%"
                        cy="50%"
                        innerRadius={42}
                        outerRadius={64}
                      >
                        {paymentMethodsData.map((entry, idx) => (
                          <Cell key={entry.method} fill={MONO_PIE[idx % MONO_PIE.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value: number) => formatCurrency(value, currency)} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-1.5 border-t border-border pt-3 text-xs">
                  {paymentMethodsData.map((pm, idx) => (
                    <div key={pm.method} className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 rounded-xs"
                          style={{ backgroundColor: MONO_PIE[idx % MONO_PIE.length] }}
                        />
                        <span className="text-muted-foreground">{pm.method}</span>
                      </div>
                      <span className="font-semibold tabular-nums">
                        {formatCurrency(pm.total, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="py-16 text-center text-xs text-muted-foreground">
                Sin pagos registrados este mes.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Recent Access Table */}
      <div className="rounded-md border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold">Últimos Accesos</h2>
          <Link to="/accesos" className="text-xs font-medium hover:underline">
            Ver todos
          </Link>
        </div>
        <div className="overflow-x-auto">
          {(data?.recent_access ?? []).length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              Sin accesos registrados.
            </p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-2.5 font-medium">Cliente</th>
                  <th className="px-5 py-2.5 font-medium">Identificación</th>
                  <th className="px-5 py-2.5 font-medium">Método</th>
                  <th className="px-5 py-2.5 font-medium">Dirección</th>
                  <th className="px-5 py-2.5 font-medium">Estado</th>
                  <th className="px-5 py-2.5 font-medium">Fecha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data!.recent_access.map((log) => (
                  <tr key={log.id} className="hover:bg-muted/50">
                    <td className="px-5 py-2.5 font-medium">{log.client_name}</td>
                    <td className="px-5 py-2.5 text-muted-foreground">{log.document_id || '—'}</td>
                    <td className="px-5 py-2.5 text-muted-foreground">{log.method}</td>
                    <td className="px-5 py-2.5">{log.direction}</td>
                    <td className="px-5 py-2.5">
                      <Badge variant={log.access_granted ? 'default' : 'destructive'}>
                        {log.access_granted ? 'Autorizado' : log.denial_reason || 'Denegado'}
                      </Badge>
                    </td>
                    <td className="px-5 py-2.5 text-muted-foreground tabular-nums">
                      {formatDateTime(log.accessed_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
