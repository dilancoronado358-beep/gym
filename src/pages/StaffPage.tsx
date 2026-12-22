import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, Edit3, Plus, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

export function StaffPage() {
  const { activeGym } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [tab, setTab] = useState<'staff' | 'assignments' | 'attendance'>('staff')
  const [staffModal, setStaffModal] = useState(false)
  const [editingStaff, setEditingStaff] = useState<any | null>(null)
  const [assignModal, setAssignModal] = useState(false)

  const [staffForm, setStaffForm] = useState({
    document_id: '',
    first_name: '',
    last_name: '',
    job_title: 'Entrenador',
    phone: '',
    email: '',
    base_salary: '0',
    commission_rate: '0',
    schedule_text: 'Lun-Sab 07:00 - 16:00',
  })

  const [assignForm, setAssignForm] = useState({
    trainer_id: '',
    client_id: '',
    schedule_notes: '',
  })

  const { data: staff = [] } = useQuery({
    queryKey: ['staff', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('staff')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('first_name')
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
        .eq('status', 'ACTIVO')
        .order('first_name')
      return data ?? []
    },
  })

  const { data: assignments = [] } = useQuery({
    queryKey: ['trainer-assignments', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('trainer_assignments')
        .select('*, staff(first_name, last_name), clients(first_name, last_name, document_id)')
        .eq('gym_id', activeGym!.id)
        .eq('active', true)
        .order('assigned_at', { ascending: false })
      return data ?? []
    },
  })

  const { data: attendance = [] } = useQuery({
    queryKey: ['staff-attendance', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('staff_attendance')
        .select('*, staff(first_name, last_name, job_title)')
        .eq('gym_id', activeGym!.id)
        .order('check_in', { ascending: false })
        .limit(50)
      return data ?? []
    },
  })

  const createStaffMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const payload = {
        gym_id: activeGym.id,
        document_id: staffForm.document_id.trim(),
        first_name: staffForm.first_name.trim(),
        last_name: staffForm.last_name.trim(),
        job_title: staffForm.job_title,
        phone: staffForm.phone.trim() || null,
        email: staffForm.email.trim() || null,
        base_salary: Number(staffForm.base_salary || 0),
        commission_rate: Number(staffForm.commission_rate || 0),
        work_schedule: { summary: staffForm.schedule_text },
      }
      if (editingStaff) {
        const { error } = await supabase.from('staff').update(payload).eq('id', editingStaff.id)
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase.from('staff').insert(payload)
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success(editingStaff ? 'Empleado actualizado' : 'Empleado registrado')
      queryClient.invalidateQueries({ queryKey: ['staff'] })
      setStaffModal(false)
      setEditingStaff(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const checkInMutation = useMutation({
    mutationFn: async (staffId: string) => {
      if (!supabase || !activeGym?.id) return
      const { error } = await supabase.from('staff_attendance').insert({
        gym_id: activeGym.id,
        staff_id: staffId,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Asistencia registrada')
      queryClient.invalidateQueries({ queryKey: ['staff-attendance'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const assignTrainerMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const { error } = await supabase.from('trainer_assignments').upsert(
        {
          gym_id: activeGym.id,
          trainer_id: assignForm.trainer_id,
          client_id: assignForm.client_id,
          schedule_notes: assignForm.schedule_notes.trim() || null,
          active: true,
        },
        { onConflict: 'gym_id,trainer_id,client_id' },
      )
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Entrenador asignado al cliente')
      queryClient.invalidateQueries({ queryKey: ['trainer-assignments'] })
      setAssignModal(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Personal y Entrenadores</h1>
          <p className="text-xs text-muted-foreground">
            Nómina, comisiones, horarios, asistencia laboral y asignación de clientes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setAssignModal(true)}>
            <UserPlus className="h-3.5 w-3.5" />
            Asignar Entrenador
          </Button>
          <Button size="sm" onClick={() => setStaffModal(true)}>
            <Plus className="h-3.5 w-3.5" />
            Nuevo Empleado
          </Button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-border text-xs">
        {(
          [
            ['staff', `Equipo (${staff.length})`],
            ['assignments', `Asignaciones (${assignments.length})`],
            ['attendance', `Asistencia (${attendance.length})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`border-b-2 px-4 py-2 font-medium cursor-pointer ${
              tab === k
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'staff' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Empleado</th>
                  <th className="px-4 py-2.5">Cargo</th>
                  <th className="px-4 py-2.5">Horario</th>
                  <th className="px-4 py-2.5 text-right">Sueldo</th>
                  <th className="px-4 py-2.5 text-right">Comisión</th>
                  <th className="px-4 py-2.5 text-right">Asistencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(staff as any[]).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                      Sin personal registrado.
                    </td>
                  </tr>
                ) : (
                  (staff as any[]).map((s) => (
                    <tr key={s.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5">
                        <p className="font-medium">
                          {s.first_name} {s.last_name}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {s.document_id} · {s.phone || '—'}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant="outline">{s.job_title}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {s.work_schedule?.summary || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {formatCurrency(Number(s.base_salary), currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {Number(s.commission_rate)}%
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Editar sueldo y datos"
                            onClick={() => {
                              setEditingStaff(s)
                              setStaffForm({
                                document_id: s.document_id,
                                first_name: s.first_name,
                                last_name: s.last_name,
                                job_title: s.job_title,
                                phone: s.phone ?? '',
                                email: s.email ?? '',
                                base_salary: String(s.base_salary),
                                commission_rate: String(s.commission_rate),
                                schedule_text: s.work_schedule?.summary ?? '',
                              })
                              setStaffModal(true)
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => checkInMutation.mutate(s.id)}
                          >
                            <Clock className="h-3 w-3" />
                            Entrada
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'assignments' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5">Entrenador</th>
                <th className="px-4 py-2.5">Cliente</th>
                <th className="px-4 py-2.5">Horario / Notas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(assignments as any[]).map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5 font-medium">
                    {a.staff?.first_name} {a.staff?.last_name}
                  </td>
                  <td className="px-4 py-2.5">
                    {a.clients?.first_name} {a.clients?.last_name} ({a.clients?.document_id})
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{a.schedule_notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'attendance' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5">Empleado</th>
                <th className="px-4 py-2.5">Cargo</th>
                <th className="px-4 py-2.5">Entrada</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(attendance as any[]).map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5 font-medium">
                    {a.staff?.first_name} {a.staff?.last_name}
                  </td>
                  <td className="px-4 py-2.5">{a.staff?.job_title}</td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                    {formatDateTime(a.check_in)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Staff Modal */}
      <Modal
        open={staffModal}
        onClose={() => setStaffModal(false)}
        title={editingStaff ? 'Editar Empleado y Sueldo' : 'Registrar Empleado'}
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createStaffMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium">Identificación *</label>
              <Input
                value={staffForm.document_id}
                onChange={(e) => setStaffForm({ ...staffForm, document_id: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Nombres *</label>
              <Input
                value={staffForm.first_name}
                onChange={(e) => setStaffForm({ ...staffForm, first_name: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Apellidos *</label>
              <Input
                value={staffForm.last_name}
                onChange={(e) => setStaffForm({ ...staffForm, last_name: e.target.value })}
                required
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium">Cargo</label>
              <select
                value={staffForm.job_title}
                onChange={(e) => setStaffForm({ ...staffForm, job_title: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="Entrenador">Entrenador</option>
                <option value="Recepcionista">Recepcionista</option>
                <option value="Administrador">Administrador</option>
                <option value="Personal de limpieza">Personal de limpieza</option>
                <option value="Gerente">Gerente</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Sueldo Base ({currency})</label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={staffForm.base_salary}
                onChange={(e) => setStaffForm({ ...staffForm, base_salary: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Comisión (%)</label>
              <Input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={staffForm.commission_rate}
                onChange={(e) => setStaffForm({ ...staffForm, commission_rate: e.target.value })}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Teléfono</label>
              <Input
                value={staffForm.phone}
                onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Horario laboral</label>
              <Input
                value={staffForm.schedule_text}
                onChange={(e) => setStaffForm({ ...staffForm, schedule_text: e.target.value })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setStaffModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Guardar</Button>
          </div>
        </form>
      </Modal>

      {/* Assign Trainer Modal */}
      <Modal
        open={assignModal}
        onClose={() => setAssignModal(false)}
        title="Asignar Entrenador a Cliente"
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            assignTrainerMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Entrenador *</label>
            <select
              value={assignForm.trainer_id}
              onChange={(e) => setAssignForm({ ...assignForm, trainer_id: e.target.value })}
              required
              className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
            >
              <option value="">Seleccionar...</option>
              {(staff as any[]).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.first_name} {s.last_name} ({s.job_title})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Cliente *</label>
            <select
              value={assignForm.client_id}
              onChange={(e) => setAssignForm({ ...assignForm, client_id: e.target.value })}
              required
              className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
            >
              <option value="">Seleccionar...</option>
              {(clients as any[]).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.first_name} {c.last_name} ({c.document_id})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Horario de sesiones</label>
            <Input
              value={assignForm.schedule_notes}
              onChange={(e) => setAssignForm({ ...assignForm, schedule_notes: e.target.value })}
              placeholder="Ej. Lun/Mié/Vie 18:00"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setAssignModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Asignar</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
