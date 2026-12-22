import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

export function RoutinesPage() {
  const { activeGym } = useAuth()
  const queryClient = useQueryClient()

  const [tab, setTab] = useState<'routines' | 'progress'>('routines')
  const [routineModal, setRoutineModal] = useState(false)
  const [measureModal, setMeasureModal] = useState(false)
  const [addExRoutine, setAddExRoutine] = useState<any | null>(null)
  const [addExForm, setAddExForm] = useState({
    day_of_week: 'Lunes',
    exercise_name: '',
    sets: '4',
    reps: '12',
    weight_kg: '',
    rest_seconds: '60',
    notes: '',
  })

  const [routineForm, setRoutineForm] = useState({
    client_id: '',
    trainer_id: '',
    name: '',
    goal: '',
    notes: '',
    exercise_name: '',
    day_of_week: 'Lunes',
    sets: '4',
    reps: '12',
    weight_kg: '20',
    rest_seconds: '60',
  })

  const [measureForm, setMeasureForm] = useState({
    client_id: '',
    measured_at: new Date().toISOString().slice(0, 10),
    weight_kg: '',
    height_cm: '',
    body_fat_percent: '',
    chest_cm: '',
    waist_cm: '',
    hips_cm: '',
    arms_cm: '',
    legs_cm: '',
    notes: '',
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

  const { data: trainers = [] } = useQuery({
    queryKey: ['staff-trainers', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('staff')
        .select('id, first_name, last_name')
        .eq('gym_id', activeGym!.id)
        .eq('active', true)
      return data ?? []
    },
  })

  const { data: routines = [] } = useQuery({
    queryKey: ['routines', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('routines')
        .select('*, clients(first_name, last_name), staff(first_name, last_name), routine_exercises(*)')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })
      return data ?? []
    },
  })

  const { data: measurements = [] } = useQuery({
    queryKey: ['body-measurements', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('body_measurements')
        .select('*, clients(first_name, last_name)')
        .eq('gym_id', activeGym!.id)
        .order('measured_at', { ascending: false })
        .limit(60)
      return data ?? []
    },
  })

  const createRoutineMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const { data: created, error } = await supabase
        .from('routines')
        .insert({
          gym_id: activeGym.id,
          client_id: routineForm.client_id,
          trainer_id: routineForm.trainer_id || null,
          name: routineForm.name.trim(),
          goal: routineForm.goal.trim() || null,
          notes: routineForm.notes.trim() || null,
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)

      if (routineForm.exercise_name.trim()) {
        await supabase.from('routine_exercises').insert({
          routine_id: created.id,
          day_of_week: routineForm.day_of_week,
          exercise_name: routineForm.exercise_name.trim(),
          sets: Number(routineForm.sets || 3),
          reps: routineForm.reps || '12',
          weight_kg: routineForm.weight_kg ? Number(routineForm.weight_kg) : null,
          rest_seconds: Number(routineForm.rest_seconds || 60),
        })
      }
    },
    onSuccess: () => {
      toast.success('Rutina registrada')
      queryClient.invalidateQueries({ queryKey: ['routines'] })
      setRoutineModal(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const addExerciseMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !addExRoutine) return
      if (!addExForm.exercise_name.trim()) throw new Error('Ingresa el nombre del ejercicio')
      const { error } = await supabase.from('routine_exercises').insert({
        routine_id: addExRoutine.id,
        day_of_week: addExForm.day_of_week,
        exercise_name: addExForm.exercise_name.trim(),
        sets: Number(addExForm.sets || 3),
        reps: addExForm.reps || '12',
        weight_kg: addExForm.weight_kg ? Number(addExForm.weight_kg) : null,
        rest_seconds: Number(addExForm.rest_seconds || 60),
        notes: addExForm.notes.trim() || null,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Ejercicio agregado a la rutina')
      queryClient.invalidateQueries({ queryKey: ['routines'] })
      setAddExRoutine(null)
      setAddExForm({
        day_of_week: 'Lunes',
        exercise_name: '',
        sets: '4',
        reps: '12',
        weight_kg: '',
        rest_seconds: '60',
        notes: '',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteExerciseMutation = useMutation({
    mutationFn: async (exId: string) => {
      if (!supabase) return
      const { error } = await supabase.from('routine_exercises').delete().eq('id', exId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Ejercicio eliminado')
      queryClient.invalidateQueries({ queryKey: ['routines'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const createMeasureMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const num = (v: string) => (v ? Number(v) : null)
      const { error } = await supabase.from('body_measurements').insert({
        gym_id: activeGym.id,
        client_id: measureForm.client_id,
        measured_at: measureForm.measured_at,
        weight_kg: num(measureForm.weight_kg),
        height_cm: num(measureForm.height_cm),
        body_fat_percent: num(measureForm.body_fat_percent),
        chest_cm: num(measureForm.chest_cm),
        waist_cm: num(measureForm.waist_cm),
        hips_cm: num(measureForm.hips_cm),
        arms_cm: num(measureForm.arms_cm),
        legs_cm: num(measureForm.legs_cm),
        notes: measureForm.notes.trim() || null,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Evaluación física registrada')
      queryClient.invalidateQueries({ queryKey: ['body-measurements'] })
      setMeasureModal(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Rutinas y Progreso Físico</h1>
          <p className="text-xs text-muted-foreground">
            Planes de entrenamiento por cliente, ejercicios y seguimiento antropométrico.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setMeasureModal(true)}>
            <Plus className="h-3.5 w-3.5" />
            Nueva Evaluación
          </Button>
          <Button size="sm" onClick={() => setRoutineModal(true)}>
            <Plus className="h-3.5 w-3.5" />
            Nueva Rutina
          </Button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-border text-xs">
        <button
          type="button"
          onClick={() => setTab('routines')}
          className={`border-b-2 px-4 py-2 font-medium cursor-pointer ${
            tab === 'routines'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Rutinas ({routines.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('progress')}
          className={`border-b-2 px-4 py-2 font-medium cursor-pointer ${
            tab === 'progress'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Evaluaciones Físicas ({measurements.length})
        </button>
      </div>

      {tab === 'routines' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {(routines as any[]).length === 0 ? (
            <div className="col-span-full rounded-md border border-border bg-card p-10 text-center text-xs text-muted-foreground">
              Sin rutinas asignadas todavía.
            </div>
          ) : (
            (routines as any[]).map((r) => (
              <div key={r.id} className="rounded-md border border-border bg-card p-5 text-xs">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-sm font-semibold">{r.name}</h3>
                    <p className="text-muted-foreground">
                      Cliente: {r.clients?.first_name} {r.clients?.last_name}
                      {r.staff ? ` · Entrenador: ${r.staff.first_name} ${r.staff.last_name}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline">{r.goal || 'General'}</Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setAddExRoutine(r)}
                    >
                      <Plus className="h-3 w-3" />
                      Ejercicio
                    </Button>
                  </div>
                </div>
                {(r.routine_exercises ?? []).length > 0 && (
                  <div className="mt-3 divide-y divide-border border-t border-border pt-2">
                    {r.routine_exercises.map((ex: any) => (
                      <div key={ex.id} className="flex items-center justify-between gap-2 py-1.5">
                        <span>
                          <strong>{ex.day_of_week}:</strong> {ex.exercise_name}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums text-muted-foreground">
                            {ex.sets}×{ex.reps} · {ex.weight_kg ? `${ex.weight_kg}kg` : 'Libre'} ·{' '}
                            {ex.rest_seconds}s
                          </span>
                          <button
                            type="button"
                            title="Quitar ejercicio"
                            onClick={() => deleteExerciseMutation.mutate(ex.id)}
                            className="text-muted-foreground hover:text-destructive cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Cliente</th>
                  <th className="px-4 py-2.5 text-right">Peso (kg)</th>
                  <th className="px-4 py-2.5 text-right">Altura (cm)</th>
                  <th className="px-4 py-2.5 text-right">% Grasa</th>
                  <th className="px-4 py-2.5 text-right">Cintura</th>
                  <th className="px-4 py-2.5">Notas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(measurements as any[]).map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5 tabular-nums">{m.measured_at}</td>
                    <td className="px-4 py-2.5 font-medium">
                      {m.clients?.first_name} {m.clients?.last_name}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{m.weight_kg ?? '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{m.height_cm ?? '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {m.body_fat_percent ? `${m.body_fat_percent}%` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{m.waist_cm ?? '—'}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{m.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Routine Modal */}
      <Modal open={routineModal} onClose={() => setRoutineModal(false)} title="Crear Rutina" maxWidth="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createRoutineMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Cliente *</label>
              <select
                value={routineForm.client_id}
                onChange={(e) => setRoutineForm({ ...routineForm, client_id: e.target.value })}
                required
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="">Seleccionar...</option>
                {(clients as any[]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.first_name} {c.last_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Entrenador</label>
              <select
                value={routineForm.trainer_id}
                onChange={(e) => setRoutineForm({ ...routineForm, trainer_id: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="">Sin asignar</option>
                {(trainers as any[]).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.first_name} {t.last_name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Nombre de la rutina *</label>
              <Input
                value={routineForm.name}
                onChange={(e) => setRoutineForm({ ...routineForm, name: e.target.value })}
                placeholder="Hipertrofia Tren Superior"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Objetivo</label>
              <Input
                value={routineForm.goal}
                onChange={(e) => setRoutineForm({ ...routineForm, goal: e.target.value })}
                placeholder="Ganancia muscular / Definición"
              />
            </div>
          </div>
          <div className="rounded border border-border bg-muted/30 p-3 space-y-2">
            <p className="font-semibold">Ejercicio inicial</p>
            <div className="grid gap-2 sm:grid-cols-4">
              <Input
                placeholder="Ejercicio (ej. Press banca)"
                value={routineForm.exercise_name}
                onChange={(e) => setRoutineForm({ ...routineForm, exercise_name: e.target.value })}
                className="sm:col-span-2"
              />
              <Input
                placeholder="Series"
                type="number"
                value={routineForm.sets}
                onChange={(e) => setRoutineForm({ ...routineForm, sets: e.target.value })}
              />
              <Input
                placeholder="Reps"
                value={routineForm.reps}
                onChange={(e) => setRoutineForm({ ...routineForm, reps: e.target.value })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setRoutineModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Guardar Rutina</Button>
          </div>
        </form>
      </Modal>

      {/* Measurement Modal */}
      <Modal
        open={measureModal}
        onClose={() => setMeasureModal(false)}
        title="Registrar Evaluación Física"
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createMeasureMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Cliente *</label>
              <select
                value={measureForm.client_id}
                onChange={(e) => setMeasureForm({ ...measureForm, client_id: e.target.value })}
                required
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="">Seleccionar...</option>
                {(clients as any[]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.first_name} {c.last_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Fecha</label>
              <Input
                type="date"
                value={measureForm.measured_at}
                onChange={(e) => setMeasureForm({ ...measureForm, measured_at: e.target.value })}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Input
              placeholder="Peso (kg)"
              type="number"
              step="0.1"
              value={measureForm.weight_kg}
              onChange={(e) => setMeasureForm({ ...measureForm, weight_kg: e.target.value })}
            />
            <Input
              placeholder="Altura (cm)"
              type="number"
              step="0.1"
              value={measureForm.height_cm}
              onChange={(e) => setMeasureForm({ ...measureForm, height_cm: e.target.value })}
            />
            <Input
              placeholder="% Grasa"
              type="number"
              step="0.1"
              value={measureForm.body_fat_percent}
              onChange={(e) => setMeasureForm({ ...measureForm, body_fat_percent: e.target.value })}
            />
            <Input
              placeholder="Cintura (cm)"
              type="number"
              step="0.1"
              value={measureForm.waist_cm}
              onChange={(e) => setMeasureForm({ ...measureForm, waist_cm: e.target.value })}
            />
          </div>
          <Input
            placeholder="Observaciones del entrenador..."
            value={measureForm.notes}
            onChange={(e) => setMeasureForm({ ...measureForm, notes: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setMeasureModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Guardar Evaluación</Button>
          </div>
        </form>
      </Modal>
      {/* Add Exercise to Existing Routine Modal */}
      <Modal
        open={Boolean(addExRoutine)}
        onClose={() => setAddExRoutine(null)}
        title={`Agregar Ejercicio a: ${addExRoutine?.name || ''}`}
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            addExerciseMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              value={addExForm.day_of_week}
              onChange={(e) => setAddExForm({ ...addExForm, day_of_week: e.target.value })}
              className="h-10 rounded border border-input bg-card px-3 text-xs"
            >
              {['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map(
                (d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ),
              )}
            </select>
            <Input
              placeholder="Nombre del ejercicio *"
              value={addExForm.exercise_name}
              onChange={(e) => setAddExForm({ ...addExForm, exercise_name: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Input
              type="number"
              placeholder="Series"
              value={addExForm.sets}
              onChange={(e) => setAddExForm({ ...addExForm, sets: e.target.value })}
            />
            <Input
              placeholder="Reps"
              value={addExForm.reps}
              onChange={(e) => setAddExForm({ ...addExForm, reps: e.target.value })}
            />
            <Input
              type="number"
              step="0.5"
              placeholder="Peso (kg)"
              value={addExForm.weight_kg}
              onChange={(e) => setAddExForm({ ...addExForm, weight_kg: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Descanso (s)"
              value={addExForm.rest_seconds}
              onChange={(e) => setAddExForm({ ...addExForm, rest_seconds: e.target.value })}
            />
          </div>
          <Input
            placeholder="Notas del entrenador (opcional)"
            value={addExForm.notes}
            onChange={(e) => setAddExForm({ ...addExForm, notes: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setAddExRoutine(null)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={addExerciseMutation.isPending}>
              Guardar Ejercicio
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
