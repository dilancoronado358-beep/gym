import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarClock,
  Camera,
  CheckCircle2,
  Delete,
  KeyRound,
  LogIn,
  LogOut,
  Quote,
  RotateCcw,
  ScanFace,
  ShieldX,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { BRANDING } from '@/lib/branding'
import {
  averageDescriptors,
  ensureFaceModelsLoaded,
  extractFaceDescriptorFromVideo,
} from '@/lib/faceRecognition'
import {
  enqueueOfflineKioskEvent,
  evaluateOfflineCodeCheckIn,
  evaluateOfflineFaceCheckIn,
  getOfflineQueueCount,
  loadKioskSnapshot,
  refreshKioskSnapshotFromCloud,
  sendHubFaceEnrollCancel,
  subscribeLocalHubEvents,
  syncOfflineQueueToSupabase,
} from '@/lib/offlineHub'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

interface KioskGym {
  id: string
  commercial_name: string
  logo_url: string | null
}

interface PendingEnrollment {
  request_id: string
  client_id: string
  client_name: string
  document_id: string
  access_code: string
  created_at: string
}

interface KioskResult {
  found: boolean
  access_granted: boolean
  direction?: 'ENTRADA' | 'SALIDA'
  method?: string
  match_confidence?: number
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
  } | null
}

const AUTO_RESET_SECONDS = 12

export function KioskCheckInPage() {
  const { user, activeGym } = useAuth()
  const [searchParams] = useSearchParams()
  const urlOrgId = searchParams.get('org')
  const [gyms, setGyms] = useState<KioskGym[]>([])
  const [selectedGymId, setSelectedGymId] = useState<string>('')
  const [mode, setMode] = useState<'code' | 'face'>('code')
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<KioskResult | null>(null)
  const [countdown, setCountdown] = useState(0)
  const [now, setNow] = useState(() => new Date())

  // Remote facial enrollment triggered from Control Principal
  const [pendingEnrollment, setPendingEnrollment] = useState<PendingEnrollment | null>(null)
  const [enrollmentSamples, setEnrollmentSamples] = useState<number[][]>([])
  const [enrollingBusy, setEnrollingBusy] = useState(false)

  // Camera & Face AI states
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [modelsReady, setModelsReady] = useState(false)
  const [faceStatusMsg, setFaceStatusMsg] = useState('Alinea tu rostro dentro del óvalo')
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const [pendingSyncCount, setPendingSyncCount] = useState(0)
  const [clientDebtAlert, setClientDebtAlert] = useState<{
    pending_balance: number
    open_count: number
    overdue_count: number
  } | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const cameraNeeded = Boolean(pendingEnrollment) || (mode === 'face' && !result)

  // Live clock + precarga silenciosa de modelos faciales al abrir la tablet
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    ensureFaceModelsLoaded()
      .then(() => setModelsReady(true))
      .catch(() => {})
    return () => clearInterval(id)
  }, [])

  // Load active gyms for kiosk (with offline fallback)
  useEffect(() => {
    const saved = window.localStorage.getItem('ensing-fit-kiosk-gym')
    const fallbackGymId = urlOrgId || activeGym?.id || saved || ''

    if (!supabase || !navigator.onLine) {
      if (fallbackGymId) {
        setSelectedGymId(fallbackGymId)
        loadKioskSnapshot(fallbackGymId).then((snap) => {
          if (snap) {
            setGyms([{ id: snap.gym_id, commercial_name: snap.gym_name, logo_url: snap.logo_url }])
          }
        })
      }
      return
    }

    supabase.rpc('get_kiosk_gyms').then(({ data, error }) => {
      if (error || !data) {
        if (fallbackGymId) setSelectedGymId(fallbackGymId)
        return
      }
      const list = data as KioskGym[]
      setGyms(list)
      const preferred =
        list.find((g) => g.id === urlOrgId)?.id ??
        list.find((g) => g.id === activeGym?.id)?.id ??
        list.find((g) => g.id === saved)?.id ??
        list[0]?.id ??
        ''
      setSelectedGymId(preferred)
      if (preferred) window.localStorage.setItem('ensing-fit-kiosk-gym', preferred)
    })
  }, [activeGym?.id, urlOrgId])

  // Online/Offline detection + Caché de snapshot facial + Auto-sync de cola pendiente
  useEffect(() => {
    const onOnline = () => setIsOnline(true)
    const onOffline = () => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  useEffect(() => {
    if (!selectedGymId) return
    setPendingSyncCount(getOfflineQueueCount(selectedGymId))

    const runSync = async () => {
      if (!navigator.onLine) return
      const res = await syncOfflineQueueToSupabase(selectedGymId)
      setPendingSyncCount(getOfflineQueueCount(selectedGymId))
      if (res.synced > 0) {
        toast.success(`${res.synced} registro(s) offline sincronizados con la nube`)
      }
      await refreshKioskSnapshotFromCloud(selectedGymId)
    }

    runSync()
    const syncTimer = setInterval(runSync, 5 * 60 * 1000)
    return () => clearInterval(syncTimer)
  }, [selectedGymId, isOnline])

  // Poll + Realtime listener for remote facial enrollment requests from Control Principal
  const checkPendingEnrollment = useCallback(async () => {
    if (!supabase || !selectedGymId) return
    const { data, error } = await supabase.rpc('get_pending_kiosk_enrollment', {
      p_gym_id: selectedGymId,
    })
    if (error) return
    if (data) {
      setPendingEnrollment((prev) => {
        if (prev?.request_id === data.request_id) return prev
        setEnrollmentSamples([])
        setResult(null)
        return data as PendingEnrollment
      })
    } else {
      setPendingEnrollment(null)
    }
  }, [selectedGymId])

  useEffect(() => {
    if (!selectedGymId) return

    // 1. Escuchar comandos remotos del Hub Local LAN (funciona SIN internet)
    const unsubHub = subscribeLocalHubEvents(selectedGymId, {
      onFaceEnrollRequest: (enrollment) => {
        if (enrollment?.client_id) {
          setPendingEnrollment(enrollment as PendingEnrollment)
          setEnrollmentSamples([])
          setResult(null)
        }
      },
      onFaceEnrollCancel: () => {
        setPendingEnrollment(null)
        setEnrollmentSamples([])
      },
    })

    if (!supabase) return unsubHub

    checkPendingEnrollment()
    const pollId = setInterval(() => {
      if (navigator.onLine) checkPendingEnrollment()
    }, 3000)
    const channel = supabase
      .channel(`kiosk-enroll-${selectedGymId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'kiosk_enrollment_requests',
          filter: `gym_id=eq.${selectedGymId}`,
        },
        () => {
          checkPendingEnrollment()
        },
      )
      .subscribe()

    return () => {
      unsubHub()
      clearInterval(pollId)
      supabase?.removeChannel(channel)
    }
  }, [selectedGymId, checkPendingEnrollment])

  // Camera lifecycle + Neural network model loading
  useEffect(() => {
    if (!cameraNeeded) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
      setCameraReady(false)
      setCameraError(null)
      return
    }

    let cancelled = false

    const startCamera = async () => {
      setCameraError(null)
      setCameraReady(false)
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play()
        }
        setCameraReady(true)

        await ensureFaceModelsLoaded()
        if (!cancelled) setModelsReady(true)
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            err instanceof Error
              ? `No se pudo acceder a la cámara: ${err.message}`
              : 'Permiso de cámara denegado o cámara no disponible.',
          )
        }
      }
    }

    startCamera()

    return () => {
      cancelled = true
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
    }
  }, [cameraNeeded])

  // Consultar si el cliente tiene saldo pendiente en Cuentas por Cobrar al mostrar resultado
  useEffect(() => {
    setClientDebtAlert(null)
    if (!supabase || !navigator.onLine || !selectedGymId || !result?.found || !result?.client?.id) {
      return
    }
    supabase
      .rpc('get_client_pending_balance', {
        p_gym_id: selectedGymId,
        p_client_id: result.client.id,
      })
      .then(({ data }) => {
        if (data && Number(data.pending_balance) > 0) {
          setClientDebtAlert({
            pending_balance: Number(data.pending_balance),
            open_count: Number(data.open_count || 0),
            overdue_count: Number(data.overdue_count || 0),
          })
        }
      })
  }, [result, selectedGymId])

  // Auto-reset result screen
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

  // Code Check-In / Check-Out
  const handleCodeSubmit = async (
    e?: React.FormEvent,
    direction: 'ENTRADA' | 'SALIDA' = 'ENTRADA',
  ) => {
    e?.preventDefault()
    if (!selectedGymId) return toast.error('No hay un gimnasio activo configurado')
    const cleanCode = code.trim().toUpperCase()
    if (!cleanCode) return toast.error('Ingresa tu código de acceso')

    setSubmitting(true)
    try {
      if (supabase && navigator.onLine) {
        try {
          const { data, error } = await supabase.rpc('kiosk_check_in', {
            p_gym_id: selectedGymId,
            p_access_code: cleanCode,
            p_direction: direction,
          })
          if (!error && data) {
            setResult(data as KioskResult)
            setCode('')
            return
          }
        } catch {
          // fallback offline abajo
        }
      }

      // Validación Offline contra caché local / Hub LAN
      const snapshot = await loadKioskSnapshot(selectedGymId)
      if (!snapshot) {
        toast.error('Sin internet y sin caché local sincronizada para esta organización')
        return
      }
      const offlineResult = evaluateOfflineCodeCheckIn(snapshot, cleanCode, direction)
      await enqueueOfflineKioskEvent(selectedGymId, {
        type: 'CODE_CHECKIN',
        access_code: cleanCode,
        direction,
      })
      setPendingSyncCount(getOfflineQueueCount(selectedGymId))
      setResult(offlineResult as KioskResult)
      setCode('')
    } finally {
      setSubmitting(false)
    }
  }

  // Facial Check-In / Check-Out (Online + Offline 128D local matching)
  const handleFaceCheckIn = async (direction: 'ENTRADA' | 'SALIDA') => {
    if (!selectedGymId || !videoRef.current) return
    if (!cameraReady || !modelsReady) {
      toast.error('Espera un segundo mientras se inicia la cámara y el motor facial')
      return
    }

    setSubmitting(true)
    setFaceStatusMsg('Analizando rostro...')
    try {
      const descriptor = await extractFaceDescriptorFromVideo(videoRef.current)
      if (!descriptor) {
        setFaceStatusMsg('No se detectó un rostro claro. Mira directo a la cámara.')
        toast.error('No se detectó ningún rostro. Acércate e ilumina bien tu cara.')
        return
      }

      if (supabase && navigator.onLine) {
        try {
          const { data, error } = await supabase.rpc('kiosk_face_check_in', {
            p_gym_id: selectedGymId,
            p_descriptor: descriptor,
            p_direction: direction,
          })
          if (!error && data) {
            setFaceStatusMsg('Alinea tu rostro dentro del óvalo')
            setResult(data as KioskResult)
            return
          }
        } catch {
          // fallback offline abajo
        }
      }

      // Reconocimiento facial 128D 100% OFFLINE contra caché local / Hub LAN
      const snapshot = await loadKioskSnapshot(selectedGymId)
      if (!snapshot) {
        toast.error('Sin internet y sin caché facial descargada')
        return
      }
      const offlineResult = evaluateOfflineFaceCheckIn(snapshot, descriptor, direction)
      await enqueueOfflineKioskEvent(selectedGymId, {
        type: 'FACE_CHECKIN',
        descriptor,
        direction,
      })
      setPendingSyncCount(getOfflineQueueCount(selectedGymId))
      setFaceStatusMsg('Alinea tu rostro dentro del óvalo')
      setResult(offlineResult as KioskResult)
    } finally {
      setSubmitting(false)
    }
  }

  // Capture & Save Facial Enrollment in 1 fast tap (Online + Offline queue)
  const handleCaptureEnrollmentSample = async () => {
    if (!pendingEnrollment || !videoRef.current) return
    if (!cameraReady || !modelsReady) {
      toast.error('Esperando que la cámara esté lista...')
      return
    }

    setEnrollingBusy(true)
    try {
      const sample1 = await extractFaceDescriptorFromVideo(videoRef.current)
      if (!sample1) {
        toast.error('Rostro no detectado. Mira de frente a la cámara.')
        return
      }
      setEnrollmentSamples([sample1])

      const sample2 = await extractFaceDescriptorFromVideo(videoRef.current)
      const samples = sample2 ? [sample1, sample2] : [sample1]
      setEnrollmentSamples(samples)

      const avgVector = averageDescriptors(samples)
      let savedOnline = false

      if (supabase && navigator.onLine && !pendingEnrollment.request_id.startsWith('lan-')) {
        try {
          const { error } = await supabase.rpc('complete_kiosk_face_enrollment', {
            p_request_id: pendingEnrollment.request_id,
            p_descriptor: avgVector,
          })
          if (!error) savedOnline = true
        } catch {
          // fallback offline
        }
      }

      if (!savedOnline && selectedGymId) {
        await enqueueOfflineKioskEvent(selectedGymId, {
          type: 'FACE_ENROLL',
          client_id: pendingEnrollment.client_id,
          request_id: pendingEnrollment.request_id,
          descriptor: avgVector,
        })
        setPendingSyncCount(getOfflineQueueCount(selectedGymId))
      }

      toast.success(
        savedOnline
          ? `Rostro registrado exitosamente para ${pendingEnrollment.client_name}`
          : `Rostro guardado en Modo Offline para ${pendingEnrollment.client_name} (se sincronizará al volver internet)`,
      )
      setPendingEnrollment(null)
      setEnrollmentSamples([])
    } finally {
      setEnrollingBusy(false)
    }
  }

  const handleCancelEnrollment = async () => {
    if (!pendingEnrollment) return
    if (selectedGymId) {
      await sendHubFaceEnrollCancel(selectedGymId)
    }
    if (supabase && navigator.onLine && !pendingEnrollment.request_id.startsWith('lan-')) {
      await supabase.rpc('cancel_kiosk_enrollment', {
        p_request_id: pendingEnrollment.request_id,
      })
    }
    setPendingEnrollment(null)
    setEnrollmentSamples([])
    toast.info('Registro facial cancelado')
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
            {(!isOnline || pendingSyncCount > 0) && (
              <span className="inline-flex items-center gap-1.5 rounded border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                <WifiOff className="h-3 w-3" />
                {!isOnline ? 'Modo Offline Local' : `${pendingSyncCount} por sincronizar`}
              </span>
            )}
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
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 py-5 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-8">
        {/* AUTOMATIC REMOTE FACIAL ENROLLMENT MODE (Triggered from Control Principal) */}
        {pendingEnrollment ? (
          <div className="w-full max-w-xl overflow-hidden rounded-md border border-zinc-700 bg-[#111113] shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 bg-white px-6 py-4 text-[#09090b]">
              <div className="flex items-center gap-3">
                <ScanFace className="h-6 w-6" />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-600">
                    Registro Facial Solicitado desde Recepción
                  </p>
                  <h2 className="text-base font-bold">{pendingEnrollment.client_name}</h2>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelEnrollment}
                className="rounded border border-zinc-300 p-1.5 text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                title="Cancelar registro facial"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-5 p-6">
              <p className="text-center text-xs text-zinc-400">
                Mira de frente a la cámara y pulsa el botón para registrar tu rostro al instante.
              </p>

              {/* Camera Viewport */}
              <div className="relative mx-auto aspect-[4/3] w-full max-w-md overflow-hidden rounded-md border border-zinc-700 bg-black">
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className="h-full w-full -scale-x-100 object-cover"
                />
                {/* Oval Face Guide */}
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-56 w-44 rounded-full border-2 border-dashed border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
                </div>
                {cameraError && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-4 text-center text-xs text-red-400">
                    {cameraError}
                  </div>
                )}
              </div>

              {/* Progress Steps */}
              <div className="flex items-center justify-center gap-2">
                {[1, 2].map((step) => (
                  <div
                    key={step}
                    className={`h-2 w-20 rounded-full transition-colors ${
                      enrollmentSamples.length >= step ? 'bg-white' : 'bg-zinc-800'
                    }`}
                  />
                ))}
              </div>

              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={handleCancelEnrollment}
                  className="h-12 flex-1 rounded border border-zinc-700 bg-zinc-900 text-xs font-semibold uppercase tracking-wider text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={enrollingBusy || !cameraReady || !modelsReady}
                  onClick={handleCaptureEnrollmentSample}
                  className="inline-flex h-12 flex-[2] items-center justify-center gap-2 rounded bg-white text-xs font-bold uppercase tracking-[0.14em] text-[#09090b] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  <Camera className="h-4 w-4" />
                  {!cameraReady || !modelsReady
                    ? 'Iniciando cámara...'
                    : enrollingBusy
                      ? 'Registrando rostro...'
                      : 'Capturar y Registrar Rostro'}
                </button>
              </div>
            </div>
          </div>
        ) : !result ? (
          /* NORMAL CHECK-IN CARD: CODE OR FACIAL */
          <div className="w-full max-w-md rounded-md border border-zinc-800 bg-[#111113] p-7 shadow-2xl sm:p-8">
            <div className="mb-5 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded border border-zinc-800 bg-zinc-900">
                {mode === 'code' ? (
                  <UserCheck className="h-5 w-5 text-white" />
                ) : (
                  <ScanFace className="h-5 w-5 text-white" />
                )}
              </div>
              <h1 className="text-xl font-semibold tracking-tight text-white">
                Pantalla de Registro
              </h1>
              <p className="mt-1 text-xs text-zinc-400">
                Marca tu entrada o salida con tu código o reconocimiento facial.
              </p>
            </div>

            {/* Mode Switcher: Código vs Reconocimiento Facial */}
            <div className="mb-6 grid grid-cols-2 gap-1.5 rounded border border-zinc-800 bg-[#09090b] p-1">
              <button
                type="button"
                onClick={() => setMode('code')}
                className={`inline-flex h-9 items-center justify-center gap-2 rounded text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'code'
                    ? 'bg-white text-[#09090b]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Con Código
              </button>
              <button
                type="button"
                onClick={() => setMode('face')}
                className={`inline-flex h-9 items-center justify-center gap-2 rounded text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'face'
                    ? 'bg-white text-[#09090b]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <ScanFace className="h-3.5 w-3.5" />
                Con Facial
              </button>
            </div>

            {mode === 'code' ? (
              <form onSubmit={(e) => handleCodeSubmit(e, 'ENTRADA')} className="space-y-5">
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

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="submit"
                    disabled={submitting || !code.trim()}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded bg-white text-xs font-bold uppercase tracking-[0.14em] text-[#09090b] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    <LogIn className="h-4 w-4" />
                    {submitting ? '...' : 'Entrada'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting || !code.trim()}
                    onClick={() => handleCodeSubmit(undefined, 'SALIDA')}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded border border-zinc-600 bg-zinc-900 text-xs font-bold uppercase tracking-[0.14em] text-white transition-colors hover:border-white hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    {submitting ? '...' : 'Salida'}
                  </button>
                </div>
              </form>
            ) : (
              /* FACIAL RECOGNITION CHECK-IN VIEW */
              <div className="space-y-4">
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-md border border-zinc-700 bg-black">
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className="h-full w-full -scale-x-100 object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-48 w-36 rounded-full border-2 border-dashed border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
                  </div>
                  {cameraError && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-4 text-center text-xs text-red-400">
                      {cameraError}
                    </div>
                  )}
                </div>

                <p className="text-center text-xs text-zinc-400">
                  {!cameraReady || !modelsReady
                    ? 'Cargando cámara y reconocimiento facial...'
                    : faceStatusMsg}
                </p>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={submitting || !cameraReady || !modelsReady}
                    onClick={() => handleFaceCheckIn('ENTRADA')}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded bg-white text-xs font-bold uppercase tracking-[0.14em] text-[#09090b] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    <LogIn className="h-4 w-4" />
                    {submitting ? '...' : 'Entrada'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting || !cameraReady || !modelsReady}
                    onClick={() => handleFaceCheckIn('SALIDA')}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded border border-zinc-600 bg-zinc-900 text-xs font-bold uppercase tracking-[0.14em] text-white transition-colors hover:border-white hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    {submitting ? '...' : 'Salida'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Member Data + Remaining Days + Conditional Daily Phrase Result Screen */
          <div className="w-full max-w-3xl overflow-hidden rounded-md border border-zinc-800 bg-[#111113] shadow-2xl">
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
                    {result.access_granted
                      ? result.direction === 'SALIDA'
                        ? 'Salida Registrada'
                        : 'Entrada Autorizada'
                      : 'Acceso Denegado'}
                  </h2>
                  <p
                    className={`text-xs ${
                      result.access_granted ? 'text-zinc-600' : 'text-red-200'
                    }`}
                  >
                    {result.access_granted
                      ? `${result.direction === 'SALIDA' ? 'Salida' : 'Entrada'} ${result.method === 'FACIAL' ? 'por reconocimiento facial' : 'por código'} · ${formatDateTime(result.checked_in_at)}`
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
              {/* Prominent Subscription Days Remaining Strip */}
              {result.found && result.membership && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-zinc-700 bg-zinc-900/90 px-5 py-4">
                  <div className="flex items-center gap-3">
                    <CalendarClock className="h-5 w-5 text-zinc-300" />
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        Suscripción: {result.membership.plan_name}
                      </p>
                      <p className="text-xs text-zinc-400">
                        Vence el {result.membership.end_date}
                      </p>
                    </div>
                  </div>
                  <p
                    className={`text-2xl font-bold tabular-nums ${
                      result.membership.days_remaining < 0
                        ? 'text-red-400'
                        : result.membership.days_remaining <= 5
                          ? 'text-amber-300'
                          : 'text-white'
                    }`}
                  >
                    {result.membership.days_remaining >= 0
                      ? `${result.membership.days_remaining} día(s) restantes`
                      : `Vencida (${Math.abs(result.membership.days_remaining)} d)`}
                  </p>
                </div>
              )}

              {/* Alerta de Saldo Pendiente (Cuentas por Cobrar) */}
              {result.found && clientDebtAlert && clientDebtAlert.pending_balance > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-500/60 bg-amber-500/15 px-5 py-3.5 text-amber-200">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      Saldo Pendiente en Recepción
                    </p>
                    <p className="text-xs text-amber-100/90">
                      Tienes {clientDebtAlert.open_count} cuenta(s) abierta(s)
                      {clientDebtAlert.overdue_count > 0
                        ? ` (${clientDebtAlert.overdue_count} vencida/s)`
                        : ''}
                      . Acércate a recepción para abonar.
                    </p>
                  </div>
                  <p className="font-mono text-2xl font-bold tabular-nums text-amber-300">
                    ${clientDebtAlert.pending_balance.toFixed(2)}
                  </p>
                </div>
              )}

              {/* Client Details */}
              {result.found && result.client ? (
                <div className="grid gap-6 md:grid-cols-2">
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
                          result.client.status === 'ACTIVO' ? 'bg-white text-black' : undefined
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
                        </div>
                      </>
                    ) : (
                      <p className="py-6 text-xs text-zinc-400">
                        Este cliente no tiene una membresía activa registrada.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded border border-zinc-800 bg-[#09090b] p-6 text-center text-sm text-zinc-300">
                  {result.denial_reason || 'No reconocido en el sistema.'}
                </div>
              )}

              {/* Daily Phrase Card — SOLO cuando marca entrada autorizada o salida */}
              {result.access_granted && result.daily_phrase && (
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
