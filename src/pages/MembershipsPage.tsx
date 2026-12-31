import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Edit3, PauseCircle, PlayCircle, Plus, RefreshCw, Search, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatCurrency } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

const PLAN_CATEGORIES = [
  'DIARIO',
  'SEMANAL',
  'QUINCENAL',
  'MENSUAL',
  'TRIMESTRAL',
  'SEMESTRAL',
  'ANUAL',
  'PERSONALIZADO',
  'ESTUDIANTE',
  'VIP',
] as const

interface PlanRow {
  id: string
  name: string
  category: string
  price: number
  duration_days: number
  allowed_start_time: string
  allowed_end_time: string
  allowed_areas: string[]
  max_entries: number | null
  benefits: string[]
  discount_percent: number
  active: boolean
}

interface MembershipRow {
  id: string
  client_id: string
  plan_id: string
  start_date: string
  end_date: string
  status: string
  price_charged: number
  frozen_at: string | null
  notes: string | null
  clients?: { first_name: string; last_name: string; document_id: string } | null
  membership_plans?: { name: string; duration_days: number; price: number } | null
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

function calcDaysRemaining(endDateStr: string): number {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const end = new Date(`${endDateStr}T00:00:00`)
  return Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
}

function computeEffectiveStatus(m: MembershipRow): string {
  if (['CONGELADA', 'SUSPENDIDA', 'CANCELADA'].includes(m.status)) return m.status
  const days = calcDaysRemaining(m.end_date)
  if (days < 0) return 'VENCIDA'
  if (days <= 7) return 'PROXIMA_A_VENCER'
  return 'ACTIVA'
}

export function MembershipsPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [tab, setTab] = useState<'memberships' | 'plans'>('memberships')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')

  // Assign / Renew Modal
  const [assignOpen, setAssignOpen] = useState(false)
  const [assignForm, setAssignForm] = useState({
    client_id: '',
    plan_id: '',
    start_date: new Date().toISOString().slice(0, 10),
    custom_price: '',
    discount: '0',
    paid_now: '',
    due_date: '',
    register_payment: true,
    payment_method_id: '',
    bank_reference: '',
    notes: '',
  })

  // Edit existing membership Modal
  const [editMemModal, setEditMemModal] = useState(false)
  const [editingMembership, setEditingMembership] = useState<MembershipRow | null>(null)
  const [editMemForm, setEditMemForm] = useState({
    start_date: '',
    end_date: '',
    price_charged: '',
    status: 'ACTIVA',
    notes: '',
  })

  // Plan CRUD Modal
  const [planOpen, setPlanOpen] = useState(false)
  const [editingPlan, setEditingPlan] = useState<PlanRow | null>(null)
  const [planForm, setPlanForm] = useState({
    name: '',
    category: 'MENSUAL',
    price: '40',
    duration_days: '30',
    allowed_start_time: '05:00',
    allowed_end_time: '23:00',
    allowed_areas: 'Musculación, Cardio',
    max_entries: '',
    benefits: 'Acceso ilimitado',
    discount_percent: '0',
    active: true,
  })

  const { data: plans = [] } = useQuery<PlanRow[]>({
    queryKey: ['membership-plans', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('membership_plans')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('price', { ascending: true })
      if (error) throw new Error(error.message)
      return (data ?? []) as PlanRow[]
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
        .eq('status', 'ACTIVO')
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
        .select('id, code, name, is_cash, requires_reference')
        .eq('gym_id', activeGym!.id)
        .eq('active', true)
      return data ?? []
    },
  })

  const { data: memberships = [], isLoading } = useQuery<MembershipRow[]>({
    queryKey: ['memberships', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('memberships')
        .select('*, clients(first_name, last_name, document_id), membership_plans(name, duration_days, price)')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      return (data ?? []) as MembershipRow[]
    },
  })

  const selectedPlan = plans.find((p) => p.id === assignForm.plan_id)
  const computedEndDate = selectedPlan
    ? addDays(assignForm.start_date, selectedPlan.duration_days)
    : assignForm.start_date
  const basePrice =
    assignForm.custom_price !== '' ? Number(assignForm.custom_price) : (selectedPlan?.price ?? 0)
  const computedTotal = Math.max(0, basePrice - Number(assignForm.discount || 0))

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      if (!assignForm.client_id || !selectedPlan) {
        throw new Error('Selecciona un cliente y un plan')
      }

      const { data: created, error: mErr } = await supabase
        .from('memberships')
        .insert({
          gym_id: activeGym.id,
          client_id: assignForm.client_id,
          plan_id: selectedPlan.id,
          start_date: assignForm.start_date,
          end_date: computedEndDate,
          status: 'ACTIVA',
          price_charged: computedTotal,
          discount_applied: Number(assignForm.discount || 0),
          notes: assignForm.notes.trim() || null,
          created_by: user.id,
        })
        .select('id')
        .single()
      if (mErr) throw new Error(mErr.message)

      await supabase.from('membership_history').insert({
        gym_id: activeGym.id,
        membership_id: created.id,
        client_id: assignForm.client_id,
        action: 'CREADA',
        new_status: 'ACTIVA',
        details: { plan: selectedPlan.name, start_date: assignForm.start_date, end_date: computedEndDate },
        performed_by: user.id,
      })

      const amountPaidToday = !assignForm.register_payment
        ? 0
        : assignForm.paid_now !== ''
          ? Math.max(0, Math.min(computedTotal, Number(assignForm.paid_now)))
          : computedTotal
      const remainingBalance = Math.max(0, Number((computedTotal - amountPaidToday).toFixed(2)))

      let createdPaymentId: string | null = null

      if (assignForm.register_payment && amountPaidToday > 0) {
        const pmId = assignForm.payment_method_id || paymentMethods[0]?.id
        if (!pmId) throw new Error('Configura al menos un método de pago')

        let registerId: string | null = null
        try {
          const { data: ensuredId } = await supabase.rpc('ensure_open_cash_register', {
            p_gym_id: activeGym.id,
            p_opening_balance: 0,
          })
          if (ensuredId) registerId = String(ensuredId)
        } catch {
          const { data: openRegister } = await supabase
            .from('cash_registers')
            .select('id')
            .eq('gym_id', activeGym.id)
            .eq('status', 'ABIERTA')
            .order('opened_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          registerId = openRegister?.id ?? null
        }

        const receiptNo = `MEM-${Date.now().toString().slice(-6)}`
        const { data: payData, error: pErr } = await supabase
          .from('payments')
          .insert({
            gym_id: activeGym.id,
            cash_register_id: registerId,
            receipt_number: receiptNo,
            client_id: assignForm.client_id,
            membership_id: created.id,
            concept:
              remainingBalance > 0
                ? `Abono inicial membresía: ${selectedPlan.name}`
                : `Membresía: ${selectedPlan.name}`,
            amount: amountPaidToday,
            payment_method_id: pmId,
            bank_reference: assignForm.bank_reference.trim() || null,
            status: 'COMPLETADO',
            created_by: user.id,
          })
          .select('id')
          .single()
        if (pErr) throw new Error(pErr.message)
        createdPaymentId = payData.id

        await supabase.from('invoices').insert({
          gym_id: activeGym.id,
          payment_id: payData.id,
          client_id: assignForm.client_id,
          document_type: 'COMPROBANTE_MENSUALIDAD',
          sequential_number: receiptNo,
          subtotal: amountPaidToday,
          tax_rate: 0,
          tax_amount: 0,
          total: amountPaidToday,
          status: 'COMPLETADO',
          created_by: user.id,
        })
      }

      // Si pagó parcialmente (o no pagó aún), registrar saldo en Cuentas por Cobrar
      if (remainingBalance > 0.009) {
        const { data: recRow, error: recErr } = await supabase
          .from('client_receivables')
          .insert({
            gym_id: activeGym.id,
            client_id: assignForm.client_id,
            source_type: 'MEMBRESIA',
            membership_id: created.id,
            concept: `Saldo membresía: ${selectedPlan.name}`,
            total_amount: computedTotal,
            paid_amount: amountPaidToday,
            due_date: assignForm.due_date || null,
            status: amountPaidToday > 0 ? 'PARCIAL' : 'PENDIENTE',
            notes: assignForm.notes.trim() || null,
            created_by: user.id,
          })
          .select('id')
          .single()
        if (recErr) throw new Error(recErr.message)

        if (createdPaymentId && amountPaidToday > 0 && recRow?.id) {
          await supabase.from('receivable_payments').insert({
            gym_id: activeGym.id,
            receivable_id: recRow.id,
            payment_id: createdPaymentId,
            amount: amountPaidToday,
            notes: 'Abono inicial al asignar membresía',
            created_by: user.id,
          })
        }
      }
    },
    onSuccess: () => {
      toast.success('Membresía registrada correctamente')
      queryClient.invalidateQueries({ queryKey: ['memberships'] })
      queryClient.invalidateQueries({ queryKey: ['client-receivables'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      queryClient.invalidateQueries({ queryKey: ['cash-register-active'] })
      setAssignOpen(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateMembershipStatus = useMutation({
    mutationFn: async ({
      m,
      action,
      newStatus,
    }: {
      m: MembershipRow
      action: string
      newStatus: string
    }) => {
      if (!supabase || !activeGym?.id || !user?.id) return
      const updates: Record<string, unknown> = { status: newStatus }

      if (action === 'CONGELADA') {
        updates.frozen_at = new Date().toISOString().slice(0, 10)
      } else if (action === 'REANUDADA' && m.frozen_at) {
        const frozenDays = Math.max(
          0,
          Math.ceil(
            (Date.now() - new Date(`${m.frozen_at}T00:00:00`).getTime()) / (1000 * 60 * 60 * 24),
          ),
        )
        updates.end_date = addDays(m.end_date, frozenDays)
        updates.frozen_at = null
      }

      const { error } = await supabase.from('memberships').update(updates).eq('id', m.id)
      if (error) throw new Error(error.message)

      await supabase.from('membership_history').insert({
        gym_id: activeGym.id,
        membership_id: m.id,
        client_id: m.client_id,
        action,
        previous_status: m.status,
        new_status: newStatus,
        performed_by: user.id,
      })
    },
    onSuccess: () => {
      toast.success('Estado de membresía actualizado')
      queryClient.invalidateQueries({ queryKey: ['memberships'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const saveEditedMembershipMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !editingMembership || !activeGym?.id || !user?.id) return
      const { error } = await supabase
        .from('memberships')
        .update({
          start_date: editMemForm.start_date,
          end_date: editMemForm.end_date,
          price_charged: Number(editMemForm.price_charged || 0),
          status: editMemForm.status,
          notes: editMemForm.notes.trim() || null,
        })
        .eq('id', editingMembership.id)
      if (error) throw new Error(error.message)

      await supabase.from('membership_history').insert({
        gym_id: activeGym.id,
        membership_id: editingMembership.id,
        client_id: editingMembership.client_id,
        action: 'EDITADA',
        previous_status: editingMembership.status,
        new_status: editMemForm.status,
        details: {
          price_charged: Number(editMemForm.price_charged || 0),
          end_date: editMemForm.end_date,
        },
        performed_by: user.id,
      })
    },
    onSuccess: () => {
      toast.success('Membresía actualizada')
      queryClient.invalidateQueries({ queryKey: ['memberships'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      setEditMemModal(false)
      setEditingMembership(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const savePlanMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const payload = {
        gym_id: activeGym.id,
        name: planForm.name.trim(),
        category: planForm.category,
        price: Number(planForm.price),
        duration_days: Number(planForm.duration_days),
        allowed_start_time: planForm.allowed_start_time,
        allowed_end_time: planForm.allowed_end_time,
        allowed_areas: planForm.allowed_areas
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        max_entries: planForm.max_entries ? Number(planForm.max_entries) : null,
        benefits: planForm.benefits
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        discount_percent: Number(planForm.discount_percent || 0),
        active: planForm.active,
      }

      if (editingPlan) {
        const { error } = await supabase
          .from('membership_plans')
          .update(payload)
          .eq('id', editingPlan.id)
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase.from('membership_plans').insert(payload)
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success(editingPlan ? 'Plan actualizado' : 'Plan creado')
      queryClient.invalidateQueries({ queryKey: ['membership-plans'] })
      setPlanOpen(false)
      setEditingPlan(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const filteredMemberships = memberships.filter((m) => {
    const eff = computeEffectiveStatus(m)
    if (statusFilter !== 'ALL' && eff !== statusFilter) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    const fullName = `${m.clients?.first_name ?? ''} ${m.clients?.last_name ?? ''}`.toLowerCase()
    return fullName.includes(q) || (m.clients?.document_id ?? '').toLowerCase().includes(q)
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Membresías y Mensualidades</h1>
          <p className="text-xs text-muted-foreground">
            Control de planes, vigencias automáticas, renovaciones y congelamientos.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'plans' ? (
            <Button
              size="sm"
              onClick={() => {
                setEditingPlan(null)
                setPlanForm({
                  name: '',
                  category: 'MENSUAL',
                  price: '40',
                  duration_days: '30',
                  allowed_start_time: '05:00',
                  allowed_end_time: '23:00',
                  allowed_areas: 'Musculación, Cardio',
                  max_entries: '',
                  benefits: 'Acceso ilimitado',
                  discount_percent: '0',
                  active: true,
                })
                setPlanOpen(true)
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Nuevo Plan
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => {
                const defaultPlan = plans.find((p) => p.active)
                setAssignForm({
                  client_id: clients[0]?.id ?? '',
                  plan_id: defaultPlan?.id ?? '',
                  start_date: new Date().toISOString().slice(0, 10),
                  custom_price: defaultPlan ? String(defaultPlan.price) : '',
                  discount: '0',
                  paid_now: '',
                  due_date: '',
                  register_payment: true,
                  payment_method_id: paymentMethods[0]?.id ?? '',
                  bank_reference: '',
                  notes: '',
                })
                setAssignOpen(true)
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Asignar Membresía
            </Button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar gap-1 border-b border-border text-xs">
        <button
          type="button"
          onClick={() => setTab('memberships')}
          className={`border-b-2 px-4 py-2 font-medium cursor-pointer ${
            tab === 'memberships'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Membresías ({memberships.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('plans')}
          className={`border-b-2 px-4 py-2 font-medium cursor-pointer ${
            tab === 'plans'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Planes y Tarifas ({plans.length})
        </button>
      </div>

      {tab === 'memberships' ? (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative max-w-sm flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar por cliente o identificación..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </div>
            <div className="flex overflow-x-auto no-scrollbar gap-1 rounded border border-border bg-card p-0.5 text-xs">
              {['ALL', 'ACTIVA', 'PROXIMA_A_VENCER', 'VENCIDA', 'CONGELADA', 'SUSPENDIDA'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`shrink-0 rounded-sm px-2.5 py-1 font-medium cursor-pointer ${
                    statusFilter === st
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {st === 'ALL' ? 'Todas' : st.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          {/* Mobile Cards View */}
          <div className="space-y-3 md:hidden">
            {isLoading ? (
              <div className="rounded-md border border-border bg-card p-8 text-center text-xs text-muted-foreground">
                Cargando membresías...
              </div>
            ) : filteredMemberships.length === 0 ? (
              <div className="rounded-md border border-border bg-card p-8 text-center text-xs text-muted-foreground">
                No hay membresías registradas.
              </div>
            ) : (
              filteredMemberships.map((m) => {
                const effStatus = computeEffectiveStatus(m)
                const daysLeft = calcDaysRemaining(m.end_date)
                return (
                  <div key={m.id} className="rounded-md border border-border bg-card p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">
                          {m.clients?.first_name} {m.clients?.last_name}
                        </p>
                        <p className="text-muted-foreground">{m.membership_plans?.name}</p>
                      </div>
                      <Badge
                        variant={
                          effStatus === 'ACTIVA'
                            ? 'default'
                            : effStatus === 'PROXIMA_A_VENCER'
                              ? 'warning'
                              : effStatus === 'VENCIDA' || effStatus === 'CANCELADA'
                                ? 'destructive'
                                : 'secondary'
                        }
                      >
                        {effStatus.replace(/_/g, ' ')}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                      <span>
                        {m.start_date} → {m.end_date}
                      </span>
                      <span className="font-semibold text-foreground">
                        {daysLeft >= 0 ? `${daysLeft} d rest.` : `Vencida (${Math.abs(daysLeft)}d)`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-border pt-2.5">
                      <span className="text-sm font-bold tabular-nums">
                        {formatCurrency(Number(m.price_charged), currency)}
                      </span>
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingMembership(m)
                            setEditMemForm({
                              start_date: m.start_date,
                              end_date: m.end_date,
                              price_charged: String(m.price_charged),
                              status: m.status,
                              notes: m.notes ?? '',
                            })
                            setEditMemModal(true)
                          }}
                        >
                          <Edit3 className="h-3 w-3" />
                          Editar
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const matchedPlan = plans.find((p) => p.id === m.plan_id)
                            setAssignForm({
                              client_id: m.client_id,
                              plan_id: m.plan_id,
                              start_date:
                                daysLeft > 0 ? m.end_date : new Date().toISOString().slice(0, 10),
                              custom_price: matchedPlan
                                ? String(matchedPlan.price)
                                : String(m.price_charged),
                              discount: '0',
                              paid_now: '',
                              due_date: '',
                              register_payment: true,
                              payment_method_id: paymentMethods[0]?.id ?? '',
                              bank_reference: '',
                              notes: 'Renovación de membresía',
                            })
                            setAssignOpen(true)
                          }}
                        >
                          <RefreshCw className="h-3 w-3" />
                          Renovar
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          <div className="hidden overflow-hidden rounded-md border border-border bg-card md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Cliente</th>
                    <th className="px-4 py-3 font-medium">Plan</th>
                    <th className="px-4 py-3 font-medium">Vigencia</th>
                    <th className="px-4 py-3 font-medium">Días Rest.</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 font-medium">Valor</th>
                    <th className="px-4 py-3 text-right font-medium">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                        Cargando membresías...
                      </td>
                    </tr>
                  ) : filteredMemberships.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                        No hay membresías registradas.
                      </td>
                    </tr>
                  ) : (
                    filteredMemberships.map((m) => {
                      const effStatus = computeEffectiveStatus(m)
                      const daysLeft = calcDaysRemaining(m.end_date)
                      return (
                        <tr key={m.id} className="hover:bg-muted/30">
                          <td className="px-4 py-3">
                            <p className="font-medium">
                              {m.clients?.first_name} {m.clients?.last_name}
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {m.clients?.document_id}
                            </p>
                          </td>
                          <td className="px-4 py-3 font-medium">{m.membership_plans?.name}</td>
                          <td className="px-4 py-3 text-muted-foreground tabular-nums">
                            {m.start_date} → {m.end_date}
                          </td>
                          <td className="px-4 py-3 font-semibold tabular-nums">
                            {daysLeft >= 0 ? `${daysLeft} d` : `Vencida (${Math.abs(daysLeft)} d)`}
                          </td>
                          <td className="px-4 py-3">
                            <Badge
                              variant={
                                effStatus === 'ACTIVA'
                                  ? 'default'
                                  : effStatus === 'PROXIMA_A_VENCER'
                                    ? 'warning'
                                    : effStatus === 'VENCIDA' || effStatus === 'CANCELADA'
                                      ? 'destructive'
                                      : 'secondary'
                              }
                            >
                              {effStatus.replace(/_/g, ' ')}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 font-semibold tabular-nums">
                            {formatCurrency(Number(m.price_charged), currency)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Editar valor o fechas"
                                onClick={() => {
                                  setEditingMembership(m)
                                  setEditMemForm({
                                    start_date: m.start_date,
                                    end_date: m.end_date,
                                    price_charged: String(m.price_charged),
                                    status: m.status,
                                    notes: m.notes ?? '',
                                  })
                                  setEditMemModal(true)
                                }}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Renovar"
                                onClick={() => {
                                  const matchedPlan = plans.find((p) => p.id === m.plan_id)
                                  setAssignForm({
                                    client_id: m.client_id,
                                    plan_id: m.plan_id,
                                    start_date:
                                      daysLeft > 0
                                        ? m.end_date
                                        : new Date().toISOString().slice(0, 10),
                                    custom_price: matchedPlan ? String(matchedPlan.price) : String(m.price_charged),
                                    discount: '0',
                                    paid_now: '',
                                    due_date: '',
                                    register_payment: true,
                                    payment_method_id: paymentMethods[0]?.id ?? '',
                                    bank_reference: '',
                                    notes: 'Renovación de membresía',
                                  })
                                  setAssignOpen(true)
                                }}
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </Button>
                              {m.status === 'CONGELADA' ? (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Reanudar"
                                  onClick={() =>
                                    updateMembershipStatus.mutate({
                                      m,
                                      action: 'REANUDADA',
                                      newStatus: 'ACTIVA',
                                    })
                                  }
                                >
                                  <PlayCircle className="h-3.5 w-3.5" />
                                </Button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Congelar"
                                  onClick={() =>
                                    updateMembershipStatus.mutate({
                                      m,
                                      action: 'CONGELADA',
                                      newStatus: 'CONGELADA',
                                    })
                                  }
                                >
                                  <PauseCircle className="h-3.5 w-3.5" />
                                </Button>
                              )}
                              {m.status !== 'CANCELADA' && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Cancelar membresía"
                                  onClick={() =>
                                    updateMembershipStatus.mutate({
                                      m,
                                      action: 'CANCELADA',
                                      newStatus: 'CANCELADA',
                                    })
                                  }
                                >
                                  <XCircle className="h-3.5 w-3.5" />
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
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className="flex flex-col justify-between rounded-md border border-border bg-card p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Badge variant="outline">{plan.category}</Badge>
                    <h3 className="mt-2 text-base font-semibold">{plan.name}</h3>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setEditingPlan(plan)
                      setPlanForm({
                        name: plan.name,
                        category: plan.category,
                        price: String(plan.price),
                        duration_days: String(plan.duration_days),
                        allowed_start_time: plan.allowed_start_time.slice(0, 5),
                        allowed_end_time: plan.allowed_end_time.slice(0, 5),
                        allowed_areas: (plan.allowed_areas ?? []).join(', '),
                        max_entries: plan.max_entries ? String(plan.max_entries) : '',
                        benefits: (plan.benefits ?? []).join(', '),
                        discount_percent: String(plan.discount_percent ?? 0),
                        active: plan.active,
                      })
                      setPlanOpen(true)
                    }}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </Button>
                </div>

                <p className="mt-3 text-2xl font-semibold tabular-nums">
                  {formatCurrency(Number(plan.price), currency)}
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    / {plan.duration_days} días
                  </span>
                </p>

                <div className="mt-3 space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
                  <p>
                    Horario: {plan.allowed_start_time.slice(0, 5)} – {plan.allowed_end_time.slice(0, 5)}
                  </p>
                  <p>Áreas: {(plan.allowed_areas ?? []).join(', ') || 'General'}</p>
                  <p>Ingresos: {plan.max_entries ? `${plan.max_entries} máx.` : 'Ilimitados'}</p>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs">
                <Badge variant={plan.active ? 'default' : 'secondary'}>
                  {plan.active ? 'Activo' : 'Inactivo'}
                </Badge>
                {plan.discount_percent > 0 && (
                  <span className="text-muted-foreground">{plan.discount_percent}% desc.</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Assign / Renew Modal */}
      <Modal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Asignar / Renovar Membresía"
        description="Calcula automáticamente la fecha de vencimiento y registra el pago en caja."
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            assignMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Cliente *</label>
            <select
              value={assignForm.client_id}
              onChange={(e) => setAssignForm({ ...assignForm, client_id: e.target.value })}
              required
              className="h-10 w-full rounded border border-input bg-card px-3 text-sm"
            >
              <option value="">Seleccionar cliente...</option>
              {(clients as any[]).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.first_name} {c.last_name} ({c.document_id})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Plan *</label>
              <select
                value={assignForm.plan_id}
                onChange={(e) => {
                  const p = plans.find((pl) => pl.id === e.target.value)
                  setAssignForm({
                    ...assignForm,
                    plan_id: e.target.value,
                    custom_price: p ? String(p.price) : '',
                  })
                }}
                required
                className="h-10 w-full rounded border border-input bg-card px-3 text-sm"
              >
                <option value="">Seleccionar plan...</option>
                {plans
                  .filter((p) => p.active)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatCurrency(Number(p.price), currency)} ({p.duration_days}d)
                    </option>
                  ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Fecha de inicio *</label>
              <Input
                type="date"
                value={assignForm.start_date}
                onChange={(e) => setAssignForm({ ...assignForm, start_date: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid gap-3 rounded border border-border bg-muted/40 p-3 sm:grid-cols-4">
            <div>
              <span className="text-muted-foreground">Vencimiento</span>
              <p className="mt-1 font-semibold tabular-nums">{computedEndDate}</p>
            </div>
            <div>
              <span className="text-muted-foreground">Valor ({currency})</span>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={assignForm.custom_price}
                onChange={(e) => setAssignForm({ ...assignForm, custom_price: e.target.value })}
                className="mt-0.5 h-8 text-xs"
              />
            </div>
            <div>
              <span className="text-muted-foreground">Descuento ({currency})</span>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={assignForm.discount}
                onChange={(e) => setAssignForm({ ...assignForm, discount: e.target.value })}
                className="mt-0.5 h-8 text-xs"
              />
            </div>
            <div>
              <span className="text-muted-foreground">Total a cobrar</span>
              <p className="mt-1 text-base font-semibold tabular-nums">
                {formatCurrency(computedTotal, currency)}
              </p>
            </div>
          </div>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={assignForm.register_payment}
              onChange={(e) =>
                setAssignForm({ ...assignForm, register_payment: e.target.checked })
              }
            />
            <span>Registrar pago y comprobante automáticamente en caja</span>
          </label>

          {assignForm.register_payment && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium">Abono pagado hoy ({currency})</label>
                  <Input
                    type="number"
                    min="0"
                    max={computedTotal}
                    step="0.01"
                    placeholder={`${computedTotal.toFixed(2)} (pago completo)`}
                    value={assignForm.paid_now}
                    onChange={(e) => setAssignForm({ ...assignForm, paid_now: e.target.value })}
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Déjalo vacío para pago completo, o escribe un abono parcial (el resto irá a
                    Cuentas por Cobrar).
                  </p>
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Fecha límite del saldo (si es parcial)</label>
                  <Input
                    type="date"
                    value={assignForm.due_date}
                    onChange={(e) => setAssignForm({ ...assignForm, due_date: e.target.value })}
                  />
                </div>
              </div>

              {assignForm.paid_now !== '' &&
                Number(assignForm.paid_now) < computedTotal && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-medium">
                    Saldo pendiente que se registrará en Cuentas por Cobrar:{' '}
                    <strong>
                      {formatCurrency(
                        Math.max(0, computedTotal - Number(assignForm.paid_now || 0)),
                        currency,
                      )}
                    </strong>
                  </div>
                )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium">Método de pago</label>
                  <select
                    value={assignForm.payment_method_id}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, payment_method_id: e.target.value })
                    }
                    className="h-10 w-full rounded border border-input bg-card px-3 text-sm"
                  >
                    {(paymentMethods as any[]).map((pm) => (
                      <option key={pm.id} value={pm.id}>
                        {pm.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Referencia bancaria (si aplica)</label>
                  <Input
                    value={assignForm.bank_reference}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, bank_reference: e.target.value })
                    }
                    placeholder="Nro. transferencia / voucher"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setAssignOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={assignMutation.isPending}>
              {assignMutation.isPending ? 'Procesando...' : 'Confirmar Membresía'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Plan CRUD Modal */}
      <Modal
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        title={editingPlan ? 'Editar Plan' : 'Nuevo Plan de Membresía'}
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            savePlanMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Nombre del plan *</label>
              <Input
                value={planForm.name}
                onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Tipo de plan</label>
              <select
                value={planForm.category}
                onChange={(e) => setPlanForm({ ...planForm, category: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-sm"
              >
                {PLAN_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium">Precio *</label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={planForm.price}
                onChange={(e) => setPlanForm({ ...planForm, price: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Duración (días) *</label>
              <Input
                type="number"
                min="1"
                value={planForm.duration_days}
                onChange={(e) => setPlanForm({ ...planForm, duration_days: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Máx. ingresos (vacío = ilimitado)</label>
              <Input
                type="number"
                min="1"
                value={planForm.max_entries}
                onChange={(e) => setPlanForm({ ...planForm, max_entries: e.target.value })}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Horario inicio</label>
              <Input
                type="time"
                value={planForm.allowed_start_time}
                onChange={(e) => setPlanForm({ ...planForm, allowed_start_time: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Horario fin</label>
              <Input
                type="time"
                value={planForm.allowed_end_time}
                onChange={(e) => setPlanForm({ ...planForm, allowed_end_time: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Áreas disponibles (separadas por coma)</label>
            <Input
              value={planForm.allowed_areas}
              onChange={(e) => setPlanForm({ ...planForm, allowed_areas: e.target.value })}
            />
          </div>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={planForm.active}
              onChange={(e) => setPlanForm({ ...planForm, active: e.target.checked })}
            />
            <span>Plan activo disponible para venta</span>
          </label>

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setPlanOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savePlanMutation.isPending}>
              Guardar Plan
            </Button>
          </div>
        </form>
      </Modal>
      {/* Edit Existing Membership Modal */}
      <Modal
        open={editMemModal}
        onClose={() => setEditMemModal(false)}
        title="Modificar Membresía y Valor"
        description="Ajusta el valor cobrado, fechas de vigencia o estado."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            saveEditedMembershipMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Fecha inicio</label>
              <Input
                type="date"
                value={editMemForm.start_date}
                onChange={(e) => setEditMemForm({ ...editMemForm, start_date: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Fecha vencimiento</label>
              <Input
                type="date"
                value={editMemForm.end_date}
                onChange={(e) => setEditMemForm({ ...editMemForm, end_date: e.target.value })}
                required
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Valor ({currency}) *</label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={editMemForm.price_charged}
                onChange={(e) => setEditMemForm({ ...editMemForm, price_charged: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Estado</label>
              <select
                value={editMemForm.status}
                onChange={(e) => setEditMemForm({ ...editMemForm, status: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="ACTIVA">ACTIVA</option>
                <option value="PROXIMA_A_VENCER">PROXIMA_A_VENCER</option>
                <option value="VENCIDA">VENCIDA</option>
                <option value="CONGELADA">CONGELADA</option>
                <option value="SUSPENDIDA">SUSPENDIDA</option>
                <option value="CANCELADA">CANCELADA</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Observaciones</label>
            <Input
              value={editMemForm.notes}
              onChange={(e) => setEditMemForm({ ...editMemForm, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setEditMemModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saveEditedMembershipMutation.isPending}>
              Guardar Cambios
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
