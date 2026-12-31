import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  DollarSign,
  History,
  Plus,
  Search,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime, formatShortDate } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

interface ReceivableRow {
  id: string
  gym_id: string
  client_id: string
  source_type: 'MEMBRESIA' | 'POS' | 'OTRO'
  concept: string
  total_amount: number
  paid_amount: number
  balance: number
  due_date: string | null
  status: 'PENDIENTE' | 'PARCIAL' | 'PAGADO' | 'ANULADO'
  notes: string | null
  created_at: string
  clients?: {
    first_name: string
    last_name: string
    document_id: string
    phone: string | null
  } | null
}

export function ReceivablesPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'OPEN' | 'OVERDUE' | 'PAID' | 'ALL'>('OPEN')
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'MEMBRESIA' | 'POS' | 'OTRO'>('ALL')

  // Modals
  const [newModal, setNewModal] = useState(false)
  const [payTarget, setPayTarget] = useState<ReceivableRow | null>(null)
  const [historyTarget, setHistoryTarget] = useState<ReceivableRow | null>(null)

  const [newForm, setNewForm] = useState({
    client_id: '',
    source_type: 'OTRO' as 'MEMBRESIA' | 'POS' | 'OTRO',
    concept: '',
    total_amount: '',
    initial_payment: '0',
    payment_method_id: '',
    due_date: '',
    notes: '',
  })

  const [payForm, setPayForm] = useState({
    amount: '',
    payment_method_id: '',
    bank_reference: '',
    notes: '',
  })

  const { data: receivables = [], isLoading } = useQuery<ReceivableRow[]>({
    queryKey: ['client-receivables', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('client_receivables')
        .select('*, clients(first_name, last_name, document_id, phone)')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      return (data ?? []) as ReceivableRow[]
    },
  })

  const { data: clients = [] } = useQuery({
    queryKey: ['clients-select', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('clients')
        .select('id, first_name, last_name, document_id')
        .eq('gym_id', activeGym!.id)
        .order('first_name')
      return data ?? []
    },
  })

  const { data: paymentMethods = [] } = useQuery({
    queryKey: ['payment-methods', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('payment_methods')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .eq('active', true)
        .order('is_cash', { ascending: false })
      return data ?? []
    },
  })

  const { data: todayPayments = [] } = useQuery({
    queryKey: ['receivable-payments-today', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const startOfDay = new Date()
      startOfDay.setHours(0, 0, 0, 0)
      const { data } = await supabase!
        .from('receivable_payments')
        .select('amount')
        .eq('gym_id', activeGym!.id)
        .gte('paid_at', startOfDay.toISOString())
      return data ?? []
    },
  })

  const { data: paymentHistory = [] } = useQuery({
    queryKey: ['receivable-history', historyTarget?.id],
    enabled: Boolean(supabase && historyTarget?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('receivable_payments')
        .select('*, payments(receipt_number, bank_reference, payment_methods(name))')
        .eq('receivable_id', historyTarget!.id)
        .order('paid_at', { ascending: false })
      return data ?? []
    },
  })

  const todayStr = new Date().toISOString().slice(0, 10)

  const metrics = useMemo(() => {
    const open = receivables.filter((r) => r.status === 'PENDIENTE' || r.status === 'PARCIAL')
    const totalPending = open.reduce((acc, r) => acc + Number(r.balance || 0), 0)
    const uniqueClients = new Set(open.map((r) => r.client_id)).size
    const overdue = open.filter((r) => r.due_date && r.due_date < todayStr)
    const collectedToday = (todayPayments as any[]).reduce(
      (acc, p) => acc + Number(p.amount || 0),
      0,
    )
    return {
      totalPending,
      uniqueClients,
      overdueCount: overdue.length,
      collectedToday,
    }
  }, [receivables, todayPayments, todayStr])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return receivables.filter((r) => {
      const isOpen = r.status === 'PENDIENTE' || r.status === 'PARCIAL'
      const isOverdue = isOpen && Boolean(r.due_date && r.due_date < todayStr)
      if (statusFilter === 'OPEN' && !isOpen) return false
      if (statusFilter === 'OVERDUE' && !isOverdue) return false
      if (statusFilter === 'PAID' && r.status !== 'PAGADO') return false
      if (sourceFilter !== 'ALL' && r.source_type !== sourceFilter) return false
      if (!q) return true
      const fullName = `${r.clients?.first_name ?? ''} ${r.clients?.last_name ?? ''}`.toLowerCase()
      const doc = (r.clients?.document_id ?? '').toLowerCase()
      return fullName.includes(q) || doc.includes(q) || r.concept.toLowerCase().includes(q)
    })
  }, [receivables, search, statusFilter, sourceFilter, todayStr])

  const createReceivableMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      if (!newForm.client_id) throw new Error('Selecciona un cliente')
      const total = Number(newForm.total_amount)
      const initial = Math.max(0, Number(newForm.initial_payment || 0))
      if (!Number.isFinite(total) || total <= 0) throw new Error('Ingresa un monto total válido')
      if (initial > total) throw new Error('El abono inicial no puede superar el total')

      const { data: created, error } = await supabase
        .from('client_receivables')
        .insert({
          gym_id: activeGym.id,
          client_id: newForm.client_id,
          source_type: newForm.source_type,
          concept: newForm.concept.trim(),
          total_amount: total,
          paid_amount: 0,
          due_date: newForm.due_date || null,
          status: 'PENDIENTE',
          notes: newForm.notes.trim() || null,
          created_by: user.id,
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)

      if (initial > 0) {
        const pmId = newForm.payment_method_id || (paymentMethods as any[])[0]?.id
        if (!pmId) throw new Error('Selecciona un método de pago para el abono inicial')
        const { error: payErr } = await supabase.rpc('pay_client_receivable', {
          p_receivable_id: created.id,
          p_amount: initial,
          p_payment_method_id: pmId,
          p_notes: 'Abono inicial',
        })
        if (payErr) throw new Error(payErr.message)
      }
    },
    onSuccess: () => {
      toast.success('Cuenta por cobrar registrada')
      queryClient.invalidateQueries({ queryKey: ['client-receivables'] })
      queryClient.invalidateQueries({ queryKey: ['receivable-payments-today'] })
      queryClient.invalidateQueries({ queryKey: ['cash-register-active'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      setNewModal(false)
      setNewForm({
        client_id: '',
        source_type: 'OTRO',
        concept: '',
        total_amount: '',
        initial_payment: '0',
        payment_method_id: '',
        due_date: '',
        notes: '',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const payMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !payTarget) throw new Error('Cuenta no seleccionada')
      const amount = Number(payForm.amount)
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Ingresa un monto mayor a 0')
      const pmId = payForm.payment_method_id || (paymentMethods as any[])[0]?.id
      if (!pmId) throw new Error('Selecciona un método de pago')

      const { data, error } = await supabase.rpc('pay_client_receivable', {
        p_receivable_id: payTarget.id,
        p_amount: amount,
        p_payment_method_id: pmId,
        p_bank_reference: payForm.bank_reference.trim() || null,
        p_notes: payForm.notes.trim() || null,
      })
      if (error) throw new Error(error.message)
      return data
    },
    onSuccess: (res: any) => {
      toast.success(`Abono registrado (${res?.receipt_number || 'OK'}) e integrado en Caja`)
      queryClient.invalidateQueries({ queryKey: ['client-receivables'] })
      queryClient.invalidateQueries({ queryKey: ['receivable-payments-today'] })
      queryClient.invalidateQueries({ queryKey: ['cash-register-active'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      setPayTarget(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const voidMutation = useMutation({
    mutationFn: async (id: string) => {
      if (!supabase) return
      const { error } = await supabase
        .from('client_receivables')
        .update({ status: 'ANULADO', updated_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.info('Cuenta anulada')
      queryClient.invalidateQueries({ queryKey: ['client-receivables'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const openPayModal = (rec: ReceivableRow) => {
    setPayTarget(rec)
    setPayForm({
      amount: Number(rec.balance).toFixed(2),
      payment_method_id: (paymentMethods as any[])[0]?.id ?? '',
      bank_reference: '',
      notes: '',
    })
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Cuentas por Cobrar y Abonos</h1>
          <p className="text-xs text-muted-foreground">
            Control de saldos pendientes en mensualidades, consumos en barra/POS y abonos integrados
            automáticamente a Caja.
          </p>
        </div>
        <Button size="sm" onClick={() => setNewModal(true)}>
          <Plus className="h-3.5 w-3.5" />
          Nueva Cuenta por Cobrar
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Total por Cobrar
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums">
            {formatCurrency(metrics.totalPending, currency)}
          </p>
          <p className="text-[11px] text-muted-foreground">Saldo activo pendiente</p>
        </div>
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Clientes con Saldo
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums">{metrics.uniqueClients}</p>
          <p className="text-[11px] text-muted-foreground">Con cuotas o consumos abiertos</p>
        </div>
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Cuentas Vencidas
          </p>
          <p
            className={`mt-1 text-xl font-bold tabular-nums ${
              metrics.overdueCount > 0 ? 'text-destructive' : ''
            }`}
          >
            {metrics.overdueCount}
          </p>
          <p className="text-[11px] text-muted-foreground">Superaron la fecha límite</p>
        </div>
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Cobrado Hoy (Abonos)
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums">
            {formatCurrency(metrics.collectedToday, currency)}
          </p>
          <p className="text-[11px] text-muted-foreground">Ingresado a caja hoy</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente, cédula o concepto..."
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              ['OPEN', 'Pendientes'],
              ['OVERDUE', 'Vencidas'],
              ['PAID', 'Pagadas'],
              ['ALL', 'Todas'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setStatusFilter(k)}
              className={`rounded border px-2.5 py-1.5 font-medium cursor-pointer ${
                statusFilter === k
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as any)}
            className="h-8 rounded border border-input bg-card px-2 text-xs"
          >
            <option value="ALL">Origen: Todos</option>
            <option value="MEMBRESIA">Membresías</option>
            <option value="POS">Barra / POS</option>
            <option value="OTRO">Otros</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-md border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5">Cliente</th>
                <th className="px-4 py-2.5">Concepto / Origen</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5 text-right">Abonado</th>
                <th className="px-4 py-2.5 text-right">Saldo</th>
                <th className="px-4 py-2.5">Vence</th>
                <th className="px-4 py-2.5">Estado</th>
                <th className="px-4 py-2.5 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    Cargando cuentas por cobrar...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    No hay cuentas por cobrar en esta vista.
                  </td>
                </tr>
              ) : (
                filtered.map((rec) => {
                  const isOpen = rec.status === 'PENDIENTE' || rec.status === 'PARCIAL'
                  const isOverdue = isOpen && Boolean(rec.due_date && rec.due_date < todayStr)
                  const pct =
                    rec.total_amount > 0
                      ? Math.min(100, Math.round((Number(rec.paid_amount) / Number(rec.total_amount)) * 100))
                      : 0

                  return (
                    <tr key={rec.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5">
                        <p className="font-medium">
                          {rec.clients?.first_name} {rec.clients?.last_name}
                        </p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {rec.clients?.document_id}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium">{rec.concept}</p>
                        <div className="mt-1 flex items-center gap-2">
                          <Badge variant="outline" className="text-[10px]">
                            {rec.source_type}
                          </Badge>
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-secondary">
                            <div
                              className="h-full bg-foreground transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-muted-foreground">{pct}%</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {formatCurrency(Number(rec.total_amount), currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                        {formatCurrency(Number(rec.paid_amount), currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                        {formatCurrency(Number(rec.balance), currency)}
                      </td>
                      <td className="px-4 py-2.5">
                        {rec.due_date ? (
                          <span className={isOverdue ? 'font-semibold text-destructive' : ''}>
                            {isOverdue && <AlertTriangle className="mr-1 inline h-3 w-3" />}
                            {formatShortDate(rec.due_date)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Sin fecha</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge
                          variant={
                            rec.status === 'PAGADO'
                              ? 'success'
                              : isOverdue
                                ? 'destructive'
                                : 'outline'
                          }
                        >
                          {isOverdue ? 'VENCIDA' : rec.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {isOpen && (
                            <Button
                              size="sm"
                              className="h-7 text-[11px]"
                              onClick={() => openPayModal(rec)}
                            >
                              <DollarSign className="h-3 w-3" />
                              Abonar
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Ver historial de abonos"
                            onClick={() => setHistoryTarget(rec)}
                          >
                            <History className="h-3.5 w-3.5" />
                          </Button>
                          {isOpen && Number(rec.paid_amount) === 0 && (
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Anular cuenta"
                              className="text-muted-foreground hover:text-destructive"
                              onClick={() => voidMutation.mutate(rec.id)}
                            >
                              <Ban className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Registrar Abono */}
      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title="Registrar Abono"
        description={
          payTarget
            ? `${payTarget.clients?.first_name} ${payTarget.clients?.last_name} — ${payTarget.concept}`
            : ''
        }
        maxWidth="sm"
      >
        {payTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              payMutation.mutate()
            }}
            className="space-y-3 text-xs"
          >
            <div className="flex items-center justify-between rounded border border-border bg-secondary/40 p-3">
              <span className="text-muted-foreground">Saldo pendiente actual:</span>
              <span className="text-base font-bold tabular-nums">
                {formatCurrency(Number(payTarget.balance), currency)}
              </span>
            </div>

            <div className="space-y-1">
              <label className="font-medium">Monto del abono ($) *</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                max={Number(payTarget.balance)}
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                required
              />
              <div className="flex gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setPayForm({ ...payForm, amount: (Number(payTarget.balance) / 2).toFixed(2) })
                  }
                  className="rounded border border-border bg-secondary/50 px-2 py-1 text-[10px] font-medium hover:border-foreground cursor-pointer"
                >
                  50% ({formatCurrency(Number(payTarget.balance) / 2, currency)})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPayForm({ ...payForm, amount: Number(payTarget.balance).toFixed(2) })
                  }
                  className="rounded border border-border bg-secondary/50 px-2 py-1 text-[10px] font-medium hover:border-foreground cursor-pointer"
                >
                  Saldo completo
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-medium">Método de pago *</label>
              <select
                value={payForm.payment_method_id}
                onChange={(e) => setPayForm({ ...payForm, payment_method_id: e.target.value })}
                className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
              >
                {(paymentMethods as any[]).map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-medium">Referencia bancaria (opcional)</label>
              <Input
                placeholder="# comprobante o transferencia"
                value={payForm.bank_reference}
                onChange={(e) => setPayForm({ ...payForm, bank_reference: e.target.value })}
              />
            </div>

            <div className="space-y-1">
              <label className="font-medium">Nota (opcional)</label>
              <Input
                placeholder="Ej. Segundo abono quincenal"
                value={payForm.notes}
                onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={payMutation.isPending}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {payMutation.isPending ? 'Registrando...' : 'Cobrar Abono'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal: Nueva Cuenta por Cobrar */}
      <Modal
        open={newModal}
        onClose={() => setNewModal(false)}
        title="Nueva Cuenta por Cobrar"
        description="Registra una deuda o saldo pendiente para un cliente."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createReceivableMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Cliente *</label>
            <select
              value={newForm.client_id}
              onChange={(e) => setNewForm({ ...newForm, client_id: e.target.value })}
              required
              className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
            >
              <option value="">Selecciona un cliente...</option>
              {(clients as any[]).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.first_name} {c.last_name} ({c.document_id})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1 sm:col-span-2">
              <label className="font-medium">Concepto *</label>
              <Input
                placeholder="Ej. Saldo mensualidad, Entrenamiento personal, Consumo barra..."
                value={newForm.concept}
                onChange={(e) => setNewForm({ ...newForm, concept: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Tipo</label>
              <select
                value={newForm.source_type}
                onChange={(e) => setNewForm({ ...newForm, source_type: e.target.value as any })}
                className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
              >
                <option value="MEMBRESIA">Membresía</option>
                <option value="POS">Barra / POS</option>
                <option value="OTRO">Otro</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium">Monto total ($) *</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={newForm.total_amount}
                onChange={(e) => setNewForm({ ...newForm, total_amount: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Abono inicial ($)</label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={newForm.initial_payment}
                onChange={(e) => setNewForm({ ...newForm, initial_payment: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Fecha límite</label>
              <Input
                type="date"
                value={newForm.due_date}
                onChange={(e) => setNewForm({ ...newForm, due_date: e.target.value })}
              />
            </div>
          </div>

          {Number(newForm.initial_payment || 0) > 0 && (
            <div className="space-y-1">
              <label className="font-medium">Método del abono inicial</label>
              <select
                value={newForm.payment_method_id}
                onChange={(e) => setNewForm({ ...newForm, payment_method_id: e.target.value })}
                className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
              >
                {(paymentMethods as any[]).map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label className="font-medium">Observaciones</label>
            <Input
              placeholder="Acuerdo de pago o detalle adicional..."
              value={newForm.notes}
              onChange={(e) => setNewForm({ ...newForm, notes: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setNewModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createReceivableMutation.isPending}>
              Guardar Cuenta
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Historial de Abonos */}
      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title="Historial de Abonos"
        description={
          historyTarget
            ? `${historyTarget.clients?.first_name} ${historyTarget.clients?.last_name} — ${historyTarget.concept}`
            : ''
        }
        maxWidth="md"
      >
        <div className="space-y-3 text-xs">
          {paymentHistory.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground">
              Aún no se han registrado abonos para esta cuenta.
            </p>
          ) : (
            <div className="divide-y divide-border rounded border border-border">
              {(paymentHistory as any[]).map((item) => (
                <div key={item.id} className="flex items-center justify-between p-3">
                  <div>
                    <p className="font-medium">
                      {item.payments?.receipt_number || 'Abono'}{' '}
                      <span className="text-muted-foreground">
                        · {item.payments?.payment_methods?.name || 'Pago'}
                      </span>
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatDateTime(item.paid_at)}
                      {item.notes ? ` — ${item.notes}` : ''}
                    </p>
                  </div>
                  <span className="font-bold tabular-nums">
                    {formatCurrency(Number(item.amount), currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={() => setHistoryTarget(null)}>
              Cerrar
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
