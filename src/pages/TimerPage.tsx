import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Volume2,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { BRANDING } from '@/lib/branding'
import {
  fetchHubTimerConfig,
  saveLocalTimerConfig,
  subscribeLocalHubEvents,
} from '@/lib/offlineHub'
import { supabase } from '@/lib/supabase'
import {
  playCountdownTick,
  playFinishSound,
  playRestStartSound,
  playWorkStartSound,
  unlockTimerAudio,
  type SoundProfile,
} from '@/lib/timerAudio'

type Phase = 'IDLE' | 'PREP' | 'WORK' | 'REST' | 'FINISHED'

interface OrgTimerConfig {
  gym_id: string | null
  gym_name: string
  logo_url: string | null
  title: string
  work_seconds: number
  rest_seconds: number
  prep_seconds: number
  rounds: number
  sound_profile: SoundProfile
  sound_enabled: boolean
  volume: number
  exercises: string[]
}

const DEFAULT_CONFIG: OrgTimerConfig = {
  gym_id: null,
  gym_name: 'ENSING FIT',
  logo_url: null,
  title: 'TEMPORIZADOR DE ENTRENAMIENTO',
  work_seconds: 40,
  rest_seconds: 20,
  prep_seconds: 5,
  rounds: 8,
  sound_profile: 'bell',
  sound_enabled: true,
  volume: 0.9,
  exercises: [],
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function TimerPage() {
  const { user, activeGym } = useAuth()
  const [searchParams] = useSearchParams()
  const orgParam = searchParams.get('org')
  const targetGymId = orgParam || activeGym?.id || null

  const [config, setConfig] = useState<OrgTimerConfig>(DEFAULT_CONFIG)
  const [loadingConfig, setLoadingConfig] = useState(true)
  const [muted, setMuted] = useState(false)

  // Runtime state
  const [phase, setPhase] = useState<Phase>('IDLE')
  const [currentRound, setCurrentRound] = useState(1)
  const [timeLeft, setTimeLeft] = useState(DEFAULT_CONFIG.work_seconds)
  const [running, setRunning] = useState(false)
  const [syncedNotice, setSyncedNotice] = useState<string | null>(null)
  const [audioUnlocked, setAudioUnlocked] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const runningRef = useRef(running)
  runningRef.current = running
  const lastCommandIdRef = useRef<number>(0)
  const initialLoadedRef = useRef(false)
  const remoteHandlerRef = useRef<(cmd: string, cmdId: number) => void>(() => {})

  const showToastNotice = useCallback((msg: string) => {
    setSyncedNotice(msg)
    setTimeout(() => setSyncedNotice((cur) => (cur === msg ? null : cur)), 3000)
  }, [])

  const applyLoadedConfig = useCallback((raw: any, showNotice = false) => {
    const parsed: OrgTimerConfig = {
      gym_id: raw?.gym_id ?? null,
      gym_name: raw?.gym_name || 'ENSING FIT',
      logo_url: raw?.logo_url ?? null,
      title: raw?.title || 'TEMPORIZADOR DE ENTRENAMIENTO',
      work_seconds: Math.max(5, Number(raw?.work_seconds ?? 40)),
      rest_seconds: Math.max(0, Number(raw?.rest_seconds ?? 20)),
      prep_seconds: Math.max(0, Number(raw?.prep_seconds ?? 5)),
      rounds: Math.max(1, Math.min(99, Number(raw?.rounds ?? 8))),
      sound_profile: (['bell', 'buzzer', 'beep'].includes(raw?.sound_profile)
        ? raw.sound_profile
        : 'bell') as SoundProfile,
      sound_enabled: raw?.sound_enabled !== false,
      volume: Math.max(0, Math.min(1, Number(raw?.volume ?? 0.9))),
      exercises: Array.isArray(raw?.exercises) ? raw.exercises.map(String) : [],
    }
    setConfig(parsed)
    setMuted(!parsed.sound_enabled)
    const remoteCmdId = Number(raw?.remote_command_id ?? 0)
    const remoteCmd = String(raw?.remote_command ?? 'IDLE').toUpperCase()

    if (!initialLoadedRef.current) {
      // Al abrir la pantalla por primera vez, ignorar comandos viejos anteriores
      lastCommandIdRef.current = remoteCmdId
      initialLoadedRef.current = true
      setPhase('IDLE')
      setCurrentRound(1)
      setTimeLeft(parsed.work_seconds)
    } else if (remoteCmdId > lastCommandIdRef.current && remoteCmd !== 'IDLE') {
      remoteHandlerRef.current(remoteCmd, remoteCmdId)
    } else if (!runningRef.current) {
      setPhase('IDLE')
      setCurrentRound(1)
      setTimeLeft(parsed.work_seconds)
    }

    if (showNotice) {
      showToastNotice('Configuración actualizada')
    }
  }, [showToastNotice])

  const fetchConfig = useCallback(
    async (showNotice = false) => {
      let loadedFromCloud = false
      if (supabase && navigator.onLine) {
        try {
          const { data, error } = await supabase.rpc('get_public_gym_timer_config', {
            p_gym_id: targetGymId,
          })
          if (!error && data) {
            loadedFromCloud = true
            applyLoadedConfig(data, showNotice)
            if (data.gym_id) {
              saveLocalTimerConfig(data.gym_id, data)
            }
          }
        } catch {
          // fallback to Local Hub / localStorage below
        }
      }

      if (!loadedFromCloud && targetGymId) {
        const localCfg = await fetchHubTimerConfig(targetGymId)
        if (localCfg) {
          applyLoadedConfig(localCfg, showNotice)
        }
      }

      setLoadingConfig(false)
    },
    [targetGymId, applyLoadedConfig],
  )

  useEffect(() => {
    setLoadingConfig(true)
    fetchConfig(false)
  }, [fetchConfig])

  // Realtime subscription: Supabase Cloud + Local LAN Hub (works offline over Wi-Fi)
  useEffect(() => {
    const activeId = config.gym_id || targetGymId
    if (!activeId) return

    const unsubHub = subscribeLocalHubEvents(activeId, {
      onTimerCommand: ({ command, commandId }) => {
        if (command) {
          remoteHandlerRef.current(command.toUpperCase(), Number(commandId || Date.now()))
        }
      },
      onTimerConfig: (cfg) => {
        if (cfg) {
          applyLoadedConfig(cfg, true)
          saveLocalTimerConfig(activeId, cfg)
        }
      },
    })

    if (!supabase) return unsubHub

    const channel = supabase
      .channel(`timer-config-${activeId}`)
      .on('broadcast', { event: 'timer_cmd' }, ({ payload }) => {
        const cmd = String(payload?.command ?? '').toUpperCase()
        const cmdId = Number(payload?.commandId ?? Date.now())
        if (cmd) {
          remoteHandlerRef.current(cmd, cmdId)
        }
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'gym_timer_configs',
          filter: `gym_id=eq.${activeId}`,
        },
        (payload) => {
          const newRow = payload.new as Record<string, unknown> | undefined
          const cmdId = Number(newRow?.remote_command_id ?? 0)
          const cmd = String(newRow?.remote_command ?? 'IDLE').toUpperCase()
          if (cmdId > lastCommandIdRef.current && cmd !== 'IDLE') {
            remoteHandlerRef.current(cmd, cmdId)
          } else {
            fetchConfig(true)
          }
        },
      )
      .subscribe()

    return () => {
      unsubHub()
      supabase?.removeChannel(channel)
    }
  }, [config.gym_id, targetGymId, fetchConfig, applyLoadedConfig])

  const effectiveVol = muted ? 0 : config.volume

  const currentPhaseDuration =
    phase === 'PREP'
      ? Math.max(1, config.prep_seconds)
      : phase === 'WORK'
        ? config.work_seconds
        : phase === 'REST'
          ? Math.max(1, config.rest_seconds)
          : config.work_seconds

  const progressRatio =
    phase === 'IDLE'
      ? 1
      : phase === 'FINISHED'
        ? 0
        : Math.max(0, Math.min(1, timeLeft / currentPhaseDuration))

  // Main countdown engine
  useEffect(() => {
    if (!running || phase === 'IDLE' || phase === 'FINISHED') return

    const id = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev > 1) {
          const next = prev - 1
          if (next <= 3 && next >= 1) {
            playCountdownTick(effectiveVol)
          }
          return next
        }

        // Phase transition
        if (phase === 'PREP') {
          playWorkStartSound(config.sound_profile, effectiveVol)
          setPhase('WORK')
          return config.work_seconds
        }

        if (phase === 'WORK') {
          if (currentRound >= config.rounds) {
            playFinishSound(effectiveVol)
            setPhase('FINISHED')
            setRunning(false)
            return 0
          }
          if (config.rest_seconds > 0) {
            playRestStartSound(config.sound_profile, effectiveVol)
            setPhase('REST')
            return config.rest_seconds
          }
          playWorkStartSound(config.sound_profile, effectiveVol)
          setCurrentRound((r) => r + 1)
          return config.work_seconds
        }

        if (phase === 'REST') {
          playWorkStartSound(config.sound_profile, effectiveVol)
          setCurrentRound((r) => r + 1)
          setPhase('WORK')
          return config.work_seconds
        }

        return 0
      })
    }, 1000)

    return () => clearInterval(id)
  }, [running, phase, currentRound, config, effectiveVol])

  const handleStartFresh = useCallback(() => {
    unlockTimerAudio()
    setAudioUnlocked(true)
    setCurrentRound(1)
    if (config.prep_seconds > 0) {
      setPhase('PREP')
      setTimeLeft(config.prep_seconds)
      playCountdownTick(effectiveVol)
    } else {
      setPhase('WORK')
      setTimeLeft(config.work_seconds)
      playWorkStartSound(config.sound_profile, effectiveVol)
    }
    setRunning(true)
  }, [config, effectiveVol])

  const handleStartPause = useCallback(() => {
    unlockTimerAudio()
    setAudioUnlocked(true)
    if (phase === 'IDLE' || phase === 'FINISHED') {
      handleStartFresh()
      return
    }
    setRunning((r) => !r)
  }, [phase, handleStartFresh])

  const handleReset = useCallback(() => {
    setRunning(false)
    setPhase('IDLE')
    setCurrentRound(1)
    setTimeLeft(config.work_seconds)
  }, [config.work_seconds])

  const handleSkipPhase = useCallback(() => {
    if (phase === 'IDLE' || phase === 'FINISHED') return
    unlockTimerAudio()
    if (phase === 'PREP') {
      playWorkStartSound(config.sound_profile, effectiveVol)
      setPhase('WORK')
      setTimeLeft(config.work_seconds)
      return
    }
    if (phase === 'WORK') {
      if (currentRound >= config.rounds) {
        playFinishSound(effectiveVol)
        setPhase('FINISHED')
        setRunning(false)
        setTimeLeft(0)
        return
      }
      if (config.rest_seconds > 0) {
        playRestStartSound(config.sound_profile, effectiveVol)
        setPhase('REST')
        setTimeLeft(config.rest_seconds)
      } else {
        playWorkStartSound(config.sound_profile, effectiveVol)
        setCurrentRound((r) => r + 1)
        setTimeLeft(config.work_seconds)
      }
      return
    }
    if (phase === 'REST') {
      playWorkStartSound(config.sound_profile, effectiveVol)
      setCurrentRound((r) => r + 1)
      setPhase('WORK')
      setTimeLeft(config.work_seconds)
    }
  }, [phase, currentRound, config, effectiveVol])

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen()
      } else if (document.fullscreenElement) {
        await document.exitFullscreen()
      }
    } catch {
      // Ignore if browser blocks fullscreen
    }
  }

  // Vincular manejador de comandos remotos con estado más reciente
  useEffect(() => {
    remoteHandlerRef.current = (cmd: string, cmdId: number) => {
      if (cmdId <= lastCommandIdRef.current) return
      lastCommandIdRef.current = cmdId

      if (cmd === 'START') {
        handleStartFresh()
        showToastNotice('Iniciado desde control remoto')
      } else if (cmd === 'PAUSE') {
        setRunning(false)
        showToastNotice('Pausado desde control remoto')
      } else if (cmd === 'RESUME') {
        if (phase === 'IDLE' || phase === 'FINISHED') {
          handleStartFresh()
        } else {
          setRunning(true)
        }
        showToastNotice('Reanudado desde control remoto')
      } else if (cmd === 'TOGGLE') {
        handleStartPause()
        showToastNotice(running ? 'Pausado desde control remoto' : 'Reanudado desde control remoto')
      } else if (cmd === 'SKIP') {
        handleSkipPhase()
        showToastNotice('Fase saltada desde control remoto')
      } else if (cmd === 'RESET') {
        handleReset()
        showToastNotice('Reiniciado desde control remoto')
      }
    }
  }, [
    phase,
    running,
    handleStartFresh,
    handleStartPause,
    handleSkipPhase,
    handleReset,
    showToastNotice,
  ])

  // Keyboard shortcuts (Space = Start/Pause, R = Reset, F = Fullscreen)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault()
        handleStartPause()
      } else if (e.key === 'r' || e.key === 'R') {
        handleReset()
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleStartPause, handleReset])

  const currentExercise =
    config.exercises.length > 0
      ? config.exercises[(currentRound - 1) % config.exercises.length]
      : null

  const nextExercise =
    config.exercises.length > 0 && currentRound < config.rounds
      ? config.exercises[currentRound % config.exercises.length]
      : null

  const isRest = phase === 'REST'
  const isPrep = phase === 'PREP'
  const isFinished = phase === 'FINISHED'

  const phaseLabel =
    phase === 'IDLE'
      ? 'LISTO PARA INICIAR'
      : isPrep
        ? 'PREPÁRATE'
        : phase === 'WORK'
          ? 'RUTINA EN CURSO'
          : isRest
            ? 'DESCANSO'
            : 'ENTRENAMIENTO COMPLETADO'

  const totalWorkoutSec = useMemo(
    () =>
      config.prep_seconds +
      config.rounds * config.work_seconds +
      Math.max(0, config.rounds - 1) * config.rest_seconds,
    [config],
  )

  return (
    <div
      ref={containerRef}
      onClick={() => {
        if (!audioUnlocked) {
          unlockTimerAudio()
          setAudioUnlocked(true)
        }
      }}
      className={`fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col justify-between overflow-hidden select-none transition-colors duration-300 ${
        isRest
          ? 'bg-zinc-100 text-[#09090b]'
          : 'bg-[#09090b] text-white'
      }`}
    >
      {/* Barra superior minimalista */}
      <header
        className={`flex items-center justify-between border-b px-4 py-3 sm:px-8 ${
          isRest ? 'border-zinc-300 bg-white/80' : 'border-zinc-900 bg-[#09090b]/90'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={config.logo_url || BRANDING.mainLogoUrl}
            alt={config.gym_name}
            onError={(e) => {
              const img = e.currentTarget
              if (img.src !== BRANDING.mainLogoUrl) {
                img.src = BRANDING.mainLogoUrl
              }
            }}
            className="h-9 w-auto max-w-[110px] shrink-0 object-contain"
          />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold uppercase tracking-[0.18em] sm:text-sm">
              {config.gym_name}
            </p>
            <p
              className={`truncate text-[10px] uppercase tracking-[0.16em] ${
                isRest ? 'text-zinc-500' : 'text-zinc-400'
              }`}
            >
              {config.title}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {syncedNotice && (
            <span className="hidden rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400 sm:inline-block">
              {syncedNotice}
            </span>
          )}

          {!audioUnlocked && !muted && (
            <button
              type="button"
              onClick={() => {
                unlockTimerAudio()
                setAudioUnlocked(true)
              }}
              className="hidden rounded border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-amber-300 sm:inline-flex items-center gap-1 cursor-pointer"
            >
              <Volume2 className="h-3 w-3" />
              Activar audio TV
            </button>
          )}

          <Link
            to={user ? '/dashboard' : '/login'}
            className={`inline-flex h-9 items-center gap-1.5 rounded border px-3 text-[11px] font-semibold uppercase tracking-wider transition-colors ${
              isRest
                ? 'border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-200'
                : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-white'
            }`}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{user ? 'Sistema' : 'Login'}</span>
          </Link>
        </div>
      </header>

      {/* Barra de progreso a todo lo ancho */}
      <div className={`h-2 w-full ${isRest ? 'bg-zinc-300' : 'bg-zinc-900'}`}>
        <div
          className={`h-full transition-all duration-700 ease-linear ${
            isRest ? 'bg-[#09090b]' : isPrep ? 'bg-zinc-400' : 'bg-white'
          }`}
          style={{ width: `${Math.round(progressRatio * 100)}%` }}
        />
      </div>

      {/* Área central a pantalla completa */}
      <main className="flex flex-1 flex-col items-center justify-center px-4 text-center">
        {loadingConfig ? (
          <p className="text-sm uppercase tracking-[0.25em] text-zinc-400">
            Cargando temporizador...
          </p>
        ) : (
          <>
            {/* Etiqueta de fase + Ronda */}
            <div className="mb-2 flex flex-wrap items-center justify-center gap-3 sm:mb-4">
              <span
                className={`rounded-full border px-5 py-1.5 text-xs font-bold uppercase tracking-[0.24em] sm:text-sm ${
                  isRest
                    ? 'border-[#09090b] bg-[#09090b] text-white'
                    : phase === 'WORK'
                      ? 'border-white bg-white text-[#09090b]'
                      : isFinished
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-200'
                }`}
              >
                {phaseLabel}
              </span>

              <span
                className={`rounded-full border px-4 py-1.5 font-mono text-xs font-semibold uppercase tracking-[0.18em] sm:text-sm ${
                  isRest
                    ? 'border-zinc-400 text-zinc-800'
                    : 'border-zinc-800 text-zinc-300'
                }`}
              >
                RONDA {currentRound} / {config.rounds}
              </span>
            </div>

            {/* Reloj gigante responsive */}
            {isFinished ? (
              <div className="my-6 flex flex-col items-center gap-4">
                <CheckCircle2 className="h-24 w-24 text-white sm:h-32 sm:w-32" />
                <p className="text-3xl font-bold uppercase tracking-[0.14em] sm:text-5xl">
                  ¡Sesión Completada!
                </p>
                <p className="text-sm text-zinc-400 sm:text-base">
                  {config.rounds} rondas finalizadas · Duración total {formatClock(totalWorkoutSec)}
                </p>
              </div>
            ) : (
              <div
                className={`font-mono font-black leading-[0.88] tracking-tighter tabular-nums transition-transform ${
                  timeLeft <= 3 && timeLeft > 0 && running ? 'scale-[1.03]' : ''
                }`}
                style={{ fontSize: 'clamp(6.5rem, min(30vw, 54vh), 36rem)' }}
              >
                {formatClock(timeLeft)}
              </div>
            )}

            {/* Ejercicio actual y siguiente */}
            {!isFinished && (currentExercise || nextExercise) && (
              <div className="mt-4 max-w-4xl space-y-1.5 sm:mt-6">
                {currentExercise && (
                  <p className="text-xl font-bold uppercase tracking-[0.12em] sm:text-4xl">
                    {isRest ? `Siguiente: ${nextExercise || currentExercise}` : currentExercise}
                  </p>
                )}
                {!isRest && nextExercise && (
                  <p
                    className={`text-xs font-medium uppercase tracking-[0.16em] sm:text-base ${
                      isRest ? 'text-zinc-600' : 'text-zinc-400'
                    }`}
                  >
                    Siguiente ronda: {nextExercise}
                  </p>
                )}
              </div>
            )}

            {/* Indicador visual de rondas */}
            <div className="mt-6 flex max-w-2xl flex-wrap items-center justify-center gap-2 sm:mt-8">
              {Array.from({ length: Math.min(config.rounds, 24) }).map((_, i) => {
                const roundNum = i + 1
                const done = roundNum < currentRound || isFinished
                const active = roundNum === currentRound && !isFinished && phase !== 'IDLE'
                return (
                  <div
                    key={roundNum}
                    className={`h-2.5 rounded-full transition-all ${
                      active
                        ? `w-10 ${isRest ? 'bg-[#09090b]' : 'bg-white'}`
                        : done
                          ? `w-4 ${isRest ? 'bg-zinc-700' : 'bg-zinc-400'}`
                          : `w-3 ${isRest ? 'bg-zinc-300' : 'bg-zinc-800'}`
                    }`}
                  />
                )
              })}
            </div>
          </>
        )}
      </main>

      {/* Barra inferior de controles */}
      <footer
        className={`flex flex-col items-center justify-between gap-3 border-t px-4 py-4 sm:flex-row sm:px-8 ${
          isRest ? 'border-zinc-300 bg-white/90' : 'border-zinc-900 bg-[#09090b]/95'
        }`}
      >
        {/* Resumen de configuración de la organización */}
        <div
          className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[11px] uppercase tracking-wider sm:text-xs ${
            isRest ? 'text-zinc-600' : 'text-zinc-400'
          }`}
        >
          <span>
            Rutina <strong className={isRest ? 'text-black' : 'text-white'}>{formatClock(config.work_seconds)}</strong>
          </span>
          <span>·</span>
          <span>
            Descanso <strong className={isRest ? 'text-black' : 'text-white'}>{formatClock(config.rest_seconds)}</strong>
          </span>
          <span>·</span>
          <span>
            Rondas <strong className={isRest ? 'text-black' : 'text-white'}>{config.rounds}</strong>
          </span>
        </div>

        {/* Controles principales */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleStartPause}
            className={`inline-flex h-12 min-w-[160px] items-center justify-center gap-2 rounded px-6 text-xs font-bold uppercase tracking-[0.16em] transition-opacity hover:opacity-90 cursor-pointer ${
              isRest
                ? 'bg-[#09090b] text-white'
                : 'bg-white text-[#09090b]'
            }`}
          >
            {running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            {running
              ? 'Pausar'
              : phase === 'IDLE'
                ? 'Iniciar'
                : phase === 'FINISHED'
                  ? 'Repetir'
                  : 'Reanudar'}
          </button>

          <button
            type="button"
            onClick={handleSkipPhase}
            disabled={phase === 'IDLE' || phase === 'FINISHED'}
            title="Saltar a la siguiente fase"
            className={`inline-flex h-12 items-center justify-center gap-1.5 rounded border px-4 text-xs font-semibold uppercase tracking-wider transition-colors disabled:opacity-40 cursor-pointer ${
              isRest
                ? 'border-zinc-400 bg-white text-zinc-900 hover:bg-zinc-200'
                : 'border-zinc-700 bg-zinc-900 text-white hover:border-white'
            }`}
          >
            <SkipForward className="h-4 w-4" />
            <span className="hidden sm:inline">Saltar</span>
          </button>

          <button
            type="button"
            onClick={handleReset}
            title="Reiniciar"
            className={`inline-flex h-12 items-center justify-center gap-1.5 rounded border px-4 text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
              isRest
                ? 'border-zinc-400 bg-white text-zinc-900 hover:bg-zinc-200'
                : 'border-zinc-700 bg-zinc-900 text-white hover:border-white'
            }`}
          >
            <RotateCcw className="h-4 w-4" />
            <span className="hidden sm:inline">Reiniciar</span>
          </button>
        </div>
      </footer>
    </div>
  )
}
