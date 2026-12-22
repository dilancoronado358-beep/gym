import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Dumbbell,
  Plus,
  Printer,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { printDocumentHTML } from '@/lib/export'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

type DetectedCategory =
  | 'TERCERA_EDAD'
  | 'BAJO_IMPACTO'
  | 'JUVENIL'
  | 'MODERADO'
  | 'ALTA_INTENSIDAD'

type ExperienceLevel = 'PRINCIPIANTE' | 'INTERMEDIO' | 'AVANZADO'

interface ExerciseDraft {
  day_of_week: string
  exercise_name: string
  sets: number
  reps: string
  weight_kg: string
  rest_seconds: number
  notes: string
}

function calcAge(birthDate: string | null | undefined): number | null {
  if (!birthDate) return null
  const today = new Date()
  const dob = new Date(`${birthDate}T00:00:00`)
  let age = today.getFullYear() - dob.getFullYear()
  const m = today.getMonth() - dob.getMonth()
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--
  return age
}

function detectFitnessProfile(
  age: number | null,
  experience: ExperienceLevel,
  hasMedicalConditions: boolean,
): {
  category: DetectedCategory
  label: string
  recommendation: string
  maxSuggestedWeightKg: number
} {
  if (age !== null && age >= 60) {
    return {
      category: 'TERCERA_EDAD',
      label: 'Tercera Edad / Adulto Mayor',
      recommendation:
        'Priorizar movilidad articular, estabilidad, fuerza funcional controlada, cargas ligeras a moderadas y descansos de 90–120s. Evitar alto impacto.',
      maxSuggestedWeightKg: 15,
    }
  }
  if (hasMedicalConditions) {
    return {
      category: 'BAJO_IMPACTO',
      label: 'Bajo Impacto / Restricción Médica',
      recommendation:
        'Usar máquinas guiadas, rango articular seguro, progresión lenta y control técnico estricto según indicaciones médicas.',
      maxSuggestedWeightKg: 20,
    }
  }
  if (age !== null && age < 18) {
    return {
      category: 'JUVENIL',
      label: 'Juvenil / Técnica y Progresión',
      recommendation:
        'Priorizar técnica postural, ejercicios con peso corporal y cargas ligeras progresivas sin cargas máximas.',
      maxSuggestedWeightKg: 25,
    }
  }
  if (experience === 'AVANZADO' && (age === null || age <= 54)) {
    return {
      category: 'ALTA_INTENSIDAD',
      label: 'Alta Intensidad / Fuerza y Peso',
      recommendation:
        'Apto para entrenamiento exigente, cargas pesadas, sobrecarga progresiva, ejercicios compuestos e hipertrofia avanzada.',
      maxSuggestedWeightKg: 200,
    }
  }
  return {
    category: 'MODERADO',
    label: 'Acondicionamiento Moderado',
    recommendation:
      'Balance entre fuerza progresiva, resistencia muscular y cardio con cargas moderadas y descansos de 60–90s.',
    maxSuggestedWeightKg: 60,
  }
}

const ROUTINE_TEMPLATES: Record<
  DetectedCategory,
  { name: string; goal: string; exercises: ExerciseDraft[] }
> = {
  TERCERA_EDAD: {
    name: 'Movilidad y Fuerza Funcional — Adulto Mayor',
    goal: 'Salud articular, equilibrio y fuerza segura',
    exercises: [
      { day_of_week: 'Lunes', exercise_name: 'Caminata suave en caminadora', sets: 1, reps: '12 min', weight_kg: '', rest_seconds: 90, notes: 'Ritmo cómodo sin impacto' },
      { day_of_week: 'Lunes', exercise_name: 'Sentadilla asistida en silla', sets: 3, reps: '10', weight_kg: '', rest_seconds: 90, notes: 'Controlar bajada y subida' },
      { day_of_week: 'Miércoles', exercise_name: 'Remo sentado en máquina guiada', sets: 3, reps: '12', weight_kg: '10', rest_seconds: 90, notes: 'Espalda recta, peso ligero' },
      { day_of_week: 'Miércoles', exercise_name: 'Press de pecho en máquina', sets: 3, reps: '12', weight_kg: '8', rest_seconds: 90, notes: 'Movimiento controlado' },
      { day_of_week: 'Viernes', exercise_name: 'Extensión de pierna en máquina', sets: 3, reps: '12', weight_kg: '10', rest_seconds: 90, notes: 'Fortalecimiento de rodilla' },
      { day_of_week: 'Viernes', exercise_name: 'Estiramiento y movilidad de hombros/cadera', sets: 2, reps: '10 min', weight_kg: '', rest_seconds: 60, notes: 'Respiración profunda' },
    ],
  },
  BAJO_IMPACTO: {
    name: 'Acondicionamiento Guiado — Bajo Impacto',
    goal: 'Fortalecimiento seguro sin sobrecarga articular',
    exercises: [
      { day_of_week: 'Lunes', exercise_name: 'Bicicleta estática resistencia baja', sets: 1, reps: '15 min', weight_kg: '', rest_seconds: 60, notes: 'Calentamiento articular' },
      { day_of_week: 'Lunes', exercise_name: 'Prensa de piernas rango controlado', sets: 3, reps: '12', weight_kg: '20', rest_seconds: 90, notes: 'Sin bloquear rodillas' },
      { day_of_week: 'Miércoles', exercise_name: 'Jalón al pecho en polea', sets: 3, reps: '12', weight_kg: '15', rest_seconds: 90, notes: 'Control escapular' },
      { day_of_week: 'Viernes', exercise_name: 'Press de hombro en máquina', sets: 3, reps: '12', weight_kg: '10', rest_seconds: 90, notes: 'Sin dolor articular' },
    ],
  },
  JUVENIL: {
    name: 'Base Atlética y Técnica — Juvenil',
    goal: 'Desarrollo motor, postura y fuerza controlada',
    exercises: [
      { day_of_week: 'Lunes', exercise_name: 'Flexiones de pecho', sets: 3, reps: '12', weight_kg: '', rest_seconds: 60, notes: 'Core firme' },
      { day_of_week: 'Lunes', exercise_name: 'Sentadilla copa con mancuerna ligera', sets: 3, reps: '12', weight_kg: '8', rest_seconds: 60, notes: 'Enfoque en técnica' },
      { day_of_week: 'Miércoles', exercise_name: 'Remo con mancuerna', sets: 3, reps: '12', weight_kg: '8', rest_seconds: 60, notes: 'Espalda neutra' },
      { day_of_week: 'Viernes', exercise_name: 'Plancha abdominal', sets: 3, reps: '40 seg', weight_kg: '', rest_seconds: 60, notes: 'Estabilidad central' },
    ],
  },
  MODERADO: {
    name: 'Acondicionamiento Integral — Progresivo',
    goal: 'Tonificación, fuerza moderada y resistencia',
    exercises: [
      { day_of_week: 'Lunes', exercise_name: 'Press de banca con mancuernas', sets: 4, reps: '12', weight_kg: '15', rest_seconds: 75, notes: 'Control excéntrico' },
      { day_of_week: 'Lunes', exercise_name: 'Jalón al pecho en polea', sets: 4, reps: '12', weight_kg: '35', rest_seconds: 75, notes: 'Rango completo' },
      { day_of_week: 'Miércoles', exercise_name: 'Sentadilla guiada / barra', sets: 4, reps: '10', weight_kg: '30', rest_seconds: 90, notes: 'Profundidad controlada' },
      { day_of_week: 'Viernes', exercise_name: 'Press militar con mancuernas', sets: 3, reps: '12', weight_kg: '12', rest_seconds: 75, notes: 'Estabilidad lumbar' },
    ],
  },
  ALTA_INTENSIDAD: {
    name: 'Fuerza e Hipertrofia — Alta Intensidad',
    goal: 'Sobrecarga progresiva y máximo rendimiento',
    exercises: [
      { day_of_week: 'Lunes', exercise_name: 'Press de banca plano con barra', sets: 5, reps: '6-8', weight_kg: '70', rest_seconds: 120, notes: 'Carga pesada progresiva' },
      { day_of_week: 'Lunes', exercise_name: 'Dominadas lastradas / Remo con barra', sets: 4, reps: '8', weight_kg: '60', rest_seconds: 120, notes: 'Tensión mecánica alta' },
      { day_of_week: 'Miércoles', exercise_name: 'Sentadilla libre con barra', sets: 5, reps: '5-6', weight_kg: '90', rest_seconds: 150, notes: 'Fuerza tren inferior' },
      { day_of_week: 'Miércoles', exercise_name: 'Peso muerto rumano', sets: 4, reps: '8', weight_kg: '80', rest_seconds: 120, notes: 'Control posterior' },
      { day_of_week: 'Viernes', exercise_name: 'Press militar con barra de pie', sets: 4, reps: '6-8', weight_kg: '45', rest_seconds: 120, notes: 'Fuerza tren superior' },
      { day_of_week: 'Viernes', exercise_name: 'Fondos en paralelas con lastre', sets: 4, reps: '8-10', weight_kg: '15', rest_seconds: 90, notes: 'Rango completo' },
    ],
  },
}

const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']

export function SeccionFitPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()

  const [clientSearch, setClientSearch] = useState('')
  const [selectedClientId, setSelectedClientId] = useState('')

  // Fitness profile editor state
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>('PRINCIPIANTE')
  const [hasMedical, setHasMedical] = useState(false)
  const [medicalNotes, setMedicalNotes] = useState('')
  const [primaryGoal, setPrimaryGoal] = useState('ACONDICIONAMIENTO')
  const [birthDateEdit, setBirthDateEdit] = useState('')

  // Routine builder state
  const [routineName, setRoutineName] = useState('')
  const [routineGoal, setRoutineGoal] = useState('')
  const [routineNotes, setRoutineNotes] = useState('')
  const [exercises, setExercises] = useState<ExerciseDraft[]>([])

  // Add exercise to an EXISTING saved routine
  const [addExRoutine, setAddExRoutine] = useState<any | null>(null)
  const [newExForm, setNewExForm] = useState<ExerciseDraft>({
    day_of_week: 'Lunes',
    exercise_name: '',
    sets: 3,
    reps: '12',
    weight_kg: '',
    rest_seconds: 60,
    notes: '',
  })

  const { data: clients = [] } = useQuery({
    queryKey: ['fit-clients', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('clients')
        .select('id, first_name, last_name, document_id, access_code, birth_date, status')
        .eq('gym_id', activeGym!.id)
        .order('first_name')
      return data ?? []
    },
  })

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase()
    if (!q) return clients as any[]
    return (clients as any[]).filter(
      (c) =>
        `${c.first_name} ${c.last_name}`.toLowerCase().includes(q) ||
        (c.document_id ?? '').toLowerCase().includes(q) ||
        (c.access_code ?? '').toLowerCase().includes(q),
    )
  }, [clients, clientSearch])

  const selectedClient = (clients as any[]).find((c) => c.id === selectedClientId) ?? null

  const { data: fitnessProfile } = useQuery({
    queryKey: ['fitness-profile', selectedClientId],
    enabled: Boolean(supabase && selectedClientId),
    queryFn: async () => {
      const { data } = await supabase!
        .from('client_fitness_profiles')
        .select('*')
        .eq('client_id', selectedClientId)
        .maybeSingle()
      return data
    },
  })

  const { data: latestMeasurement } = useQuery({
    queryKey: ['latest-measurement', selectedClientId],
    enabled: Boolean(supabase && selectedClientId),
    queryFn: async () => {
      const { data } = await supabase!
        .from('body_measurements')
        .select('*')
        .eq('client_id', selectedClientId)
        .order('measured_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      return data
    },
  })

  const { data: clientRoutines = [] } = useQuery({
    queryKey: ['client-fit-routines', selectedClientId],
    enabled: Boolean(supabase && selectedClientId),
    queryFn: async () => {
      const { data } = await supabase!
        .from('routines')
        .select('*, routine_exercises(*)')
        .eq('client_id', selectedClientId)
        .order('created_at', { ascending: false })
      return data ?? []
    },
  })

  // Monitoreo de ejercicios completados por este cliente (últimos 14 días)
  const { data: exerciseCompletions = [] } = useQuery({
    queryKey: ['client-exercise-completions', selectedClientId],
    enabled: Boolean(supabase && selectedClientId),
    queryFn: async () => {
      const since = new Date()
      since.setDate(since.getDate() - 14)
      const { data } = await supabase!
        .from('exercise_completions')
        .select('id, routine_exercise_id, completed_date, completed_at, routine_exercises(exercise_name, day_of_week, sets, reps, weight_kg), routines(name)')
        .eq('client_id', selectedClientId)
        .gte('completed_date', since.toISOString().slice(0, 10))
        .order('completed_at', { ascending: false })
      return data ?? []
    },
    refetchInterval: 30_000,
  })

  // Sincronizar estado local al cambiar de cliente
  useEffect(() => {
    if (!selectedClient) return
    setBirthDateEdit(selectedClient.birth_date ?? '')
    setExperienceLevel((fitnessProfile?.experience_level as ExperienceLevel) || 'PRINCIPIANTE')
    setHasMedical(Boolean(fitnessProfile?.has_medical_conditions))
    setMedicalNotes(fitnessProfile?.medical_notes ?? '')
    setPrimaryGoal(fitnessProfile?.primary_goal ?? 'ACONDICIONAMIENTO')
  }, [selectedClient, fitnessProfile])

  const clientAge = calcAge(birthDateEdit || selectedClient?.birth_date)
  const detected = detectFitnessProfile(clientAge, experienceLevel, hasMedical)

  const bmi = useMemo(() => {
    if (!latestMeasurement?.weight_kg || !latestMeasurement?.height_cm) return null
    const hMeters = Number(latestMeasurement.height_cm) / 100
    if (hMeters <= 0) return null
    return (Number(latestMeasurement.weight_kg) / (hMeters * hMeters)).toFixed(1)
  }, [latestMeasurement])

  const hasExcessiveWeightWarning = useMemo(() => {
    if (detected.category !== 'TERCERA_EDAD' && detected.category !== 'BAJO_IMPACTO') return false
    return exercises.some((ex) => Number(ex.weight_kg || 0) > detected.maxSuggestedWeightKg)
  }, [exercises, detected])

  const saveProfileMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !selectedClientId) return
      if (birthDateEdit !== (selectedClient?.birth_date ?? '')) {
        await supabase
          .from('clients')
          .update({ birth_date: birthDateEdit || null })
          .eq('id', selectedClientId)
      }
      const { error } = await supabase.from('client_fitness_profiles').upsert(
        {
          gym_id: activeGym.id,
          client_id: selectedClientId,
          experience_level: experienceLevel,
          detected_category: detected.category,
          has_medical_conditions: hasMedical,
          medical_notes: medicalNotes.trim() || null,
          primary_goal: primaryGoal,
          updated_by: user?.id ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'gym_id,client_id' },
      )
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success(`Perfil Fit guardado (${detected.label})`)
      queryClient.invalidateQueries({ queryKey: ['fitness-profile', selectedClientId] })
      queryClient.invalidateQueries({ queryKey: ['fit-clients'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const saveRoutineMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !selectedClientId) throw new Error('Selecciona un cliente')
      const finalName = routineName.trim() || `Rutina ${selectedClient?.first_name || 'Personalizada'}`
      const validExercises = exercises.filter((ex) => ex.exercise_name.trim().length > 0)
      if (validExercises.length === 0) {
        throw new Error('Escribe el nombre de al menos un ejercicio antes de guardar')
      }

      const { data: created, error } = await supabase
        .from('routines')
        .insert({
          gym_id: activeGym.id,
          client_id: selectedClientId,
          name: finalName,
          goal: routineGoal.trim() || primaryGoal,
          notes: routineNotes.trim() || null,
          intensity_level: detected.category,
          active: true,
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)

      const rows = validExercises.map((ex, idx) => ({
        routine_id: created.id,
        day_of_week: ex.day_of_week,
        exercise_name: ex.exercise_name.trim(),
        sets: Number(ex.sets || 3),
        reps: ex.reps || '12',
        weight_kg: ex.weight_kg ? Number(ex.weight_kg) : null,
        rest_seconds: Number(ex.rest_seconds || 60),
        order_index: idx,
        notes: ex.notes.trim() || null,
      }))
      const { error: exErr } = await supabase.from('routine_exercises').insert(rows)
      if (exErr) throw new Error(exErr.message)
    },
    onSuccess: () => {
      toast.success('Rutina personalizada guardada para el cliente')
      queryClient.invalidateQueries({ queryKey: ['client-fit-routines', selectedClientId] })
      setRoutineName('')
      setRoutineGoal('')
      setRoutineNotes('')
      setExercises([])
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const addExerciseToExistingMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !addExRoutine) throw new Error('Rutina no seleccionada')
      if (!newExForm.exercise_name.trim()) throw new Error('Escribe el nombre del ejercicio')
      const currentCount = (addExRoutine.routine_exercises ?? []).length
      const { error } = await supabase.from('routine_exercises').insert({
        routine_id: addExRoutine.id,
        day_of_week: newExForm.day_of_week,
        exercise_name: newExForm.exercise_name.trim(),
        sets: Number(newExForm.sets || 3),
        reps: newExForm.reps || '12',
        weight_kg: newExForm.weight_kg ? Number(newExForm.weight_kg) : null,
        rest_seconds: Number(newExForm.rest_seconds || 60),
        order_index: currentCount,
        notes: newExForm.notes.trim() || null,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Ejercicio agregado a la rutina')
      queryClient.invalidateQueries({ queryKey: ['client-fit-routines', selectedClientId] })
      setAddExRoutine(null)
      setNewExForm({
        day_of_week: 'Lunes',
        exercise_name: '',
        sets: 3,
        reps: '12',
        weight_kg: '',
        rest_seconds: 60,
        notes: '',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteSingleExerciseMutation = useMutation({
    mutationFn: async (exerciseId: string) => {
      if (!supabase) return
      const { error } = await supabase.from('routine_exercises').delete().eq('id', exerciseId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Ejercicio eliminado')
      queryClient.invalidateQueries({ queryKey: ['client-fit-routines', selectedClientId] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteRoutineMutation = useMutation({
    mutationFn: async (routineId: string) => {
      if (!supabase) return
      const { error } = await supabase.from('routines').delete().eq('id', routineId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Rutina eliminada')
      queryClient.invalidateQueries({ queryKey: ['client-fit-routines', selectedClientId] })
    },
  })

  const loadRecommendedTemplate = () => {
    const tpl = ROUTINE_TEMPLATES[detected.category]
    setRoutineName(tpl.name)
    setRoutineGoal(tpl.goal)
    setExercises(tpl.exercises.map((e) => ({ ...e })))
    toast.success(`Plantilla cargada para perfil: ${detected.label}`)
  }

  const addEmptyExercise = () => {
    if (!routineName.trim() && selectedClient) {
      setRoutineName(`Rutina ${selectedClient.first_name}`)
    }
    setExercises((prev) => [
      ...prev,
      {
        day_of_week: 'Lunes',
        exercise_name: '',
        sets: 3,
        reps: '12',
        weight_kg: '',
        rest_seconds: detected.category === 'TERCERA_EDAD' ? 90 : 60,
        notes: '',
      },
    ])
  }

  const todayIso = new Date().toISOString().slice(0, 10)
  const completedTodayIds = useMemo(
    () =>
      new Set(
        (exerciseCompletions as any[])
          .filter((ec) => ec.completed_date === todayIso)
          .map((ec) => ec.routine_exercise_id),
      ),
    [exerciseCompletions, todayIso],
  )

  const printRoutine = (r: any) => {
    const rowsHtml = (r.routine_exercises ?? [])
      .map(
        (ex: any) => `
        <tr>
          <td>${ex.day_of_week}</td>
          <td><strong>${ex.exercise_name}</strong>${ex.notes ? `<br/><span style="color:#71717a">${ex.notes}</span>` : ''}</td>
          <td class="right">${ex.sets} × ${ex.reps}</td>
          <td class="right">${ex.weight_kg ? `${ex.weight_kg} kg` : 'Corporal / Libre'}</td>
          <td class="right">${ex.rest_seconds}s</td>
        </tr>`,
      )
      .join('')
    printDocumentHTML(
      `Rutina - ${selectedClient?.first_name} ${selectedClient?.last_name}`,
      `
      <h1>${activeGym?.commercial_name} — Sección Fit</h1>
      <div class="meta">Cliente: ${selectedClient?.first_name} ${selectedClient?.last_name} (${selectedClient?.document_id}) · Perfil detectado: ${detected.label}</div>
      <h2>${r.name}</h2>
      <p><strong>Objetivo:</strong> ${r.goal || 'General'}</p>
      <table>
        <tr><th>Día</th><th>Ejercicio</th><th class="right">Series/Reps</th><th class="right">Peso</th><th class="right">Descanso</th></tr>
        ${rowsHtml}
      </table>
      `,
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Sección Fit</h1>
        <p className="text-xs text-muted-foreground">
          Detección automática del perfil físico (Tercera Edad / Bajo Impacto vs. Fuerza y Alta
          Intensidad) y asignación personalizada de rutinas.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Client Selector */}
        <div className="rounded-md border border-border bg-card lg:col-span-4">
          <div className="border-b border-border p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Seleccionar Cliente
            </p>
            <div className="relative mt-2.5">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar nombre, cédula o código..."
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </div>
          </div>
          <div className="max-h-[540px] divide-y divide-border overflow-y-auto">
            {filteredClients.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">Sin clientes.</p>
            ) : (
              filteredClients.map((c: any) => {
                const age = calcAge(c.birth_date)
                const active = c.id === selectedClientId
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedClientId(c.id)}
                    className={`flex w-full items-center justify-between px-4 py-3 text-left text-xs transition-colors cursor-pointer ${
                      active ? 'bg-primary text-primary-foreground' : 'hover:bg-muted/50'
                    }`}
                  >
                    <div>
                      <p className="font-semibold">
                        {c.first_name} {c.last_name}
                      </p>
                      <p
                        className={`text-[11px] ${
                          active ? 'text-primary-foreground/75' : 'text-muted-foreground'
                        }`}
                      >
                        {c.document_id} {age !== null ? `· ${age} años` : '· Sin fecha nac.'}
                      </p>
                    </div>
                    {age !== null && age >= 60 && (
                      <Badge variant={active ? 'secondary' : 'warning'}>Adulto Mayor</Badge>
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* Right Column: Auto-Detection & Routine Builder */}
        <div className="space-y-6 lg:col-span-8">
          {!selectedClient ? (
            <div className="flex h-80 flex-col items-center justify-center rounded-md border border-dashed border-border bg-card p-8 text-center">
              <Dumbbell className="mb-3 h-7 w-7 text-muted-foreground" />
              <p className="text-sm font-semibold">Selecciona un cliente en la lista</p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                El sistema analizará su edad, nivel de experiencia y condiciones médicas para
                detectar automáticamente el tipo de rutina adecuado.
              </p>
            </div>
          ) : (
            <>
              {/* Auto-Detected Fitness Profile Panel */}
              <div className="rounded-md border border-border bg-card p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-foreground" />
                      <h2 className="text-base font-semibold">
                        {selectedClient.first_name} {selectedClient.last_name}
                      </h2>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Edad: <strong>{clientAge !== null ? `${clientAge} años` : 'No registrada'}</strong>
                      {latestMeasurement?.weight_kg ? ` · Peso: ${latestMeasurement.weight_kg} kg` : ''}
                      {bmi ? ` · IMC: ${bmi}` : ''}
                    </p>
                  </div>
                  <Badge
                    variant={
                      detected.category === 'TERCERA_EDAD' || detected.category === 'BAJO_IMPACTO'
                        ? 'warning'
                        : 'default'
                    }
                    className="px-2.5 py-1 text-xs"
                  >
                    Detectado: {detected.label}
                  </Badge>
                </div>

                {/* Detection Guidance Box */}
                <div className="rounded border border-border bg-muted/40 p-3.5 text-xs">
                  <p className="font-semibold text-foreground">Recomendación automática del sistema:</p>
                  <p className="mt-1 text-muted-foreground">{detected.recommendation}</p>
                </div>

                {/* Profile Inputs */}
                <div className="grid gap-3 text-xs sm:grid-cols-3">
                  <div className="space-y-1">
                    <label className="font-medium">Fecha de nacimiento</label>
                    <Input
                      type="date"
                      value={birthDateEdit}
                      onChange={(e) => setBirthDateEdit(e.target.value)}
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium">Nivel de experiencia / fuerza</label>
                    <select
                      value={experienceLevel}
                      onChange={(e) => setExperienceLevel(e.target.value as ExperienceLevel)}
                      className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
                    >
                      <option value="PRINCIPIANTE">Principiante</option>
                      <option value="INTERMEDIO">Intermedio</option>
                      <option value="AVANZADO">Avanzado (Apto más peso / forzoso)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-medium">Objetivo principal</label>
                    <select
                      value={primaryGoal}
                      onChange={(e) => setPrimaryGoal(e.target.value)}
                      className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
                    >
                      <option value="SALUD Y MOVILIDAD">Salud y movilidad</option>
                      <option value="ACONDICIONAMIENTO">Acondicionamiento general</option>
                      <option value="PERDIDA DE PESO">Pérdida de peso</option>
                      <option value="HIPERTROFIA">Hipertrofia muscular</option>
                      <option value="FUERZA MAXIMA">Fuerza máxima / Alto peso</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hasMedical}
                      onChange={(e) => setHasMedical(e.target.checked)}
                    />
                    <span>Tiene restricción médica, lesión o requiere bajo impacto</span>
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => saveProfileMutation.mutate()}
                    disabled={saveProfileMutation.isPending}
                  >
                    <Save className="h-3.5 w-3.5" />
                    Guardar Perfil Fit
                  </Button>
                </div>

                {hasMedical && (
                  <Input
                    placeholder="Detalle médico o articular (ej. dolor de rodilla, hipertensión, lumbar)..."
                    value={medicalNotes}
                    onChange={(e) => setMedicalNotes(e.target.value)}
                    className="h-9 text-xs"
                  />
                )}
              </div>

              {/* Routine Builder */}
              <div className="rounded-md border border-border bg-card p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <h3 className="text-sm font-semibold">Asignar Nueva Rutina</h3>
                    <p className="text-muted-foreground">
                      Usa la plantilla detectada o personaliza cada ejercicio.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={loadRecommendedTemplate}>
                      <Sparkles className="h-3.5 w-3.5" />
                      Cargar Rutina Recomendada
                    </Button>
                    <Button variant="outline" size="sm" onClick={addEmptyExercise}>
                      <Plus className="h-3.5 w-3.5" />
                      Agregar Ejercicio
                    </Button>
                  </div>
                </div>

                {hasExcessiveWeightWarning && (
                  <div className="flex items-start gap-2.5 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>
                      <strong>Alerta de seguridad:</strong> Este cliente fue detectado como{' '}
                      <strong>{detected.label}</strong>. Algunos ejercicios superan el peso sugerido
                      ({detected.maxSuggestedWeightKg} kg). Verifica la carga antes de asignar.
                    </p>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    placeholder="Nombre de la rutina *"
                    value={routineName}
                    onChange={(e) => setRoutineName(e.target.value)}
                    className="h-9 text-xs"
                  />
                  <Input
                    placeholder="Objetivo específico"
                    value={routineGoal}
                    onChange={(e) => setRoutineGoal(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>

                {exercises.length > 0 && (
                  <div className="space-y-2">
                    {exercises.map((ex, idx) => (
                      <div
                        key={idx}
                        className="grid gap-2 rounded border border-border bg-muted/30 p-2.5 sm:grid-cols-12"
                      >
                        <select
                          value={ex.day_of_week}
                          onChange={(e) =>
                            setExercises((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, day_of_week: e.target.value } : item,
                              ),
                            )
                          }
                          className="h-8 rounded border border-input bg-card px-2 text-xs sm:col-span-2"
                        >
                          {DAYS.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                        <Input
                          placeholder="Ejercicio *"
                          value={ex.exercise_name}
                          onChange={(e) =>
                            setExercises((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, exercise_name: e.target.value } : item,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-4"
                        />
                        <Input
                          type="number"
                          placeholder="Series"
                          value={ex.sets}
                          onChange={(e) =>
                            setExercises((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, sets: Number(e.target.value) } : item,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-1"
                        />
                        <Input
                          placeholder="Reps"
                          value={ex.reps}
                          onChange={(e) =>
                            setExercises((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, reps: e.target.value } : item,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-2"
                        />
                        <Input
                          type="number"
                          placeholder="Kg"
                          value={ex.weight_kg}
                          onChange={(e) =>
                            setExercises((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, weight_kg: e.target.value } : item,
                              ),
                            )
                          }
                          className="h-8 text-xs sm:col-span-2"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 sm:col-span-1"
                          onClick={() => setExercises((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={saveRoutineMutation.isPending || exercises.length === 0}
                    onClick={() => saveRoutineMutation.mutate()}
                  >
                    Guardar Rutina para {selectedClient.first_name}
                  </Button>
                </div>
              </div>

              {/* Saved Routines List */}
              <div className="rounded-md border border-border bg-card">
                <div className="border-b border-border px-5 py-3">
                  <h3 className="text-sm font-semibold">
                    Rutinas Asignadas ({clientRoutines.length})
                  </h3>
                </div>
                <div className="divide-y divide-border p-5 space-y-4">
                  {(clientRoutines as any[]).length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      Este cliente aún no tiene rutinas asignadas en Sección Fit.
                    </p>
                  ) : (
                    (clientRoutines as any[]).map((r) => (
                      <div key={r.id} className="pt-3 first:pt-0 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-semibold">{r.name}</p>
                              {r.intensity_level && (
                                <Badge variant="outline">
                                  {String(r.intensity_level).replace(/_/g, ' ')}
                                </Badge>
                              )}
                            </div>
                            <p className="text-muted-foreground">{r.goal || 'General'}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setAddExRoutine(r)
                                setNewExForm({
                                  day_of_week: 'Lunes',
                                  exercise_name: '',
                                  sets: 3,
                                  reps: '12',
                                  weight_kg: '',
                                  rest_seconds: detected.category === 'TERCERA_EDAD' ? 90 : 60,
                                  notes: '',
                                })
                              }}
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Agregar Ejercicio
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => printRoutine(r)}
                            >
                              <Printer className="h-3.5 w-3.5" />
                              Imprimir
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Eliminar rutina completa"
                              onClick={() => deleteRoutineMutation.mutate(r.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-destructive" />
                            </Button>
                          </div>
                        </div>
                        <div className="mt-2 divide-y divide-border rounded border border-border bg-muted/20 px-3">
                          {(r.routine_exercises ?? []).map((ex: any) => {
                            const doneToday = completedTodayIds.has(ex.id)
                            return (
                              <div key={ex.id} className="flex items-center justify-between gap-2 py-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  {doneToday && (
                                    <CheckCircle2
                                      className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                                      aria-label="Completado hoy"
                                    />
                                  )}
                                  <span className="truncate">
                                    <strong>{ex.day_of_week}:</strong> {ex.exercise_name}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="tabular-nums text-muted-foreground">
                                    {ex.sets}×{ex.reps} · {ex.weight_kg ? `${ex.weight_kg} kg` : 'Libre'} ·{' '}
                                    {ex.rest_seconds}s
                                  </span>
                                  <button
                                    type="button"
                                    title="Quitar ejercicio"
                                    onClick={() => deleteSingleExerciseMutation.mutate(ex.id)}
                                    className="rounded p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Exercise Completion Monitoring Panel */}
              <div className="rounded-md border border-border bg-card">
                <div className="flex items-center justify-between border-b border-border px-5 py-3">
                  <div className="flex items-center gap-2">
                    <ClipboardCheck className="h-4 w-4 text-foreground" />
                    <h3 className="text-sm font-semibold">
                      Monitoreo de Ejercicios (Últimos 14 días)
                    </h3>
                  </div>
                  <Badge variant="default">
                    Hoy: {completedTodayIds.size} completado(s)
                  </Badge>
                </div>
                <div className="p-5 text-xs">
                  {(exerciseCompletions as any[]).length === 0 ? (
                    <p className="py-4 text-center text-muted-foreground">
                      El cliente aún no ha marcado ejercicios completados desde su Portal de Clientes.
                    </p>
                  ) : (
                    <div className="divide-y divide-border">
                      {(exerciseCompletions as any[]).slice(0, 25).map((ec) => (
                        <div key={ec.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                            <div>
                              <p className="font-medium text-foreground">
                                {ec.routine_exercises?.exercise_name || 'Ejercicio'}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {ec.routines?.name || 'Rutina'} · {ec.routine_exercises?.sets}×
                                {ec.routine_exercises?.reps}
                                {ec.routine_exercises?.weight_kg
                                  ? ` · ${ec.routine_exercises.weight_kg} kg`
                                  : ''}
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {formatDateTime(ec.completed_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Modal: Agregar Ejercicio a Rutina Existente */}
      <Modal
        open={Boolean(addExRoutine)}
        onClose={() => setAddExRoutine(null)}
        title={`Agregar Ejercicio a: ${addExRoutine?.name || ''}`}
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            addExerciseToExistingMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Día de la semana</label>
              <select
                value={newExForm.day_of_week}
                onChange={(e) => setNewExForm({ ...newExForm, day_of_week: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Nombre del ejercicio *</label>
              <Input
                value={newExForm.exercise_name}
                onChange={(e) => setNewExForm({ ...newExForm, exercise_name: e.target.value })}
                placeholder="Ej. Sentadilla con barra"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <label className="font-medium">Series</label>
              <Input
                type="number"
                min="1"
                value={newExForm.sets}
                onChange={(e) => setNewExForm({ ...newExForm, sets: Number(e.target.value) })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Repeticiones</label>
              <Input
                value={newExForm.reps}
                onChange={(e) => setNewExForm({ ...newExForm, reps: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Peso (kg)</label>
              <Input
                type="number"
                step="0.5"
                value={newExForm.weight_kg}
                onChange={(e) => setNewExForm({ ...newExForm, weight_kg: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Descanso (s)</label>
              <Input
                type="number"
                value={newExForm.rest_seconds}
                onChange={(e) =>
                  setNewExForm({ ...newExForm, rest_seconds: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Observaciones (opcional)</label>
            <Input
              value={newExForm.notes}
              onChange={(e) => setNewExForm({ ...newExForm, notes: e.target.value })}
              placeholder="Ej. Controlar la bajada 3 segundos"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setAddExRoutine(null)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={addExerciseToExistingMutation.isPending}>
              {addExerciseToExistingMutation.isPending ? 'Agregando...' : 'Guardar Ejercicio'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
