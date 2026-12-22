import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  Delete,
  Quote,
  RotateCcw,
  ShieldX,
  UserCheck,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { BRANDING } from '@/lib/branding'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

interface KioskGym {
  id: string
  commercial_name: string
  logo_url: string | null
}

interface KioskResult {
  found: boolean
  access_granted: boolean
  denial_reason: string | null
  checked_in_at?: string
  entries_this_month?: number
  client?: {
    id: string
    access_code: string
    document_id: string
    first_name: string
    last_name: string
    phone: string | null
    email: string | null
    status: string
    registered_at: string
  }
  membership?: {
    plan_name: string
    plan_category: string
    start_date: string
    end_date: string
    status: string
    days_remaining: number
  } | null
  daily_phrase?: {
    phrase: string
    author: string | null
    date: string
  }
}

const AUTO_RESET_SECONDS = 12

export function KioskCheckInPage() {
  const { user, activeGym } = useAuth()
  const [gyms, setGyms] = useState<KioskGym[]>([])
  const [selectedGymId, setSelectedGymId] = useState<string>('')
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<KioskResult | null>(null)
  const [countdown, setCountdown] = useState(0)
  const [now, setNow] = useState(() => new Date())
  const inputRef = useRef<HTMLInputElement>(null)

  // Reloj en vivo
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  // Cargar gimnasios activos para el kiosco
  useEffect(() => {
    if (!supabase) return
    supabase.rpc('get_kiosk_gyms').then(({ data, error }) => {
      if (error || !data) return
      const list = data as KioskGym[]
      setGyms(list)
      const saved = window.localStorage.getItem('ensing-fit-kiosk-gym')
      const preferred =
        list.find((g) => g.id === activeGym?.id)?.id ??
        list.find((g) => g.id === saved)?.id ??
        list[0]?.id ??
        ''
      setSelectedGymId(preferred)
    })
  }, [activeGym?.id])

  // Auto-reset después de mostrar el resultado
  useEffect(() => {
    if (!result) return
    setCountdown(AUTO_RESET_SECONDS)
    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval)
          setResult(null)
          setCode('')
          setTimeout(() => inputRef.current?.focus(), 50)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(interval)
  }, [result])

  const handleSelectGym = (gymId: string) => {
    setSelectedGymId(gymId)
    window.localStorage.setItem('ensing-fit-kiosk-gym', gymId)
  }

  const handleReset = () => {
    setResult(null)
    setCode('')
    setCountdown(0)
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!supabase) {
      toast.error('Base de datos no conectada')
      return
    }
    if (!selectedGymId) {
      toast.error('No hay un gimnasio activo configurado')
      return
    }
    const cleanCode = code.trim().toUpperCase()
    if (!cleanCode) {
      toast.error('Ingresa tu código de acceso')
      return
    }

    setSubmitting(true)
    try {
      const { data, error } = await supabase.rpc('kiosk_check_in', {
        p_gym_id: selectedGymId,
        p_access_code: cleanCode,
      })
      if (error) {
        toast.error('Error al validar código', { description: error.message })
        return
      }
      setResult(data as KioskResult)
      setCode('')
    } finally {
      setSubmitting(false)
    }
  }

  const appendDigit = (digit: string) => {
    if (result) setResult(null)
    setCode((prev) => (prev.length < 12 ? prev + digit : prev))
    inputRef.current?.focus()
  }

  const backspace = () => {
    setCode((prev) => prev.slice(0, -1))
    inputRef.current?.focus()
  }

  const currentGym = gyms.find((g) => g.id === selectedGymId)
  const formattedTime = now.toLocaleTimeString('es-EC', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const formattedDate = now.toLocaleDateString('es-EC', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  })

  return (
    <div className="flex min-h-screen flex-col bg-[#09090b] text-zinc-100">
      {/* Top Bar */}
      <header className="border-b border-zinc-800 bg-[#09090b]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
          <div className="flex items-center gap-4">
            <img
              src={BRANDING.mainLogoUrl}
              alt={BRANDING.appName}
              className="h-9 w-auto max-w-[140px] object-contain"
            />
            <span className="hidden h-5 w-px bg-zinc-800 sm:block" />
            {gyms.length > 1 ? (
              <select
                value={selectedGymId}
                onChange={(e) => handleSelectGym(e.target.value)}
                className="h-8 rounded border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-medium text-white focus:border-white focus:outline-none"
              >
                {gyms.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.commercial_name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="hidden text-xs font-semibold uppercase tracking-wider text-zinc-300 sm:inline">
                {currentGym?.commercial_name || BRANDING.appName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold tabular-nums text-white">{formattedTime}</p>
              <p className="text-[11px] capitalize text-zinc-400">{formattedDate}</p>
            </div>
            <Link
              to={user ? '/' : '/login'}
              className="inline-flex h-9 items-center gap-1.5 rounded border border-zinc-800 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {user ? 'Panel' : 'Login'}
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-5 py-8">
        {!result ? (
          /* Check-In Keypad Card */
          <div className="w-full max-w-md rounded-md border border-zinc-800 bg-[#111113] p-7 shadow-2xl sm:p-9">
            <div className="mb-6 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded border border-zinc-800 bg-zinc-900">
                <UserCheck className="h-5 w-5 text-white" />
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-white">
                Pantalla de Registro
              </h1>
              <p className="mt-1 text-xs text-zinc-400">
                Ingresa tu código especial de cliente para registrar tu entrada.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <input
                  ref={inputRef}
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="CÓDIGO"
                  maxLength={12}
                  className="h-14 w-full rounded border border-zinc-700 bg-[#09090b] text-center font-mono text-2xl font-bold tracking-[0.35em] text-white placeholder:tracking-[0.2em] placeholder:text-zinc-600 focus:border-white focus:outline-none"
                />
              </div>

              {/* Touch Numeric Keypad */}
              <div className="grid grid-cols-3 gap-2">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    onClick={() => appendDigit(digit)}
                    className="h-12 rounded border border-zinc-800 bg-zinc-900/90 text-base font-semibold text-white transition-colors hover:bg-zinc-800 active:bg-white active:text-black cursor-pointer"
                  >
                    {digit}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setCode('')}
                  className="h-12 rounded border border-zinc-800 bg-zinc-950 text-xs font-medium uppercase tracking-wider text-zinc-400 hover:bg-zinc-900 hover:text-white cursor-pointer"
                >
                  Limpiar
                </button>
                <button
                  type="button"
                  onClick={() => appendDigit('0')}
                  className="h-12 rounded border border-zinc-800 bg-zinc-900/90 text-base font-semibold text-white transition-colors hover:bg-zinc-800 active:bg-white active:text-black cursor-pointer"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={backspace}
                  aria-label="Borrar dígito"
                  className="flex h-12 items-center justify-center rounded border border-zinc-800 bg-zinc-950 text-zinc-400 hover:bg-zinc-900 hover:text-white cursor-pointer"
                >
                  <Delete className="h-4 w-4" />
                </button>
              </div>

              <button
                type="submit"
                disabled={submitting || !code.trim()}
                className="h-12 w-full rounded bg-white text-xs font-bold uppercase tracking-[0.18em] text-[#09090b] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                {submitting ? 'Verificando...' : 'Marcar Registro'}
              </button>
            </form>
          </div>
        ) : (
          /* Member Data + Daily Phrase Result Screen */
          <div className="w-full max-w-3xl overflow-hidden rounded-md border border-zinc-800 bg-[#111113] shadow-2xl">
            {/* Access Status Banner */}
            <div
              className={`flex flex-wrap items-center justify-between gap-3 border-b px-6 py-5 ${
                result.access_granted
                  ? 'border-zinc-800 bg-white text-[#09090b]'
                  : 'border-red-900/60 bg-red-950/70 text-white'
              }`}
            >
              <div className="flex items-center gap-3">
                {result.access_granted ? (
                  <CheckCircle2 className="h-7 w-7 shrink-0" />
                ) : (
                  <ShieldX className="h-7 w-7 shrink-0 text-red-400" />
                )}
                <div>
                  <h2 className="text-lg font-bold tracking-tight uppercase">
                    {result.access_granted ? 'Acceso Autorizado' : 'Acceso Denegado'}
                  </h2>
                  <p
                    className={`text-xs ${
                      result.access_granted ? 'text-zinc-600' : 'text-red-200'
                    }`}
                  >
                    {result.access_granted
                      ? `Entrada registrada · ${formatDateTime(result.checked_in_at)}`
                      : result.denial_reason || 'No autorizado'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span
                  className={`text-xs font-medium tabular-nums ${
                    result.access_granted ? 'text-zinc-600' : 'text-red-200'
                  }`}
                >
                  Reiniciando en {countdown}s
                </span>
                <Button
                  size="sm"
                  variant={result.access_granted ? 'default' : 'outline'}
                  onClick={handleReset}
                  className={
                    result.access_granted
                      ? 'bg-[#09090b] text-white hover:bg-zinc-800'
                      : 'border-zinc-600 bg-transparent text-white hover:bg-white/10'
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Nuevo Registro
                </Button>
              </div>
            </div>

            <div className="space-y-6 p-6 sm:p-8">
              {/* Client Details */}
              {result.found && result.client ? (
                <div className="grid gap-6 md:grid-cols-2">
                  {/* Personal Info */}
                  <div className="space-y-3 rounded border border-zinc-800 bg-[#09090b] p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                          Datos del Cliente
                        </p>
                        <h3 className="mt-1 text-xl font-semibold text-white">
                          {result.client.first_name} {result.client.last_name}
                        </h3>
                      </div>
                      <Badge
                        variant={result.client.status === 'ACTIVO' ? 'default' : 'destructive'}
                        className={
                          result.client.status === 'ACTIVO'
                            ? 'bg-white text-black'
                            : undefined
                        }
                      >
                        {result.client.status}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-2 gap-3 border-t border-zinc-800 pt-3 text-xs">
                      <div>
                        <span className="text-zinc-500">Código Especial</span>
                        <p className="mt-0.5 font-mono text-sm font-bold text-white">
                          {result.client.access_code}
                        </p>
                      </div>
                      <div>
                        <span className="text-zinc-500">Identificación</span>
                        <p className="mt-0.5 font-mono text-zinc-200">
                          {result.client.document_id}
                        </p>
                      </div>
                      <div>
                        <span className="text-zinc-500">Teléfono</span>
                        <p className="mt-0.5 text-zinc-200">{result.client.phone || '—'}</p>
                      </div>
                      <div>
                        <span className="text-zinc-500">Visitas este mes</span>
                        <p className="mt-0.5 font-semibold tabular-nums text-white">
                          {result.entries_this_month ?? 0} ingreso(s)
                        </p>
                      </div>
                      {result.client.email && (
                        <div className="col-span-2">
                          <span className="text-zinc-500">Correo electrónico</span>
                          <p className="mt-0.5 truncate text-zinc-200">{result.client.email}</p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Membership Info */}
                  <div className="space-y-3 rounded border border-zinc-800 bg-[#09090b] p-5">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                      Estado de Membresía
                    </p>
                    {result.membership ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-lg font-semibold text-white">
                            {result.membership.plan_name}
                          </h3>
                          <Badge variant="outline" className="border-zinc-700 text-zinc-200">
                            {result.membership.status}
                          </Badge>
                        </div>

                        <div className="grid grid-cols-2 gap-3 border-t border-zinc-800 pt-3 text-xs">
                          <div>
                            <span className="text-zinc-500">Inicio</span>
                            <p className="mt-0.5 tabular-nums text-zinc-200">
                              {result.membership.start_date}
                            </p>
                          </div>
                          <div>
                            <span className="text-zinc-500">Vencimiento</span>
                            <p className="mt-0.5 tabular-nums text-zinc-200">
                              {result.membership.end_date}
                            </p>
                          </div>
                          <div className="col-span-2 rounded border border-zinc-800 bg-zinc-900/70 p-3">
                            <span className="text-zinc-400">Días restantes</span>
                            <p
                              className={`mt-0.5 text-2xl font-bold tabular-nums ${
                                result.membership.days_remaining < 0
                                  ? 'text-red-400'
                                  : result.membership.days_remaining <= 5
                                    ? 'text-amber-300'
                                    : 'text-white'
                              }`}
                            >
                              {result.membership.days_remaining >= 0
                                ? `${result.membership.days_remaining} día(s)`
                                : `Vencida hace ${Math.abs(result.membership.days_remaining)} día(s)`}
                            </p>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="py-6 text-xs text-zinc-400">
                        Este cliente no tiene una membresía activa registrada. Acércate a recepción
                        para activar un plan.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded border border-zinc-800 bg-[#09090b] p-6 text-center text-sm text-zinc-300">
                  {result.denial_reason || 'Código no encontrado en el sistema.'}
                </div>
              )}

              {/* Daily Phrase Card */}
              {result.daily_phrase && (
                <div className="rounded border border-zinc-700 bg-zinc-950 p-6">
                  <div className="flex items-start gap-3">
                    <Quote className="mt-0.5 h-5 w-5 shrink-0 text-zinc-500" />
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                        Frase del Día · {result.daily_phrase.date}
                      </p>
                      <p className="text-base font-medium leading-relaxed text-white sm:text-lg">
                        “{result.daily_phrase.phrase}”
                      </p>
                      {result.daily_phrase.author && (
                        <p className="text-xs text-zinc-400">— {result.daily_phrase.author}</p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
