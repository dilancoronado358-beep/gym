import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Circle,
  Dumbbell,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Quote,
  RefreshCw,
  Timer,
  User,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { BRANDING } from '@/lib/branding'
import { supabase } from '@/lib/supabase'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

interface PortalGym {
  id: string
  commercial_name: string
  logo_url: string | null
}

interface PortalExercise {
  id: string
  routine_id?: string
  day_of_week: string
  exercise_name: string
  sets: number
  reps: string
  weight_kg: number | null
  rest_seconds: number | null
  notes: string | null
}

interface PortalRoutine {
  id: string
  name: string
  goal: string | null
  intensity_level: string | null
  notes: string | null
  trainer_name: string | null
  exercises: PortalExercise[]
}

interface PortalData {
  found: boolean
  authenticated?: boolean
  session_token?: string | null
  gym_id?: string
  needs_password?: boolean
  error?: string
  today?: string
  entries_this_month?: number
  completed_exercise_ids_today?: string[]
  client?: {
    id: string
    access_code: string
    document_id: string
    first_name: string
    last_name: string
    status: string
  }
  membership?: {
    plan_name: string
    start_date: string
    end_date: string
    status: string
    days_remaining: number
  } | null
  fitness_profile?: {
    detected_category: string
    experience_level: string
    primary_goal: string | null
    has_medical_conditions: boolean
    medical_notes: string | null
  } | null
  latest_measurement?: {
    measured_at: string
    weight_kg: number | null
    height_cm: number | null
    body_fat_percent: number | null
    waist_cm: number | null
  } | null
  routines?: PortalRoutine[]
  daily_phrase?: {
    phrase: string
    author: string | null
    date: string
  }
}

const WEEK_DAYS = [
  { key: 'Lunes', short: 'Lun' },
  { key: 'Martes', short: 'Mar' },
  { key: 'Miércoles', short: 'Mié' },
  { key: 'Jueves', short: 'Jue' },
  { key: 'Viernes', short: 'Vie' },
  { key: 'Sábado', short: 'Sáb' },
  { key: 'Domingo', short: 'Dom' },
] as const

function getTodaySpanishDay(): string {
  const jsDay = new Date().getDay()
  const map = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
  return map[jsDay] || 'Lunes'
}

function normalizeDay(day: string): string {
  return day
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

type AuthStep = 'identify' | 'create_password' | 'enter_password'

export function ClientPortalPage() {
  const { user, activeGym } = useAuth()
  const [searchParams] = useSearchParams()
  const urlOrgId = searchParams.get('org')

  const [gyms, setGyms] = useState<PortalGym[]>([])
  const [selectedGymId, setSelectedGymId] = useState('')
  const [step, setStep] = useState<AuthStep>('identify')
  const [clientPreviewName, setClientPreviewName] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [restoringSession, setRestoringSession] = useState(true)
  const [sessionToken, setSessionToken] = useState<string | null>(null)
  const [portal, setPortal] = useState<PortalData | null>(null)

  const todayDayName = useMemo(() => getTodaySpanishDay(), [])
  const [selectedDay, setSelectedDay] = useState<string>(todayDayName)
  const [completedIds, setCompletedIds] = useState<string[]>([])

  // Rest timer state
  const [timerSeconds, setTimerSeconds] = useState<number>(0)
  const [timerLabel, setTimerLabel] = useState<string>('')

  useEffect(() => {
    if (timerSeconds <= 0) return
    const id = setInterval(() => {
      setTimerSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(id)
          toast.success('¡Descanso completado! Siguiente serie.')
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [timerSeconds])

  // Load gyms & resume persistent session token on page load / refresh
  useEffect(() => {
    if (!supabase) {
      setRestoringSession(false)
      return
    }

    const init = async () => {
      try {
        const { data } = await supabase!.rpc('get_kiosk_gyms')
        if (data) {
          const list = data as PortalGym[]
          setGyms(list)
          const savedGym = window.localStorage.getItem('ensing-fit-portal-gym')
          const gymId =
            list.find((g) => g.id === urlOrgId)?.id ??
            list.find((g) => g.id === activeGym?.id)?.id ??
            list.find((g) => g.id === savedGym)?.id ??
            list[0]?.id ??
            ''
          setSelectedGymId(gymId)
        }

        const savedId = window.localStorage.getItem('ensing-fit-portal-last-user')
        if (savedId) setIdentifier(savedId)

        const savedToken = window.localStorage.getItem('ensing-fit-portal-token')
        if (savedToken) {
          // Restaurar caché local de inmediato por si hay red lenta/intermitente
          try {
            const cachedRaw = window.localStorage.getItem('ensing-fit-portal-cache')
            if (cachedRaw) {
              const cached = JSON.parse(cachedRaw) as PortalData
              if (cached?.authenticated) {
                setSessionToken(savedToken)
                setPortal(cached)
                setCompletedIds(cached.completed_exercise_ids_today ?? [])
                if (cached.gym_id) setSelectedGymId(cached.gym_id)
              }
            }
          } catch {
            // ignore invalid cache
          }

          const { data: resumed, error } = await supabase!.rpc('resume_client_portal_session', {
            p_session_token: savedToken,
          })
          if (!error && resumed?.authenticated) {
            const res = resumed as PortalData
            setSessionToken(savedToken)
            setPortal(res)
            setCompletedIds(res.completed_exercise_ids_today ?? [])
            if (res.gym_id) setSelectedGymId(res.gym_id)
            try {
              window.localStorage.setItem('ensing-fit-portal-cache', JSON.stringify(res))
            } catch {
              // ignore storage quota errors
            }
          } else if (!error && resumed && resumed.authenticated === false) {
            // Solo cerrar si el servidor confirma explícitamente que la sesión fue cerrada/revocada
            window.localStorage.removeItem('ensing-fit-portal-token')
            window.localStorage.removeItem('ensing-fit-portal-cache')
            setSessionToken(null)
            setPortal(null)
          }
        }
      } finally {
        setRestoringSession(false)
      }
    }

    init()
  }, [activeGym?.id, urlOrgId])

  // Step 1: Verify if client exists and whether they already have a password
  const handleIdentify = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !selectedGymId) return toast.error('Selecciona un gimnasio')
    if (!identifier.trim()) return toast.error('Ingresa tu cédula o código especial')

    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('check_client_portal_status', {
        p_gym_id: selectedGymId,
        p_identifier: identifier.trim(),
      })
      if (error) {
        toast.error('Error al verificar usuario', { description: error.message })
        return
      }
      if (!data?.found) {
        toast.error(data?.error || 'Cliente no encontrado')
        return
      }
      setClientPreviewName(data.client_name || '')
      setPassword('')
      setConfirmPassword('')
      setStep(data.has_password ? 'enter_password' : 'create_password')
    } finally {
      setLoading(false)
    }
  }

  // Step 2A: First-time password creation
  const handleCreatePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !selectedGymId) return
    if (password.length < 6) {
      toast.error('La contraseña debe tener al menos 6 caracteres')
      return
    }
    if (password !== confirmPassword) {
      toast.error('Las contraseñas no coinciden')
      return
    }

    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('set_client_portal_password', {
        p_gym_id: selectedGymId,
        p_identifier: identifier.trim(),
        p_password: password,
      })
      if (error) {
        toast.error('No se pudo crear la contraseña', { description: error.message })
        return
      }
      const res = data as PortalData
      if (!res.authenticated) {
        toast.error(res.error || 'No se pudo iniciar sesión')
        return
      }
      toast.success('Contraseña creada correctamente')
      window.localStorage.setItem('ensing-fit-portal-gym', selectedGymId)
      window.localStorage.setItem('ensing-fit-portal-last-user', identifier.trim().toUpperCase())
      if (res.session_token) {
        window.localStorage.setItem('ensing-fit-portal-token', res.session_token)
        setSessionToken(res.session_token)
      }
      try {
        window.localStorage.setItem('ensing-fit-portal-cache', JSON.stringify(res))
      } catch {
        // ignore storage quota errors
      }
      setCompletedIds(res.completed_exercise_ids_today ?? [])
      setPortal(res)
    } finally {
      setLoading(false)
    }
  }

  // Step 2B: Returning client password login
  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !selectedGymId) return
    if (!password) return toast.error('Ingresa tu contraseña')

    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('login_client_portal', {
        p_gym_id: selectedGymId,
        p_identifier: identifier.trim(),
        p_password: password,
      })
      if (error) {
        toast.error('Error al iniciar sesión', { description: error.message })
        return
      }
      const res = data as PortalData
      if (!res.authenticated) {
        if (res.needs_password) {
          setStep('create_password')
        }
        toast.error(res.error || 'Contraseña incorrecta')
        return
      }
      window.localStorage.setItem('ensing-fit-portal-gym', selectedGymId)
      window.localStorage.setItem('ensing-fit-portal-last-user', identifier.trim().toUpperCase())
      if (res.session_token) {
        window.localStorage.setItem('ensing-fit-portal-token', res.session_token)
        setSessionToken(res.session_token)
      }
      try {
        window.localStorage.setItem('ensing-fit-portal-cache', JSON.stringify(res))
      } catch {
        // ignore storage quota errors
      }
      setCompletedIds(res.completed_exercise_ids_today ?? [])
      setPortal(res)
    } finally {
      setLoading(false)
    }
  }

  const refreshPortal = async () => {
    const token = sessionToken || window.localStorage.getItem('ensing-fit-portal-token')
    if (!supabase || !token) return
    setLoading(true)
    try {
      const { data } = await supabase.rpc('resume_client_portal_session', {
        p_session_token: token,
      })
      if (data?.authenticated) {
        const res = data as PortalData
        setPortal(res)
        setCompletedIds(res.completed_exercise_ids_today ?? [])
        toast.success('Rutina actualizada')
      }
    } finally {
      setLoading(false)
    }
  }

  const handleLogoutClient = async () => {
    const token = sessionToken || window.localStorage.getItem('ensing-fit-portal-token')
    if (supabase && token) {
      await supabase.rpc('logout_client_portal', { p_session_token: token })
    }
    window.localStorage.removeItem('ensing-fit-portal-token')
    window.localStorage.removeItem('ensing-fit-portal-cache')
    setSessionToken(null)
    setPortal(null)
    setPassword('')
    setConfirmPassword('')
    setStep('identify')
    setCompletedIds([])
    setTimerSeconds(0)
  }

  const toggleExerciseDone = async (routineId: string, exerciseId: string) => {
    const token = sessionToken || window.localStorage.getItem('ensing-fit-portal-token')
    // Actualización optimista inmediata
    const wasDone = completedIds.includes(exerciseId)
    setCompletedIds((prev) =>
      wasDone ? prev.filter((id) => id !== exerciseId) : [...prev, exerciseId],
    )

    if (!supabase || !token) return
    const { error } = await supabase.rpc('toggle_client_exercise_completion', {
      p_session_token: token,
      p_routine_id: routineId,
      p_routine_exercise_id: exerciseId,
    })
    if (error) {
      // Revertir si falla
      setCompletedIds((prev) =>
        wasDone ? [...prev, exerciseId] : prev.filter((id) => id !== exerciseId),
      )
      toast.error('No se pudo guardar el avance', { description: error.message })
    }
  }

  const allExercises = useMemo(() => {
    const list: (PortalExercise & {
      routineId: string
      routineName: string
      trainerName: string | null
    })[] = []
    for (const r of portal?.routines ?? []) {
      for (const ex of r.exercises ?? []) {
        list.push({ ...ex, routineId: r.id, routineName: r.name, trainerName: r.trainer_name })
      }
    }
    return list
  }, [portal?.routines])

  const dayExercises = useMemo(
    () =>
      allExercises.filter(
        (ex) => normalizeDay(ex.day_of_week) === normalizeDay(selectedDay),
      ),
    [allExercises, selectedDay],
  )

  const daysWithExercises = useMemo(() => {
    const set = new Set<string>()
    for (const ex of allExercises) {
      set.add(normalizeDay(ex.day_of_week))
    }
    return set
  }, [allExercises])

  const doneCount = dayExercises.filter((ex) => completedIds.includes(ex.id)).length
  const progressPercent =
    dayExercises.length > 0 ? Math.round((doneCount / dayExercises.length) * 100) : 0

  const currentGym = gyms.find((g) => g.id === selectedGymId)

  return (
    <div className="flex min-h-screen flex-col bg-[#fafafa] text-[#09090b] dark:bg-[#09090b] dark:text-zinc-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-3">
            <img
              src={BRANDING.mainLogoUrl}
              alt={BRANDING.appName}
              className="h-8 w-auto max-w-[130px] object-contain"
            />
            <span className="hidden h-4 w-px bg-border sm:block" />
            <span className="hidden text-xs font-semibold text-muted-foreground sm:inline">
              Portal de Clientes
            </span>
          </div>

          <div className="flex items-center gap-2">
            {portal?.client ? (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Actualizar rutinas"
                  onClick={refreshPortal}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                </Button>
                <Button variant="outline" size="sm" onClick={handleLogoutClient}>
                  <LogOut className="h-3.5 w-3.5" />
                  Salir
                </Button>
              </>
            ) : (
              <Link
                to={user ? '/' : '/login'}
                className="inline-flex h-8 items-center gap-1.5 rounded border border-border px-3 text-xs font-medium hover:bg-secondary"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {user ? 'Panel' : 'Login'}
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 py-5 pb-[max(2rem,env(safe-area-inset-bottom))]">
        {restoringSession ? (
          <div className="my-auto flex flex-col items-center justify-center gap-3 py-16">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-foreground border-t-transparent" />
            <p className="text-xs text-muted-foreground">Cargando tu rutina...</p>
          </div>
        ) : !portal?.client ? (
          /* Client Login / First-Time Password Creation Card */
          <div className="my-auto mx-auto w-full max-w-sm rounded-md border border-border bg-card p-7 shadow-sm">
            <div className="mb-6 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded border border-border bg-secondary">
                <Dumbbell className="h-5 w-5" />
              </div>
              <h1 className="text-lg font-semibold tracking-tight">
                {step === 'identify' && 'Portal de Clientes'}
                {step === 'create_password' && 'Crea tu Contraseña'}
                {step === 'enter_password' && 'Ingresa tu Contraseña'}
              </h1>
              <p className="mt-1 text-xs text-muted-foreground">
                {step === 'identify' &&
                  'Usa tu cédula o código especial para acceder a tus rutinas y frase del día.'}
                {step === 'create_password' &&
                  `Hola ${clientPreviewName}. Es tu primer ingreso; crea una contraseña personal para futuras visitas.`}
                {step === 'enter_password' && `Bienvenido de nuevo, ${clientPreviewName}.`}
              </p>
            </div>

            {step === 'identify' && (
              <form onSubmit={handleIdentify} className="space-y-4 text-xs">
                {gyms.length > 1 && (
                  <div className="space-y-1">
                    <label className="font-medium">Gimnasio</label>
                    <select
                      value={selectedGymId}
                      onChange={(e) => setSelectedGymId(e.target.value)}
                      className="h-10 w-full rounded border border-input bg-background px-3 text-xs"
                    >
                      {gyms.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.commercial_name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="font-medium">Usuario (Cédula o Código Especial) *</label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <input
                      type="text"
                      autoFocus
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value.toUpperCase())}
                      placeholder="Ej. 1712345678 o 482910"
                      required
                      className="h-10 w-full rounded border border-input bg-background pl-9 pr-3 font-mono text-sm font-medium focus:border-foreground focus:outline-none"
                    />
                  </div>
                </div>

                <Button type="submit" className="h-10 w-full" disabled={loading}>
                  {loading ? 'Verificando...' : 'Continuar'}
                </Button>
              </form>
            )}

            {step === 'create_password' && (
              <form onSubmit={handleCreatePassword} className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label className="font-medium">Nueva contraseña (mín. 6 caracteres) *</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      minLength={6}
                      className="h-10 w-full rounded border border-input bg-background pl-9 pr-9 text-sm focus:border-foreground focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-medium">Confirmar contraseña *</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      minLength={6}
                      className="h-10 w-full rounded border border-input bg-background pl-9 pr-3 text-sm focus:border-foreground focus:outline-none"
                    />
                  </div>
                </div>

                <Button type="submit" className="h-10 w-full" disabled={loading}>
                  {loading ? 'Guardando...' : 'Crear Contraseña e Ingresar'}
                </Button>

                <button
                  type="button"
                  onClick={() => setStep('identify')}
                  className="w-full text-center text-xs text-muted-foreground hover:text-foreground underline cursor-pointer"
                >
                  Cambiar usuario
                </button>
              </form>
            )}

            {step === 'enter_password' && (
              <form onSubmit={handlePasswordLogin} className="space-y-4 text-xs">
                <div className="rounded border border-border bg-secondary/50 px-3 py-2 font-mono text-xs">
                  Usuario: <strong>{identifier}</strong>
                </div>

                <div className="space-y-1">
                  <label className="font-medium">Contraseña *</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      className="h-10 w-full rounded border border-input bg-background pl-9 pr-9 text-sm focus:border-foreground focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button type="submit" className="h-10 w-full" disabled={loading}>
                  {loading ? 'Ingresando...' : 'Ingresar a Mi Rutina'}
                </Button>

                <div className="flex items-center justify-between pt-1 text-[11px] text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => setStep('identify')}
                    className="underline hover:text-foreground cursor-pointer"
                  >
                    Cambiar usuario
                  </button>
                  <span>¿Olvidaste tu clave? Pide reinicio en recepción</span>
                </div>
              </form>
            )}
          </div>
        ) : (
          /* Authenticated Client Workout Dashboard */
          <div className="space-y-5">
            {/* Greeting */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {currentGym?.commercial_name || BRANDING.appName} · Código {portal.client.access_code}
                </p>
                <h1 className="mt-0.5 text-2xl font-bold tracking-tight">
                  Hola, {portal.client.first_name}
                </h1>
              </div>
              {portal.fitness_profile && (
                <Badge variant="outline" className="self-start sm:self-auto">
                  Perfil: {portal.fitness_profile.detected_category.replace(/_/g, ' ')}
                </Badge>
              )}
            </div>

            {/* Prominent Daily Motivational Phrase Banner */}
            {portal.daily_phrase && (
              <div className="rounded-md border border-foreground/15 bg-foreground p-5 text-background shadow-xs">
                <div className="flex items-start gap-3">
                  <Quote className="mt-0.5 h-5 w-5 shrink-0 opacity-60" />
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] opacity-70">
                      Frase Motivadora del Día · {portal.daily_phrase.date}
                    </p>
                    <p className="mt-1 text-base font-semibold leading-snug sm:text-lg">
                      “{portal.daily_phrase.phrase}”
                    </p>
                    {portal.daily_phrase.author && (
                      <p className="mt-1 text-xs opacity-75">— {portal.daily_phrase.author}</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Client KPI Strip */}
            <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-md border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="p-4">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Suscripción
                </p>
                <p className="mt-1 text-sm font-semibold truncate">
                  {portal.membership?.plan_name || 'Sin plan'}
                </p>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  {portal.membership
                    ? portal.membership.days_remaining >= 0
                      ? `${portal.membership.days_remaining} días restantes`
                      : 'Vencida'
                    : '—'}
                </p>
              </div>
              <div className="p-4">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Entrenamientos (Mes)
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {portal.entries_this_month ?? 0}
                </p>
                <p className="text-[11px] text-muted-foreground">Asistencias</p>
              </div>
              <div className="p-4">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Último Peso
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {portal.latest_measurement?.weight_kg
                    ? `${portal.latest_measurement.weight_kg} kg`
                    : '—'}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {portal.latest_measurement?.measured_at || 'Sin evaluación'}
                </p>
              </div>
              <div className="p-4">
                <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Progreso de Hoy
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{progressPercent}%</p>
                <p className="text-[11px] text-muted-foreground">
                  {doneCount} / {dayExercises.length} ejercicios
                </p>
              </div>
            </div>

            {/* Active Rest Timer Banner — Sticky on Mobile */}
            {timerSeconds > 0 && (
              <div className="fixed inset-x-4 bottom-4 z-40 flex items-center justify-between rounded-md bg-foreground px-4 py-3 text-background shadow-2xl sm:static sm:inset-auto sm:shadow-none">
                <div className="flex min-w-0 items-center gap-2.5 text-xs">
                  <Timer className="h-4 w-4 shrink-0 animate-pulse" />
                  <span className="truncate">
                    Descanso: <strong>{timerLabel}</strong>
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-mono text-lg font-bold tabular-nums">{timerSeconds}s</span>
                  <button
                    type="button"
                    onClick={() => setTimerSeconds(0)}
                    className="rounded border border-background/30 px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                  >
                    Detener
                  </button>
                </div>
              </div>
            )}

            {/* Week Day Selector */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <CalendarDays className="h-4 w-4" />
                  {normalizeDay(selectedDay) === normalizeDay(todayDayName)
                    ? `Lo que te toca hacer HOY (${selectedDay})`
                    : `Rutina del ${selectedDay}`}
                </h2>
                {normalizeDay(selectedDay) !== normalizeDay(todayDayName) && (
                  <button
                    type="button"
                    onClick={() => setSelectedDay(todayDayName)}
                    className="text-xs font-medium underline cursor-pointer"
                  >
                    Volver a Hoy ({todayDayName})
                  </button>
                )}
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {WEEK_DAYS.map((d) => {
                  const isSelected = normalizeDay(selectedDay) === normalizeDay(d.key)
                  const isToday = normalizeDay(todayDayName) === normalizeDay(d.key)
                  const hasWork = daysWithExercises.has(normalizeDay(d.key))
                  return (
                    <button
                      key={d.key}
                      type="button"
                      onClick={() => setSelectedDay(d.key)}
                      className={`relative flex flex-col items-center justify-center rounded border py-2 text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-foreground bg-foreground font-semibold text-background'
                          : 'border-border bg-card text-foreground hover:bg-secondary'
                      }`}
                    >
                      <span>{d.short}</span>
                      {isToday && (
                        <span
                          className={`text-[9px] uppercase ${
                            isSelected ? 'text-background/75' : 'text-muted-foreground'
                          }`}
                        >
                          Hoy
                        </span>
                      )}
                      {hasWork && (
                        <span
                          className={`mt-1 h-1.5 w-1.5 rounded-full ${
                            isSelected ? 'bg-background' : 'bg-foreground'
                          }`}
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Exercises List for Selected Day */}
            {dayExercises.length === 0 ? (
              <div className="rounded-md border border-dashed border-border bg-card p-10 text-center">
                <Dumbbell className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
                <p className="text-sm font-semibold">Día de descanso o sin ejercicios asignados</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {(portal.routines ?? []).length === 0
                    ? 'Aún no tienes una rutina asignada. Solicítala a tu entrenador en recepción.'
                    : 'Selecciona otro día con punto indicador en la barra superior para ver tu rutina semanal.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {dayExercises.map((ex) => {
                  const isDone = completedIds.includes(ex.id)
                  const restSec = ex.rest_seconds || 60
                  return (
                    <div
                      key={ex.id}
                      className={`flex flex-col gap-3 rounded-md border bg-card p-4 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                        isDone ? 'border-foreground/30 opacity-70' : 'border-border'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleExerciseDone(ex.routineId, ex.id)}
                        className="flex flex-1 items-start gap-3 text-left cursor-pointer"
                      >
                        {isDone ? (
                          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-foreground" />
                        ) : (
                          <Circle className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                        )}
                        <div>
                          <p
                            className={`text-sm font-semibold ${
                              isDone ? 'line-through text-muted-foreground' : 'text-foreground'
                            }`}
                          >
                            {ex.exercise_name}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {ex.routineName}
                            {ex.notes ? ` · ${ex.notes}` : ''}
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-2 pl-8 sm:pl-0">
                        <Badge variant="default" className="tabular-nums">
                          {ex.sets} × {ex.reps}
                        </Badge>
                        <Badge variant="outline" className="tabular-nums">
                          {ex.weight_kg ? `${ex.weight_kg} kg` : 'Peso corporal'}
                        </Badge>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setTimerLabel(ex.exercise_name)
                            setTimerSeconds(restSec)
                          }}
                        >
                          <Timer className="h-3 w-3" />
                          {restSec}s
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
