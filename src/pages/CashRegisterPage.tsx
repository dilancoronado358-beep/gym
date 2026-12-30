import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Download,
  Edit3,
  Lock,
  Printer,
  RefreshCw,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { exportToExcelCSV, printDocumentHTML } from '@/lib/export'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

const EXPENSE_CATEGORIES = [
  { value: 'SERVICIOS_BASICOS', label: 'Servicios básicos' },
  { value: 'ARRIENDO', label: 'Arriendo' },
  { value: 'SUELDOS', label: 'Sueldos' },
  { value: 'COMPRA_PRODUCTOS', label: 'Compra de productos' },
  { value: 'MANTENIMIENTO', label: 'Mantenimiento' },
  { value: 'PUBLICIDAD', label: 'Publicidad' },
  { value: 'GASTOS_ADMINISTRATIVOS', label: 'Gastos administrativos' },
  { value: 'OTROS', label: 'Otros gastos' },
] as const

const BILL_DENOMS = [100, 50, 20, 10, 5, 1] as const

export function CashRegisterPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [tab, setTab] = useState<'active' | 'payments' | 'expenses' | 'history'>('active')

  // Live denomination & manual arqueo calculator
  const [useBillCounter, setUseBillCounter] = useState(false)
  const [bills, setBills] = useState<Record<number, string>>({
    100: '',
    50: '',
    20: '',
    10: '',
    5: '',
    1: '',
  })
  const [coinsTotal, setCoinsTotal] = useState('')
  const [manualCountedCash, setManualCountedCash] = useState('')
  const [closingNotes, setClosingNotes] = useState('')

  // Modals
  const [editOpeningModal, setEditOpeningModal] = useState(false)
  const [openingBalanceEdit, setOpeningBalanceEdit] = useState('0')

  const [payModal, setPayModal] = useState(false)
  const [payForm, setPayForm] = useState({
    client_id: '',
    concept: '',
    amount: '',
    payment_method_id: '',
    bank_reference: '',
    status: 'COMPLETADO' as 'COMPLETADO' | 'PENDIENTE',
  })

  const [expModal, setExpModal] = useState(false)
  const [expForm, setExpForm] = useState({
    category: 'OTROS',
    description: '',
    amount: '',
    payment_method_id: '',
  })
  const [expFile, setExpFile] = useState<File | null>(null)

  const { data: paymentMethods = [] } = useQuery({
    queryKey: ['payment-methods', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('payment_methods')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .eq('active', true)
      return data ?? []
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

  const {
    data: registers = [],
    isLoading: loadingRegisters,
    refetch: refetchRegisters,
  } = useQuery({
    queryKey: ['cash-registers', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('cash_registers')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('opened_at', { ascending: false })
        .limit(40)
      if (error) throw new Error(error.message)
      return data ?? []
    },
  })

  const activeRegister = (registers as any[]).find((r) => r.status === 'ABIERTA') ?? null

  // Apertura automática si no existe un turno abierto
  const ensureRegisterMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const { error } = await supabase.rpc('ensure_open_cash_register', {
        p_gym_id: activeGym.id,
        p_opening_balance: null,
      })
      if (error) {
        // Fallback si no se ejecutó migración 0011 todavía
        if (!user?.id) throw new Error(error.message)
        const { error: insErr } = await supabase.from('cash_registers').insert({
          gym_id: activeGym.id,
          opened_by: user.id,
          opening_balance: 0,
          opening_notes: 'Apertura automática del turno diario',
          status: 'ABIERTA',
        })
        if (insErr) throw new Error(insErr.message)
      }
    },
    onSuccess: () => {
      invalidateAll()
    },
  })

  useEffect(() => {
    if (!loadingRegisters && activeGym?.id && !activeRegister && !ensureRegisterMutation.isPending) {
      ensureRegisterMutation.mutate()
    }
  }, [loadingRegisters, activeGym?.id, activeRegister?.id])

  const { data: payments = [] } = useQuery({
    queryKey: ['payments-list', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('payments')
        .select('*, clients(first_name, last_name), payment_methods(name, code, is_cash)')
        .eq('gym_id', activeGym!.id)
        .order('paid_at', { ascending: false })
        .limit(150)
      if (error) throw new Error(error.message)
      return data ?? []
    },
  })

  const { data: expenses = [] } = useQuery({
    queryKey: ['expenses-list', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('expenses')
        .select('*, payment_methods(name, is_cash)')
        .eq('gym_id', activeGym!.id)
        .order('expense_at', { ascending: false })
        .limit(150)
      if (error) throw new Error(error.message)
      return data ?? []
    },
  })

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['cash-registers'] })
    queryClient.invalidateQueries({ queryKey: ['payments-list'] })
    queryClient.invalidateQueries({ queryKey: ['expenses-list'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
  }

  // Suscripción en tiempo real a pagos y egresos del gimnasio
  useEffect(() => {
    if (!supabase || !activeGym?.id) return
    const channel = supabase
      .channel(`cash-live-${activeGym.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'payments', filter: `gym_id=eq.${activeGym.id}` },
        invalidateAll,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'expenses', filter: `gym_id=eq.${activeGym.id}` },
        invalidateAll,
      )
      .subscribe()

    return () => {
      supabase?.removeChannel(channel)
    }
  }, [activeGym?.id])

  // Movimientos del turno abierto actual (incluye membresías, ventas POS, ingresos y egresos)
  const activePayments = useMemo(() => {
    if (!activeRegister) return []
    return (payments as any[]).filter(
      (p) =>
        p.status === 'COMPLETADO' &&
        (p.cash_register_id === activeRegister.id ||
          (!p.cash_register_id && new Date(p.paid_at) >= new Date(activeRegister.opened_at))),
    )
  }, [payments, activeRegister])

  const activeExpenses = useMemo(() => {
    if (!activeRegister) return []
    return (expenses as any[]).filter(
      (e) =>
        e.status === 'COMPLETADO' &&
        (e.cash_register_id === activeRegister.id ||
          (!e.cash_register_id && new Date(e.expense_at) >= new Date(activeRegister.opened_at))),
    )
  }, [expenses, activeRegister])

  const cashIncome = activePayments
    .filter((p) => p.payment_methods?.is_cash)
    .reduce((acc, p) => acc + Number(p.amount), 0)
  const transferIncome = activePayments
    .filter((p) => p.payment_methods?.code === 'TRANSFERENCIA')
    .reduce((acc, p) => acc + Number(p.amount), 0)
  const cardIncome = activePayments
    .filter((p) => ['TARJETA_CREDITO', 'TARJETA_DEBITO'].includes(p.payment_methods?.code))
    .reduce((acc, p) => acc + Number(p.amount), 0)
  const otherIncome = activePayments
    .filter(
      (p) =>
        !p.payment_methods?.is_cash &&
        !['TRANSFERENCIA', 'TARJETA_CREDITO', 'TARJETA_DEBITO'].includes(p.payment_methods?.code),
    )
    .reduce((acc, p) => acc + Number(p.amount), 0)

  const cashExpenses = activeExpenses
    .filter((e) => e.paid_in_cash)
    .reduce((acc, e) => acc + Number(e.amount), 0)
  const nonCashExpenses = activeExpenses
    .filter((e) => !e.paid_in_cash)
    .reduce((acc, e) => acc + Number(e.amount), 0)

  const openingBalance = activeRegister ? Number(activeRegister.opening_balance) : 0
  // Fórmula estricta: Efectivo esperado = Saldo inicial + ingresos efectivo - egresos efectivo
  const expectedCash = openingBalance + cashIncome - cashExpenses
  const totalElectronicIncome = transferIncome + cardIncome + otherIncome
  const totalShiftRevenue = cashIncome + totalElectronicIncome

  // Cálculo automático de billetes y monedas o monto manual
  const billsSum =
    BILL_DENOMS.reduce((acc, d) => acc + d * Number(bills[d] || 0), 0) + Number(coinsTotal || 0)
  const effectiveCountedCash = useBillCounter
    ? billsSum
    : manualCountedCash !== ''
      ? Number(manualCountedCash)
      : expectedCash
  const liveDiff = effectiveCountedCash - expectedCash

  // Cronología unificada del turno actual
  const shiftTimeline = useMemo(() => {
    const items = [
      ...activePayments.map((p) => ({
        id: `pay-${p.id}`,
        type: 'INGRESO' as const,
        title: p.concept,
        subtitle: `${p.receipt_number} · ${p.clients ? `${p.clients.first_name} ${p.clients.last_name}` : 'General'} · ${p.payment_methods?.name || ''}`,
        amount: Number(p.amount),
        isCash: Boolean(p.payment_methods?.is_cash),
        timestamp: p.paid_at,
      })),
      ...activeExpenses.map((e) => ({
        id: `exp-${e.id}`,
        type: 'EGRESO' as const,
        title: e.description,
        subtitle: `${e.category.replace(/_/g, ' ')} · ${e.paid_in_cash ? 'Efectivo caja' : e.payment_methods?.name || 'Electrónico'}`,
        amount: Number(e.amount),
        isCash: Boolean(e.paid_in_cash),
        timestamp: e.expense_at,
      })),
    ]
    return items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  }, [activePayments, activeExpenses])

  // Desglose por método de pago
  const methodBreakdown = [
    {
      label: 'Efectivo físico',
      amount: cashIncome,
      count: activePayments.filter((p) => p.payment_methods?.is_cash).length,
      tag: 'Caja física',
    },
    {
      label: 'Transferencias bancarias',
      amount: transferIncome,
      count: activePayments.filter((p) => p.payment_methods?.code === 'TRANSFERENCIA').length,
      tag: 'Banco',
    },
    {
      label: 'Tarjetas crédito / débito',
      amount: cardIncome,
      count: activePayments.filter((p) =>
        ['TARJETA_CREDITO', 'TARJETA_DEBITO'].includes(p.payment_methods?.code),
      ).length,
      tag: 'POS / Banco',
    },
    {
      label: 'Otros métodos',
      amount: otherIncome,
      count: activePayments.filter(
        (p) =>
          !p.payment_methods?.is_cash &&
          !['TRANSFERENCIA', 'TARJETA_CREDITO', 'TARJETA_DEBITO'].includes(p.payment_methods?.code),
      ).length,
      tag: 'Otro',
    },
  ]

  const updateOpeningBalanceMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeRegister) return
      const { error } = await supabase
        .from('cash_registers')
        .update({ opening_balance: Math.max(0, Number(openingBalanceEdit || 0)) })
        .eq('id', activeRegister.id)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Saldo inicial actualizado')
      invalidateAll()
      setEditOpeningModal(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const closeRegisterMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeRegister || !user?.id) throw new Error('No hay turno activo')
      const { data: closedReg, error } = await supabase
        .from('cash_registers')
        .update({
          closed_by: user.id,
          closed_at: new Date().toISOString(),
          total_cash_income: cashIncome,
          total_transfer_income: transferIncome,
          total_card_income: cardIncome,
          total_other_income: otherIncome,
          total_cash_expenses: cashExpenses,
          total_non_cash_expenses: nonCashExpenses,
          expected_cash: expectedCash,
          counted_cash: effectiveCountedCash,
          difference: liveDiff,
          closing_notes: closingNotes.trim() || null,
          status: 'CERRADA',
          locked: true,
        })
        .eq('id', activeRegister.id)
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return closedReg
    },
    onSuccess: (closedReg) => {
      toast.success('Cierre de caja guardado y bloqueado con auditoría')
      setManualCountedCash('')
      setCoinsTotal('')
      setBills({ 100: '', 50: '', 20: '', 10: '', 5: '', 1: '' })
      setClosingNotes('')
      invalidateAll()
      if (closedReg) printClosing(closedReg)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const createPaymentMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      const pmId = payForm.payment_method_id || (paymentMethods as any[])[0]?.id
      if (!pmId) throw new Error('Selecciona un método de pago')
      const amount = Number(payForm.amount)
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Monto inválido')

      const receiptNo = `REC-${Date.now().toString().slice(-6)}`
      const { data: pay, error } = await supabase
        .from('payments')
        .insert({
          gym_id: activeGym.id,
          cash_register_id: activeRegister?.id ?? null,
          receipt_number: receiptNo,
          client_id: payForm.client_id || null,
          concept: payForm.concept.trim(),
          amount,
          payment_method_id: pmId,
          bank_reference: payForm.bank_reference.trim() || null,
          status: payForm.status,
          created_by: user.id,
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)

      await supabase.from('invoices').insert({
        gym_id: activeGym.id,
        payment_id: pay.id,
        client_id: payForm.client_id || null,
        document_type: 'RECIBO_PAGO',
        sequential_number: receiptNo,
        subtotal: amount,
        tax_rate: 0,
        tax_amount: 0,
        total: amount,
        status: payForm.status,
        created_by: user.id,
      })
    },
    onSuccess: () => {
      toast.success('Ingreso registrado y sumado a caja automáticamente')
      invalidateAll()
      setPayModal(false)
      setPayForm({
        client_id: '',
        concept: '',
        amount: '',
        payment_method_id: '',
        bank_reference: '',
        status: 'COMPLETADO',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const createExpenseMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      const pm =
        (paymentMethods as any[]).find((m) => m.id === expForm.payment_method_id) ??
        (paymentMethods as any[])[0]
      if (!pm) throw new Error('Selecciona un método de pago')
      const amount = Number(expForm.amount)
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Monto inválido')

      let receiptPath: string | null = null
      if (expFile) {
        const path = `${activeGym.id}/${Date.now()}-${expFile.name}`
        const { error: upErr } = await supabase.storage
          .from('expense-receipts')
          .upload(path, expFile)
        if (upErr) throw new Error(`Error al subir comprobante: ${upErr.message}`)
        receiptPath = path
      }

      const { error } = await supabase.from('expenses').insert({
        gym_id: activeGym.id,
        cash_register_id: activeRegister?.id ?? null,
        category: expForm.category,
        description: expForm.description.trim(),
        amount,
        payment_method_id: pm.id,
        paid_in_cash: Boolean(pm.is_cash),
        responsible_user_id: user.id,
        receipt_url: receiptPath,
        status: 'COMPLETADO',
        created_by: user.id,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Egreso registrado y descontado automáticamente')
      invalidateAll()
      setExpModal(false)
      setExpForm({ category: 'OTROS', description: '', amount: '', payment_method_id: '' })
      setExpFile(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const printClosing = (reg: any) => {
    const html = `
      <h1>${activeGym?.commercial_name} — Cierre de Caja</h1>
      <div class="meta">Apertura: ${formatDateTime(reg.opened_at)} · Cierre: ${formatDateTime(reg.closed_at)}</div>
      <table>
        <tr><th>Concepto</th><th class="right">Valor (${currency})</th></tr>
        <tr><td>Saldo Inicial</td><td class="right">${formatCurrency(Number(reg.opening_balance), currency)}</td></tr>
        <tr><td>Ingresos en Efectivo</td><td class="right">${formatCurrency(Number(reg.total_cash_income), currency)}</td></tr>
        <tr><td>Egresos en Efectivo</td><td class="right">-${formatCurrency(Number(reg.total_cash_expenses), currency)}</td></tr>
        <tr class="total-row"><td>Efectivo Esperado en Caja</td><td class="right">${formatCurrency(Number(reg.expected_cash), currency)}</td></tr>
        <tr><td>Efectivo Contado</td><td class="right">${formatCurrency(Number(reg.counted_cash ?? 0), currency)}</td></tr>
        <tr class="total-row"><td>Diferencia (Sobrante / Faltante)</td><td class="right">${formatCurrency(Number(reg.difference ?? 0), currency)}</td></tr>
      </table>
      <h2>Pagos Electrónicos (Separados de Caja Física)</h2>
      <table>
        <tr><td>Transferencias bancarias</td><td class="right">${formatCurrency(Number(reg.total_transfer_income), currency)}</td></tr>
        <tr><td>Tarjetas crédito / débito</td><td class="right">${formatCurrency(Number(reg.total_card_income), currency)}</td></tr>
        <tr><td>Otros ingresos</td><td class="right">${formatCurrency(Number(reg.total_other_income), currency)}</td></tr>
        <tr><td>Egresos no en efectivo</td><td class="right">${formatCurrency(Number(reg.total_non_cash_expenses), currency)}</td></tr>
      </table>
    `
    printDocumentHTML(`Cierre de Caja - ${activeGym?.commercial_name}`, html)
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">Caja y Cuadre Automático</h1>
            {activeRegister && (
              <Badge variant="default" className="gap-1">
                <CheckCircle2 className="h-3 w-3" />
                Turno Automático Activo
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Todos los cobros de membresías, ventas POS y egresos se suman y cuadran en tiempo real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              refetchRegisters()
              invalidateAll()
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sincronizar
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setPayForm((f) => ({
                ...f,
                payment_method_id: (paymentMethods as any[])[0]?.id ?? '',
              }))
              setPayModal(true)
            }}
          >
            <ArrowDownLeft className="h-3.5 w-3.5" />
            Nuevo Ingreso
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setExpForm((f) => ({
                ...f,
                payment_method_id: (paymentMethods as any[])[0]?.id ?? '',
              }))
              setExpModal(true)
            }}
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            Nuevo Egreso
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar gap-1 border-b border-border text-xs">
        {(
          [
            ['active', 'Cuadre en Vivo y Arqueo'],
            ['payments', `Ingresos (${payments.length})`],
            ['expenses', `Egresos (${expenses.length})`],
            ['history', `Cierres Diarios (${registers.filter((r: any) => r.status === 'CERRADA').length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`shrink-0 whitespace-nowrap border-b-2 px-4 py-2 font-medium cursor-pointer ${
              tab === key
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'active' && (
        <div className="space-y-5">
          {/* 5-Column Executive Financial Matrix */}
          <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-md border border-border bg-card lg:grid-cols-5 lg:divide-x lg:divide-y-0">
            <div className="p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Saldo Inicial
                </span>
                {activeRegister && (
                  <button
                    type="button"
                    title="Editar saldo inicial"
                    onClick={() => {
                      setOpeningBalanceEdit(String(openingBalance))
                      setEditOpeningModal(true)
                    }}
                    className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
                  >
                    <Edit3 className="h-3 w-3" />
                  </button>
                )}
              </div>
              <p className="mt-2 text-xl font-bold tabular-nums sm:text-2xl">
                {formatCurrency(openingBalance, currency)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">Fondo en caja</p>
            </div>

            <div className="p-4 sm:p-5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Ingresos Efectivo
              </span>
              <p className="mt-2 text-xl font-bold tabular-nums sm:text-2xl">
                {formatCurrency(cashIncome, currency)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {activePayments.filter((p) => p.payment_methods?.is_cash).length} cobro(s)
              </p>
            </div>

            <div className="p-4 sm:p-5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Egresos Efectivo
              </span>
              <p className="mt-2 text-xl font-bold tabular-nums text-destructive sm:text-2xl">
                -{formatCurrency(cashExpenses, currency)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {activeExpenses.filter((e) => e.paid_in_cash).length} salida(s)
              </p>
            </div>

            <div className="bg-foreground p-4 text-background sm:p-5">
              <span className="text-[10px] font-semibold uppercase tracking-wider opacity-75">
                Efectivo Esperado
              </span>
              <p className="mt-2 text-xl font-bold tabular-nums sm:text-2xl">
                {formatCurrency(expectedCash, currency)}
              </p>
              <p className="mt-1 text-[10px] opacity-70">Inicial + Efectivo − Egresos</p>
            </div>

            <div className="col-span-2 p-4 sm:p-5 lg:col-span-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Total Recaudado
              </span>
              <p className="mt-2 text-xl font-bold tabular-nums sm:text-2xl">
                {formatCurrency(totalShiftRevenue, currency)}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Electrónico: {formatCurrency(totalElectronicIncome, currency)}
              </p>
            </div>
          </div>

          {/* 2-Column Live Workspace: Breakdown + Automatic Arqueo | Live Shift Feed */}
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Column: Method Breakdown & Live Arqueo/Closing */}
            <div className="space-y-5 lg:col-span-5">
              {/* Breakdown by payment channel */}
              <div className="rounded-md border border-border bg-card">
                <div className="border-b border-border px-5 py-3.5">
                  <h2 className="text-sm font-semibold">Desglose Automático por Canal</h2>
                </div>
                <div className="divide-y divide-border px-5 text-xs">
                  {methodBreakdown.map((item) => {
                    const pct =
                      totalShiftRevenue > 0 ? Math.round((item.amount / totalShiftRevenue) * 100) : 0
                    return (
                      <div key={item.label} className="py-3 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-foreground">{item.label}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {item.count}
                            </Badge>
                          </div>
                          <span className="font-semibold tabular-nums">
                            {formatCurrency(item.amount, currency)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full bg-foreground transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                  {nonCashExpenses > 0 && (
                    <div className="flex items-center justify-between py-3 text-destructive">
                      <span>Egresos electrónicos (banco/tarjeta)</span>
                      <span className="font-semibold tabular-nums">
                        -{formatCurrency(nonCashExpenses, currency)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Automatic Live Arqueo & Closing Panel */}
              <div className="rounded-md border border-border bg-card">
                <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
                  <div className="flex items-center gap-2">
                    <Calculator className="h-4 w-4" />
                    <h2 className="text-sm font-semibold">Arqueo y Cierre de Caja</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUseBillCounter((v) => !v)}
                    className="text-[11px] font-medium underline cursor-pointer"
                  >
                    {useBillCounter ? 'Ingreso directo' : 'Contar billetes'}
                  </button>
                </div>

                <div className="space-y-4 p-5 text-xs">
                  {useBillCounter ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      {BILL_DENOMS.map((denom) => (
                        <div
                          key={denom}
                          className="flex items-center justify-between gap-2 rounded border border-border bg-muted/30 px-2.5 py-1.5"
                        >
                          <span className="font-mono font-semibold">${denom}</span>
                          <Input
                            type="number"
                            min="0"
                            placeholder="0"
                            value={bills[denom]}
                            onChange={(e) => setBills({ ...bills, [denom]: e.target.value })}
                            className="h-7 w-20 text-right text-xs"
                          />
                        </div>
                      ))}
                      <div className="col-span-2 flex items-center justify-between gap-2 rounded border border-border bg-muted/30 px-2.5 py-1.5">
                        <span className="font-medium">Monedas (total $)</span>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0.00"
                          value={coinsTotal}
                          onChange={(e) => setCoinsTotal(e.target.value)}
                          className="h-7 w-28 text-right text-xs"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <label className="font-medium">
                        Efectivo físico contado en caja ({currency})
                      </label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder={expectedCash.toFixed(2)}
                        value={manualCountedCash}
                        onChange={(e) => setManualCountedCash(e.target.value)}
                        className="font-mono text-base font-semibold"
                      />
                    </div>
                  )}

                  {/* Live Diff Indicator */}
                  <div className="space-y-1.5 rounded border border-border bg-muted/40 p-3.5">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Efectivo esperado</span>
                      <span className="font-semibold tabular-nums">
                        {formatCurrency(expectedCash, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Efectivo contado</span>
                      <span className="font-semibold tabular-nums">
                        {formatCurrency(effectiveCountedCash, currency)}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-2 text-sm font-bold">
                      <span>
                        {Math.abs(liveDiff) < 0.005
                          ? 'Cuadre Exacto'
                          : liveDiff > 0
                            ? 'Sobrante en Caja'
                            : 'Faltante en Caja'}
                      </span>
                      <span
                        className={`tabular-nums ${
                          liveDiff < -0.005 ? 'text-destructive' : 'text-foreground'
                        }`}
                      >
                        {formatCurrency(liveDiff, currency)}
                      </span>
                    </div>
                  </div>

                  <Input
                    placeholder="Observaciones del cierre (opcional)..."
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    className="h-9 text-xs"
                  />

                  <Button
                    className="h-10 w-full"
                    disabled={!activeRegister || closeRegisterMutation.isPending}
                    onClick={() => closeRegisterMutation.mutate()}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {closeRegisterMutation.isPending
                      ? 'Cerrando turno...'
                      : 'Cerrar Caja e Imprimir Cuadre'}
                  </Button>
                </div>
              </div>
            </div>

            {/* Right Column: Live Shift Movements Timeline */}
            <div className="rounded-md border border-border bg-card lg:col-span-7">
              <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
                <div>
                  <h2 className="text-sm font-semibold">
                    Movimientos del Turno Actual ({shiftTimeline.length})
                  </h2>
                  <p className="text-[11px] text-muted-foreground">
                    {activeRegister
                      ? `Turno iniciado: ${formatDateTime(activeRegister.opened_at)}`
                      : 'Iniciando turno automático...'}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    exportToExcelCSV(
                      `turno-caja-${new Date().toISOString().slice(0, 10)}.csv`,
                      ['Tipo', 'Concepto', 'Detalle', 'Efectivo', 'Monto', 'Fecha'],
                      shiftTimeline.map((t) => [
                        t.type,
                        t.title,
                        t.subtitle,
                        t.isCash ? 'Sí' : 'No',
                        t.type === 'INGRESO' ? t.amount : -t.amount,
                        formatDateTime(t.timestamp),
                      ]),
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  Excel
                </Button>
              </div>

              <div className="max-h-[560px] divide-y divide-border overflow-y-auto px-5 text-xs">
                {shiftTimeline.length === 0 ? (
                  <p className="py-16 text-center text-muted-foreground">
                    Sin movimientos registrados en este turno todavía. Al cobrar una membresía,
                    venta o registrar un ingreso/egreso aparecerá aquí automáticamente.
                  </p>
                ) : (
                  shiftTimeline.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge variant={item.type === 'INGRESO' ? 'default' : 'destructive'}>
                            {item.type}
                          </Badge>
                          <p className="truncate font-semibold text-foreground">{item.title}</p>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {item.subtitle}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p
                          className={`text-sm font-bold tabular-nums ${
                            item.type === 'EGRESO' ? 'text-destructive' : 'text-foreground'
                          }`}
                        >
                          {item.type === 'EGRESO' ? '-' : '+'}
                          {formatCurrency(item.amount, currency)}
                        </p>
                        <p className="text-[10px] text-muted-foreground tabular-nums">
                          {formatDateTime(item.timestamp)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'payments' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="text-xs font-medium">Historial Completo de Ingresos</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                exportToExcelCSV(
                  'ingresos.csv',
                  ['Comprobante', 'Cliente', 'Concepto', 'Método', 'Referencia', 'Monto', 'Fecha'],
                  (payments as any[]).map((p) => [
                    p.receipt_number,
                    p.clients ? `${p.clients.first_name} ${p.clients.last_name}` : 'General',
                    p.concept,
                    p.payment_methods?.name,
                    p.bank_reference,
                    p.amount,
                    formatDateTime(p.paid_at),
                  ]),
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              Excel
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Comprobante</th>
                  <th className="px-4 py-2.5">Concepto / Cliente</th>
                  <th className="px-4 py-2.5">Método</th>
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-4 py-2.5 text-right">Valor</th>
                  <th className="px-4 py-2.5">Fecha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(payments as any[]).map((p) => (
                  <tr key={p.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-mono">{p.receipt_number}</td>
                    <td className="px-4 py-2.5">
                      <p className="font-medium">{p.concept}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {p.clients ? `${p.clients.first_name} ${p.clients.last_name}` : 'General'}
                        {p.bank_reference ? ` · Ref: ${p.bank_reference}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-2.5">{p.payment_methods?.name}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant={p.status === 'COMPLETADO' ? 'default' : 'warning'}>
                        {p.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {formatCurrency(Number(p.amount), currency)}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                      {formatDateTime(p.paid_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'expenses' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Categoría</th>
                  <th className="px-4 py-2.5">Descripción</th>
                  <th className="px-4 py-2.5">Pago</th>
                  <th className="px-4 py-2.5 text-right">Valor</th>
                  <th className="px-4 py-2.5">Fecha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(expenses as any[]).map((e) => (
                  <tr key={e.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-medium">{e.category.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-2.5">{e.description}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant="outline">
                        {e.paid_in_cash ? 'Efectivo caja' : e.payment_methods?.name || 'Electrónico'}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-destructive">
                      -{formatCurrency(Number(e.amount), currency)}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                      {formatDateTime(e.expense_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Apertura / Cierre</th>
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-4 py-2.5 text-right">Inicial</th>
                  <th className="px-4 py-2.5 text-right">Esperado</th>
                  <th className="px-4 py-2.5 text-right">Contado</th>
                  <th className="px-4 py-2.5 text-right">Diferencia</th>
                  <th className="px-4 py-2.5 text-right">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(registers as any[]).map((r) => (
                  <tr key={r.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 tabular-nums">
                      <p>{formatDateTime(r.opened_at)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {r.closed_at ? formatDateTime(r.closed_at) : 'En curso'}
                      </p>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={r.status === 'ABIERTA' ? 'default' : 'secondary'}>
                        {r.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatCurrency(Number(r.opening_balance), currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatCurrency(Number(r.expected_cash), currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {r.counted_cash !== null
                        ? formatCurrency(Number(r.counted_cash), currency)
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {r.difference !== null ? formatCurrency(Number(r.difference), currency) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {r.status === 'CERRADA' && (
                        <Button variant="ghost" size="icon" onClick={() => printClosing(r)}>
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Opening Balance Modal */}
      <Modal
        open={editOpeningModal}
        onClose={() => setEditOpeningModal(false)}
        title="Ajustar Saldo Inicial de Caja"
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            updateOpeningBalanceMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Saldo inicial en efectivo ({currency}) *</label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={openingBalanceEdit}
              onChange={(e) => setOpeningBalanceEdit(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditOpeningModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={updateOpeningBalanceMutation.isPending}>
              Guardar Saldo
            </Button>
          </div>
        </form>
      </Modal>

      {/* Register Payment Modal */}
      <Modal
        open={payModal}
        onClose={() => setPayModal(false)}
        title="Registrar Ingreso"
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createPaymentMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Cliente (opcional)</label>
            <select
              value={payForm.client_id}
              onChange={(e) => setPayForm({ ...payForm, client_id: e.target.value })}
              className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
            >
              <option value="">Público general</option>
              {(clients as any[]).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.first_name} {c.last_name} ({c.document_id})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Concepto *</label>
            <Input
              value={payForm.concept}
              onChange={(e) => setPayForm({ ...payForm, concept: e.target.value })}
              placeholder="Ej. Inscripción / Mensualidad / Evaluación"
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Valor ({currency}) *</label>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Método de pago</label>
              <select
                value={payForm.payment_method_id}
                onChange={(e) => setPayForm({ ...payForm, payment_method_id: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                {(paymentMethods as any[]).map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Referencia bancaria</label>
              <Input
                value={payForm.bank_reference}
                onChange={(e) => setPayForm({ ...payForm, bank_reference: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Estado</label>
              <select
                value={payForm.status}
                onChange={(e) =>
                  setPayForm({ ...payForm, status: e.target.value as 'COMPLETADO' | 'PENDIENTE' })
                }
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="COMPLETADO">COMPLETADO</option>
                <option value="PENDIENTE">PENDIENTE</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setPayModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createPaymentMutation.isPending}>
              Guardar Ingreso
            </Button>
          </div>
        </form>
      </Modal>

      {/* Register Expense Modal */}
      <Modal
        open={expModal}
        onClose={() => setExpModal(false)}
        title="Registrar Egreso"
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createExpenseMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Categoría</label>
              <select
                value={expForm.category}
                onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Valor ({currency}) *</label>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={expForm.amount}
                onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                required
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Descripción *</label>
            <Input
              value={expForm.description}
              onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Pagado con</label>
              <select
                value={expForm.payment_method_id}
                onChange={(e) => setExpForm({ ...expForm, payment_method_id: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                {(paymentMethods as any[]).map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.name} {pm.is_cash ? '(Descuenta de caja física)' : '(Electrónico)'}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Comprobante adjunto</label>
              <label className="flex h-10 cursor-pointer items-center gap-2 rounded border border-dashed border-input px-3 text-muted-foreground hover:bg-secondary">
                <Upload className="h-3.5 w-3.5" />
                <span className="truncate">{expFile ? expFile.name : 'Subir archivo'}</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => setExpFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setExpModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createExpenseMutation.isPending}>
              Guardar Egreso
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
