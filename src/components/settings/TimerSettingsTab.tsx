import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Copy,
  ExternalLink,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Save,
  SkipForward,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import {
  getLocalHubUrl,
  pushHubTimerConfig,
  sendHubTimerCommand,
} from '@/lib/offlineHub'
import { supabase } from '@/lib/supabase'
import {
  playCountdownTick,
  playRestStartSound,
  playWorkStartSound,
  unlockTimerAudio,
  type SoundProfile,
} from '@/lib/timerAudio'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface TimerPreset {
  id: string
  name: string
  title: string
  prepSec: number
  workSec: number
  restSec: number
  rounds: number
}

const PRESETS: TimerPreset[] = [
  { id: 'hiit', name: 'HIIT 40 / 20', title: 'CIRCUITO HIIT', prepSec: 5, workSec: 40, restSec: 20, rounds: 8 },
  { id: 'tabata', name: 'Tabata 20 / 10', title: 'TABATA EXTREMO', prepSec: 5, workSec: 20, restSec: 10, rounds: 8 },
  { id: 'boxing', name: 'Boxeo 3:00 / 1:00', title: 'ROUNDS DE BOXEO', prepSec: 10, workSec: 180, restSec: 60, rounds: 6 },
  { id: 'strength', name: 'Fuerza 45 / 90', title: 'ENTRENAMIENTO DE FUERZA', prepSec: 5, workSec: 45, restSec: 90, rounds: 5 },
]

function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function TimerSettingsTab() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()

  const [title, setTitle] = useState('TEMPORIZADOR DE ENTRENAMIENTO')
  const [workMin, setWorkMin] = useState(0)
  const [workSec, setWorkSec] = useState(40)
  const [restMin, setRestMin] = useState(0)
  const [restSec, setRestSec] = useState(20)
  const [prepSec, setPrepSec] = useState(5)
  const [rounds, setRounds] = useState(8)
  const [soundProfile, setSoundProfile] = useState<SoundProfile>('bell')
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [volume, setVolume] = useState(0.9)
  const [exercises, setExercises] = useState<string[]>([])
  const [newExercise, setNewExercise] = useState('')
  const [sendingCmd, setSendingCmd] = useState<string | null>(null)

  const sendRemoteCommand = async (command: 'START' | 'TOGGLE' | 'SKIP' | 'RESET') => {
    if (!activeGym?.id) return
    setSendingCmd(command)
    const cmdId = Date.now()
    let deliveredCloud = false
    let deliveredLocal = false

    try {
      // 1. Enviar por Hub Local LAN (funciona SIN internet en la red Wi-Fi del gimnasio)
      deliveredLocal = await sendHubTimerCommand(activeGym.id, command, cmdId)

      // 2. Enviar por Supabase Cloud + Broadcast si hay internet
      if (supabase && navigator.onLine) {
        try {
          const { data: rpcId, error } = await supabase.rpc('send_gym_timer_command', {
            p_gym_id: activeGym.id,
            p_command: command,
          })
          if (!error) {
            deliveredCloud = true
            const finalId = Number(rpcId ?? cmdId)
            const ch = supabase.channel(`timer-config-${activeGym.id}`)
            ch.subscribe((status) => {
              if (status === 'SUBSCRIBED') {
                ch.send({
                  type: 'broadcast',
                  event: 'timer_cmd',
                  payload: { command, commandId: finalId },
                }).finally(() => {
                  setTimeout(() => supabase?.removeChannel(ch), 400)
                })
              }
            })
          }
        } catch {
          // Offline fallback handled by deliveredLocal
        }
      }

      if (!deliveredCloud && !deliveredLocal) {
        throw new Error('Sin conexión a internet ni Hub Local configurado')
      }

      const labels: Record<string, string> = {
        START: 'Temporizador iniciado en la TV',
        TOGGLE: 'Pausa / Reanudar enviado a la TV',
        SKIP: 'Salto de fase enviado a la TV',
        RESET: 'Reinicio enviado a la TV',
      }
      toast.success(labels[command], {
        description: deliveredLocal && !deliveredCloud ? 'Enviado por Wi-Fi Local (Sin internet)' : undefined,
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo enviar el comando')
    } finally {
      setSendingCmd(null)
    }
  }

  const { data: savedConfig, isLoading } = useQuery({
    queryKey: ['gym-timer-config', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('gym_timer_configs')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data
    },
  })

  useEffect(() => {
    if (!savedConfig) {
      setTitle('TEMPORIZADOR DE ENTRENAMIENTO')
      setWorkMin(0)
      setWorkSec(40)
      setRestMin(0)
      setRestSec(20)
      setPrepSec(5)
      setRounds(8)
      setSoundProfile('bell')
      setSoundEnabled(true)
      setVolume(0.9)
      setExercises([])
      return
    }

    const wTotal = Number(savedConfig.work_seconds ?? 40)
    const rTotal = Number(savedConfig.rest_seconds ?? 20)
    setTitle(savedConfig.title || 'TEMPORIZADOR DE ENTRENAMIENTO')
    setWorkMin(Math.floor(wTotal / 60))
    setWorkSec(wTotal % 60)
    setRestMin(Math.floor(rTotal / 60))
    setRestSec(rTotal % 60)
    setPrepSec(Number(savedConfig.prep_seconds ?? 5))
    setRounds(Number(savedConfig.rounds ?? 8))
    setSoundProfile((savedConfig.sound_profile as SoundProfile) || 'bell')
    setSoundEnabled(savedConfig.sound_enabled !== false)
    setVolume(Number(savedConfig.volume ?? 0.9))
    setExercises(Array.isArray(savedConfig.exercises) ? savedConfig.exercises.map(String) : [])
  }, [savedConfig, activeGym?.id])

  const workTotalSeconds = Math.max(5, workMin * 60 + workSec)
  const restTotalSeconds = Math.max(0, restMin * 60 + restSec)

  const totalWorkoutSeconds = useMemo(
    () => prepSec + rounds * workTotalSeconds + Math.max(0, rounds - 1) * restTotalSeconds,
    [prepSec, rounds, workTotalSeconds, restTotalSeconds],
  )

  const timerUrl = useMemo(() => {
    if (!activeGym?.id) return '/temporizador'
    const hub = getLocalHubUrl()
    const hubParam = hub ? `&hub=${encodeURIComponent(hub)}` : ''
    return `${window.location.origin}/temporizador?org=${activeGym.id}${hubParam}`
  }, [activeGym?.id])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeGym?.id) throw new Error('No hay organización activa')
      const configPayload = {
        gym_id: activeGym.id,
        gym_name: activeGym.commercial_name,
        logo_url: activeGym.logo_url,
        title: title.trim() || 'TEMPORIZADOR DE ENTRENAMIENTO',
        work_seconds: workTotalSeconds,
        rest_seconds: restTotalSeconds,
        prep_seconds: Math.max(0, prepSec),
        rounds: Math.max(1, Math.min(99, rounds)),
        sound_profile: soundProfile,
        sound_enabled: soundEnabled,
        volume: Number(volume.toFixed(2)),
        exercises,
      }

      // Guardar siempre en caché local y Hub LAN (si está activo)
      await pushHubTimerConfig(activeGym.id, configPayload)

      if (supabase && navigator.onLine) {
        const { error } = await supabase.from('gym_timer_configs').upsert(
          {
            gym_id: activeGym.id,
            title: configPayload.title,
            work_seconds: configPayload.work_seconds,
            rest_seconds: configPayload.rest_seconds,
            prep_seconds: configPayload.prep_seconds,
            rounds: configPayload.rounds,
            sound_profile: configPayload.sound_profile,
            sound_enabled: configPayload.sound_enabled,
            volume: configPayload.volume,
            exercises: configPayload.exercises,
            updated_by: user?.id ?? null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'gym_id' },
        )
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success('Configuración del temporizador guardada', {
        description: 'Las pantallas abiertas de esta organización se actualizan automáticamente.',
      })
      queryClient.invalidateQueries({ queryKey: ['gym-timer-config', activeGym?.id] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const applyPreset = (preset: TimerPreset) => {
    setTitle(preset.title)
    setPrepSec(preset.prepSec)
    setWorkMin(Math.floor(preset.workSec / 60))
    setWorkSec(preset.workSec % 60)
    setRestMin(Math.floor(preset.restSec / 60))
    setRestSec(preset.restSec % 60)
    setRounds(preset.rounds)
  }

  const addExercise = () => {
    const clean = newExercise.trim()
    if (!clean) return
    setExercises((prev) => [...prev, clean])
    setNewExercise('')
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(timerUrl)
      toast.success('Enlace del temporizador copiado')
    } catch {
      toast.error('No se pudo copiar el enlace')
    }
  }

  return (
    <div className="space-y-4">
      {/* Banner de acceso rápido y enlace de esta organización */}
      <div className="flex flex-col gap-3 rounded-md border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4" />
            <h2 className="text-sm font-semibold">
              Temporizador Pantalla Completa — {activeGym?.commercial_name}
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Esta configuración aplica únicamente a esta organización. Al guardar, cualquier TV o
            tablet abierta con este enlace se actualiza automáticamente.
          </p>
          <p className="pt-1 font-mono text-[11px] text-muted-foreground break-all">{timerUrl}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={copyLink}>
            <Copy className="h-3.5 w-3.5" />
            Copiar Link
          </Button>
          <a
            href={`/temporizador?org=${activeGym?.id ?? ''}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Abrir Pantalla Completa
          </a>
        </div>
      </div>

      {/* Control Remoto para la TV desde el celular / PC */}
      <div className="rounded-md border border-border bg-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-semibold">Control Remoto de TV (En Vivo)</h3>
              <p className="text-[11px] text-muted-foreground">
                Controla el temporizador abierto en la TV de{' '}
                <strong className="text-foreground">{activeGym?.commercial_name}</strong> directo
                desde tu celular.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Button
            type="button"
            className="h-11 text-xs font-semibold uppercase tracking-wider"
            disabled={sendingCmd !== null}
            onClick={() => sendRemoteCommand('START')}
          >
            <Play className="h-4 w-4" />
            Iniciar en TV
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 text-xs font-semibold uppercase tracking-wider"
            disabled={sendingCmd !== null}
            onClick={() => sendRemoteCommand('TOGGLE')}
          >
            <Pause className="h-4 w-4" />
            Pausar / Reanudar
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 text-xs font-semibold uppercase tracking-wider"
            disabled={sendingCmd !== null}
            onClick={() => sendRemoteCommand('SKIP')}
          >
            <SkipForward className="h-4 w-4" />
            Saltar Fase
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 text-xs font-semibold uppercase tracking-wider"
            disabled={sendingCmd !== null}
            onClick={() => sendRemoteCommand('RESET')}
          >
            <RotateCcw className="h-4 w-4" />
            Reiniciar
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="rounded-md border border-border bg-card p-8 text-center text-xs text-muted-foreground">
          Cargando configuración del temporizador...
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            saveMutation.mutate()
          }}
          className="grid gap-4 lg:grid-cols-12"
        >
          {/* Columna izquierda: Tiempos y Presets */}
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-md border border-border bg-card p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Tiempos de Rutina y Descanso</h3>
                <span className="font-mono text-xs text-muted-foreground">
                  Duración total: <strong className="text-foreground">{formatDuration(totalWorkoutSeconds)}</strong>
                </span>
              </div>

              <div className="space-y-1">
                <label className="font-medium">Título mostrado en pantalla</label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ej. CIRCUITO FUNCIONAL, CLASE HIIT, BOXEO..."
                />
              </div>

              <div>
                <p className="mb-2 text-[11px] font-medium text-muted-foreground">Presets rápidos</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="rounded border border-border bg-secondary/50 px-2.5 py-2 text-left text-[11px] font-medium transition-colors hover:border-foreground hover:bg-secondary cursor-pointer"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 rounded border border-border p-3">
                  <label className="text-[11px] font-semibold uppercase tracking-wider">
                    Tiempo de Rutina
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-muted-foreground">Minutos</span>
                      <Input
                        type="number"
                        min={0}
                        max={59}
                        value={workMin}
                        onChange={(e) => setWorkMin(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground">Segundos</span>
                      <Input
                        type="number"
                        min={0}
                        max={59}
                        value={workSec}
                        onChange={(e) => setWorkSec(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 rounded border border-border p-3">
                  <label className="text-[11px] font-semibold uppercase tracking-wider">
                    Tiempo de Descanso
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-muted-foreground">Minutos</span>
                      <Input
                        type="number"
                        min={0}
                        max={59}
                        value={restMin}
                        onChange={(e) => setRestMin(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground">Segundos</span>
                      <Input
                        type="number"
                        min={0}
                        max={59}
                        value={restSec}
                        onChange={(e) => setRestSec(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-medium">Preparación inicial (seg)</label>
                  <Input
                    type="number"
                    min={0}
                    max={60}
                    value={prepSec}
                    onChange={(e) => setPrepSec(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Número de rondas</label>
                  <Input
                    type="number"
                    min={1}
                    max={99}
                    value={rounds}
                    onChange={(e) => setRounds(Math.max(1, Math.min(99, Number(e.target.value) || 1)))}
                  />
                </div>
              </div>
            </div>

            {/* Sonidos */}
            <div className="rounded-md border border-border bg-card p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Sonidos de Alerta (Alta Potencia)</h3>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      unlockTimerAudio()
                      playWorkStartSound(soundProfile, Math.max(0.4, volume))
                    }}
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    Probar Rutina
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      unlockTimerAudio()
                      playRestStartSound(soundProfile, Math.max(0.4, volume))
                    }}
                  >
                    Probar Descanso
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      unlockTimerAudio()
                      playCountdownTick(Math.max(0.4, volume))
                    }}
                  >
                    Probar 3-2-1
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['bell', 'Campana Box'],
                    ['buzzer', 'Buzzer Pro'],
                    ['beep', 'Beep HIIT'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setSoundProfile(key)
                      unlockTimerAudio()
                      playWorkStartSound(key, Math.max(0.3, volume))
                    }}
                    className={`rounded border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                      soundProfile === key
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-secondary/40 text-foreground hover:border-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => setSoundEnabled((s) => !s)}
                  className="inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 text-xs font-medium hover:bg-secondary cursor-pointer"
                >
                  {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                  {soundEnabled ? 'Sonido activado' : 'Silenciado por defecto'}
                </button>
                <div className="flex flex-1 items-center gap-2 min-w-[160px]">
                  <span className="text-muted-foreground">Volumen</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="h-1.5 flex-1 accent-foreground cursor-pointer"
                  />
                  <span className="w-9 text-right font-mono">{Math.round(volume * 100)}%</span>
                </div>
              </div>
            </div>
          </div>

          {/* Columna derecha: Ejercicios por ronda + Guardar */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-md border border-border bg-card p-5 space-y-3 text-xs">
              <div>
                <h3 className="text-sm font-semibold">Ejercicios por Ronda (Opcional)</h3>
                <p className="text-[11px] text-muted-foreground">
                  Si agregas ejercicios, la pantalla completa mostrará el ejercicio actual y el
                  siguiente en cada ronda.
                </p>
              </div>

              <div className="flex gap-2">
                <Input
                  value={newExercise}
                  onChange={(e) => setNewExercise(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addExercise()
                    }
                  }}
                  placeholder="Ej. Burpees, Sentadillas, Plancha..."
                />
                <Button type="button" variant="outline" onClick={addExercise}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>

              {exercises.length === 0 ? (
                <p className="rounded border border-dashed border-border p-4 text-center text-[11px] text-muted-foreground">
                  Sin ejercicios específicos (se mostrará Ronda 1, Ronda 2, etc.).
                </p>
              ) : (
                <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                  {exercises.map((ex, idx) => (
                    <div
                      key={`${ex}-${idx}`}
                      className="flex items-center justify-between rounded border border-border bg-secondary/40 px-3 py-2"
                    >
                      <span className="truncate font-medium">
                        <span className="mr-2 font-mono text-muted-foreground">#{idx + 1}</span>
                        {ex}
                      </span>
                      <button
                        type="button"
                        onClick={() => setExercises((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-muted-foreground hover:text-destructive cursor-pointer"
                        title="Quitar ejercicio"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Button type="submit" className="w-full h-10" disabled={saveMutation.isPending}>
              <Save className="h-4 w-4" />
              {saveMutation.isPending ? 'Guardando...' : 'Guardar Configuración del Temporizador'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
