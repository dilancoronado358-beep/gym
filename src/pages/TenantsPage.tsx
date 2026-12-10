import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

export function TenantsPage() {
  const { refreshAuth } = useAuth()
  const queryClient = useQueryClient()

  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState({
    commercial_name: '',
    tax_id: '',
    phone: '',
    address: '',
    saas_plan: 'PROFESIONAL',
  })

  const { data: gyms = [] } = useQuery({
    queryKey: ['all-gyms'],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data } = await supabase!.from('gyms').select('*').order('created_at', { ascending: false })
      return data ?? []
    },
  })

  const createGymMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) return
      const { data: gym, error } = await supabase
        .from('gyms')
        .insert({
          commercial_name: form.commercial_name.trim(),
          tax_id: form.tax_id.trim() || null,
          phone: form.phone.trim() || null,
          address: form.address.trim() || null,
          saas_plan: form.saas_plan,
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)

      await supabase.from('payment_methods').insert([
        { gym_id: gym.id, code: 'EFECTIVO', name: 'Efectivo', is_cash: true, requires_reference: false },
        { gym_id: gym.id, code: 'TRANSFERENCIA', name: 'Transferencia bancaria', is_cash: false, requires_reference: true },
        { gym_id: gym.id, code: 'TARJETA_CREDITO', name: 'Tarjeta de crédito', is_cash: false, requires_reference: true },
        { gym_id: gym.id, code: 'TARJETA_DEBITO', name: 'Tarjeta de débito', is_cash: false, requires_reference: true },
      ])
    },
    onSuccess: async () => {
      toast.success('Gimnasio creado con aislamiento multi-tenant')
      queryClient.invalidateQueries({ queryKey: ['all-gyms'] })
      await refreshAuth()
      setModalOpen(false)
      setForm({ commercial_name: '', tax_id: '', phone: '', address: '', saas_plan: 'PROFESIONAL' })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Panel Multi-Gimnasio (SaaS)</h1>
          <p className="text-xs text-muted-foreground">
            Administración centralizada de cuentas independientes y planes de suscripción.
          </p>
        </div>
        <Button size="sm" onClick={() => setModalOpen(true)}>
          <Plus className="h-3.5 w-3.5" />
          Nuevo Gimnasio
        </Button>
      </div>

      <div className="overflow-hidden rounded-md border border-border bg-card">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-2.5">Gimnasio</th>
              <th className="px-4 py-2.5">RUC / ID</th>
              <th className="px-4 py-2.5">Plan SaaS</th>
              <th className="px-4 py-2.5">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {(gyms as any[]).map((g) => (
              <tr key={g.id}>
                <td className="px-4 py-3">
                  <p className="font-semibold">{g.commercial_name}</p>
                  <p className="text-[11px] text-muted-foreground">{g.address || '—'}</p>
                </td>
                <td className="px-4 py-3 font-mono">{g.tax_id || '—'}</td>
                <td className="px-4 py-3">
                  <Badge variant="outline">{g.saas_plan}</Badge>
                </td>
                <td className="px-4 py-3">
                  <Badge variant={g.active ? 'default' : 'secondary'}>
                    {g.active ? 'Activo' : 'Suspendido'}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Nuevo Gimnasio (Tenant)" maxWidth="md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createGymMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <Input
            placeholder="Nombre comercial *"
            value={form.commercial_name}
            onChange={(e) => setForm({ ...form, commercial_name: e.target.value })}
            required
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              placeholder="RUC / Identificación tributaria"
              value={form.tax_id}
              onChange={(e) => setForm({ ...form, tax_id: e.target.value })}
            />
            <select
              value={form.saas_plan}
              onChange={(e) => setForm({ ...form, saas_plan: e.target.value })}
              className="h-10 rounded border border-input bg-card px-3 text-xs"
            >
              <option value="BASICO">Plan Básico</option>
              <option value="PROFESIONAL">Plan Profesional</option>
              <option value="EMPRESARIAL">Plan Empresarial</option>
            </select>
          </div>
          <Input
            placeholder="Teléfono"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <Input
            placeholder="Dirección"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit">Crear Gimnasio</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
