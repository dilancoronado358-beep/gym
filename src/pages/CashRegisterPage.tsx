import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, Download, Lock, Plus, Printer, Upload } from 'lucide-react'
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

export function CashRegisterPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [tab, setTab] = useState<'active' | 'payments' | 'expenses' | 'history'>('active')

  // Modals
  const [openRegModal, setOpenRegModal] = useState(false)
  const [openingBalance, setOpeningBalance] = useState('0')
  const [openingNotes, setOpeningNotes] = useState('')

  const [closeRegModal, setCloseRegModal] = useState(false)
  const [countedCash, setCountedCash] = useState('0')
  const [closingNotes, setClosingNotes] = useState('')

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

  const { data: registers = [] } = useQuery({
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

  const { data: payments = [] } = useQuery({
    queryKey: ['payments-list', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('payments')
        .select('*, clients(first_name, last_name), payment_methods(name, code, is_cash)')
        .eq('gym_id', activeGym!.id)
        .order('paid_at', { ascending: false })
        .limit(100)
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
        .limit(100)
      if (error) throw new Error(error.message)
      return data ?? []
    },
  })

  // Cálculo exacto en tiempo real del turno abierto
  const activePayments = activeRegister
    ? (payments as any[]).filter(
        (p) => p.cash_register_id === activeRegister.id && p.status === 'COMPLETADO',
      )
    : []
  const activeExpenses = activeRegister
    ? (expenses as any[]).filter(
        (e) => e.cash_register_id === activeRegister.id && e.status === 'COMPLETADO',
      )
    : []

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

  // Fórmula estricta: Efectivo esperado = Saldo inicial + ingresos en efectivo - egresos pagados en efectivo
  const expectedCash = activeRegister
    ? Number(activeRegister.opening_balance) + cashIncome - cashExpenses
    : 0
  const liveDiff = Number(countedCash || 0) - expectedCash

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['cash-registers'] })
    queryClient.invalidateQueries({ queryKey: ['payments-list'] })
    queryClient.invalidateQueries({ queryKey: ['expenses-list'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
  }

  const openRegisterMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      if (activeRegister) throw new Error('Ya existe una caja abierta')
      const { error } = await supabase.from('cash_registers').insert({
        gym_id: activeGym.id,
        opened_by: user.id,
        opening_balance: Number(openingBalance || 0),
        opening_notes: openingNotes.trim() || null,
        status: 'ABIERTA',
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Caja aperturada correctamente')
      invalidateAll()
      setOpenRegModal(false)
      setOpeningBalance('0')
      setOpeningNotes('')
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const closeRegisterMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeRegister || !user?.id) throw new Error('No hay caja abierta')
      const counted = Number(countedCash || 0)
      const diff = counted - expectedCash
      const { error } = await supabase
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
          counted_cash: counted,
          difference: diff,
          closing_notes: closingNotes.trim() || null,
          status: 'CERRADA',
          locked: true,
        })
        .eq('id', activeRegister.id)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Cierre de caja finalizado y bloqueado con auditoría')
      invalidateAll()
      setCloseRegModal(false)
      setClosingNotes('')
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const createPaymentMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      if (!activeRegister) throw new Error('Debes abrir la caja antes de registrar pagos')
      const pmId = payForm.payment_method_id || (paymentMethods as any[])[0]?.id
      if (!pmId) throw new Error('Selecciona un método de pago')
      const amount = Number(payForm.amount)
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Monto inválido')

      const receiptNo = `REC-${Date.now().toString().slice(-6)}`
      const { data: pay, error } = await supabase
        .from('payments')
        .insert({
          gym_id: activeGym.id,
          cash_register_id: activeRegister.id,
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
      toast.success('Ingreso registrado en caja')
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
      if (!activeRegister) throw new Error('Debes abrir la caja antes de registrar egresos')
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
        cash_register_id: activeRegister.id,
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
      toast.success('Egreso registrado correctamente')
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
      <h2>Pagos Electrónicos y Otros (Separados de Caja Física)</h2>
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Caja y Cuadre Diario</h1>
          <p className="text-xs text-muted-foreground">
            Control financiero con separación estricta entre efectivo físico y pagos electrónicos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!activeRegister ? (
            <Button size="sm" onClick={() => setOpenRegModal(true)}>
              <Plus className="h-3.5 w-3.5" />
              Abrir Caja
            </Button>
          ) : (
            <>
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
                Registrar Ingreso
              </Button>
              <Button
                variant="outline"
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
                Registrar Egreso
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setCountedCash(expectedCash.toFixed(2))
                  setCloseRegModal(true)
                }}
              >
                <Lock className="h-3.5 w-3.5" />
                Cerrar Caja
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar gap-1 border-b border-border text-xs">
        {(
          [
            ['active', 'Turno Actual y Arqueo'],
            ['payments', `Ingresos (${payments.length})`],
            ['expenses', `Egresos (${expenses.length})`],
            ['history', `Historial de Cierres (${registers.length})`],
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
          {!activeRegister ? (
            <div className="rounded-md border border-border bg-card p-10 text-center">
              <p className="text-sm font-semibold">No existe un turno de caja abierto</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Abre una caja con su saldo inicial para registrar pagos, egresos y generar el arqueo
                diario.
              </p>
              <Button size="sm" className="mt-4" onClick={() => setOpenRegModal(true)}>
                Aperturar Caja Ahora
              </Button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-md border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                <div className="p-5">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Saldo Inicial
                  </p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums">
                    {formatCurrency(Number(activeRegister.opening_balance), currency)}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Ingresos Efectivo
                  </p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums">
                    {formatCurrency(cashIncome, currency)}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Egresos Efectivo
                  </p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums text-destructive">
                    -{formatCurrency(cashExpenses, currency)}
                  </p>
                </div>
                <div className="bg-muted/40 p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-foreground">
                    Efectivo Esperado
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums">
                    {formatCurrency(expectedCash, currency)}
                  </p>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Inicial + Efectivo − Egresos efectivo
                  </p>
                </div>
              </div>

              <div className="rounded-md border border-border bg-card p-5">
                <h2 className="text-sm font-semibold">
                  Movimientos Electrónicos (Contabilizados por separado)
                </h2>
                <div className="mt-4 grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
                  <div className="border-l-2 border-border pl-3">
                    <p className="text-muted-foreground">Transferencias</p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {formatCurrency(transferIncome, currency)}
                    </p>
                  </div>
                  <div className="border-l-2 border-border pl-3">
                    <p className="text-muted-foreground">Tarjetas</p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {formatCurrency(cardIncome, currency)}
                    </p>
                  </div>
                  <div className="border-l-2 border-border pl-3">
                    <p className="text-muted-foreground">Otros métodos</p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {formatCurrency(otherIncome, currency)}
                    </p>
                  </div>
                  <div className="border-l-2 border-border pl-3">
                    <p className="text-muted-foreground">Egresos no en efectivo</p>
                    <p className="mt-1 text-base font-semibold tabular-nums">
                      {formatCurrency(nonCashExpenses, currency)}
                    </p>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'payments' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="text-xs font-medium">Historial de Ingresos</span>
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

      {/* Open Register Modal */}
      <Modal
        open={openRegModal}
        onClose={() => setOpenRegModal(false)}
        title="Apertura de Caja Diaria"
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            openRegisterMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Saldo inicial en efectivo ({currency}) *</label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Observaciones de apertura</label>
            <Input
              value={openingNotes}
              onChange={(e) => setOpeningNotes(e.target.value)}
              placeholder="Ej. Fondo de cambio en billetes pequeños"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpenRegModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={openRegisterMutation.isPending}>
              Confirmar Apertura
            </Button>
          </div>
        </form>
      </Modal>

      {/* Close Register Modal */}
      <Modal
        open={closeRegModal}
        onClose={() => setCloseRegModal(false)}
        title="Cierre y Arqueo de Caja"
        description="El cierre quedará bloqueado con registro de auditoría inmutable."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            closeRegisterMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="space-y-2 rounded border border-border bg-muted/40 p-3.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Efectivo esperado en caja</span>
              <span className="font-semibold tabular-nums">
                {formatCurrency(expectedCash, currency)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total electrónico (transferencias + tarjetas)</span>
              <span className="font-semibold tabular-nums">
                {formatCurrency(transferIncome + cardIncome + otherIncome, currency)}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Efectivo físico contado ({currency}) *</label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              required
            />
          </div>

          <div className="flex items-center justify-between rounded border border-border p-3">
            <span className="font-medium">
              {liveDiff === 0 ? 'Cuadre exacto' : liveDiff > 0 ? 'Sobrante en caja' : 'Faltante en caja'}
            </span>
            <span
              className={`text-sm font-bold tabular-nums ${
                liveDiff < 0 ? 'text-destructive' : ''
              }`}
            >
              {formatCurrency(liveDiff, currency)}
            </span>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Observaciones de cierre</label>
            <Input value={closingNotes} onChange={(e) => setClosingNotes(e.target.value)} />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCloseRegModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={closeRegisterMutation.isPending}>
              Finalizar y Bloquear Cierre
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
              className="h-9 w-full rounded border border-input bg-card px-3 text-xs"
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
