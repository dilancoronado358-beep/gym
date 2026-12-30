import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  HardDriveDownload,
  RefreshCw,
  Server,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import {
  getLocalHubUrl,
  getOfflineQueueCount,
  loadKioskSnapshot,
  normalizeHubUrl,
  refreshKioskSnapshotFromCloud,
  setLocalHubUrl,
  syncOfflineQueueToSupabase,
  testLocalHub,
  type LocalHubHealth,
} from '@/lib/offlineHub'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function OfflineHubTab() {
  const { activeGym } = useAuth()
  const [hubUrl, setHubUrl] = useState(() => getLocalHubUrl() || 'http://192.168.0.224:4545')
  const [hubHealth, setHubHealth] = useState<LocalHubHealth | null>(null)
  const [testing, setTesting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [caching, setCaching] = useState(false)
  const [cachedClientsCount, setCachedClientsCount] = useState<number>(0)
  const [cachedAt, setCachedAt] = useState<string | null>(null)
  const [queueCount, setQueueCount] = useState<number>(0)
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )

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
    if (!activeGym?.id) return
    setQueueCount(getOfflineQueueCount(activeGym.id))
    loadKioskSnapshot(activeGym.id).then((snap) => {
      if (snap) {
        setCachedClientsCount(snap.clients.length)
        setCachedAt(snap.synced_at)
      }
    })
    const saved = getLocalHubUrl()
    if (saved) {
      testLocalHub(saved).then((h) => setHubHealth(h))
    }
  }, [activeGym?.id])

  const handleSaveAndTest = async () => {
    const normalized = normalizeHubUrl(hubUrl)
    setLocalHubUrl(normalized)
    setHubUrl(normalized)
    if (!normalized) {
      setHubHealth(null)
      toast.info('Hub Local desvinculado')
      return
    }
    setTesting(true)
    try {
      const health = await testLocalHub(normalized)
      setHubHealth(health)
      if (health) {
        toast.success('Conectado al Hub Local LAN', {
          description: `${health.connectedClients} pantalla(s) conectadas en tu Wi-Fi`,
        })
      } else {
        toast.error('No se pudo conectar al Hub Local', {
          description: 'Verifica que "node biometric-bridge/server.mjs" esté corriendo en la PC.',
        })
      }
    } finally {
      setTesting(false)
    }
  }

  const handleDownloadSnapshot = async () => {
    if (!activeGym?.id) return
    setCaching(true)
    try {
      const snap = await refreshKioskSnapshotFromCloud(activeGym.id)
      if (!snap) {
        toast.error('No se pudo descargar la caché offline', {
          description: 'Verifica que ejecutaste la migración 0014 en Supabase y que tienes internet.',
        })
        return
      }
      setCachedClientsCount(snap.clients.length)
      setCachedAt(snap.synced_at)
      toast.success(`Caché offline actualizada (${snap.clients.length} clientes y vectores faciales)`)
    } finally {
      setCaching(false)
    }
  }

  const handleSyncQueue = async () => {
    if (!activeGym?.id) return
    setSyncing(true)
    try {
      const res = await syncOfflineQueueToSupabase(activeGym.id)
      setQueueCount(getOfflineQueueCount(activeGym.id))
      if (res.synced > 0) {
        toast.success(`${res.synced} registro(s) offline sincronizados con Supabase`)
      } else {
        toast.info('No hay registros pendientes por sincronizar')
      }
    } finally {
      setSyncing(false)
    }
  }

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copiado`)
    } catch {
      toast.error('No se pudo copiar')
    }
  }

  const savedHub = getLocalHubUrl()
  const hubParam = savedHub ? `&hub=${encodeURIComponent(savedHub)}` : ''
  const tvLink = activeGym?.id
    ? `${window.location.origin}/temporizador?org=${activeGym.id}${hubParam}`
    : ''
  const kioskLink = activeGym?.id
    ? `${window.location.origin}/pantalla-registro?org=${activeGym.id}${hubParam}`
    : ''

  return (
    <div className="space-y-4 text-xs">
      {/* Estado general */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-md border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Internet (Nube)
            </span>
            {isOnline ? (
              <Wifi className="h-4 w-4 text-emerald-600" />
            ) : (
              <WifiOff className="h-4 w-4 text-amber-500" />
            )}
          </div>
          <p className="mt-1 text-base font-bold">{isOnline ? 'En Línea' : 'Sin Internet'}</p>
          <p className="text-[11px] text-muted-foreground">
            {isOnline ? 'Sincronizado con Supabase' : 'Operando con respaldo local'}
          </p>
        </div>

        <div className="rounded-md border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Hub Local Wi-Fi (LAN)
            </span>
            <Server className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="mt-1 text-base font-bold">
            {hubHealth ? 'Conectado' : 'Sin vincular'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {hubHealth
              ? `${hubHealth.connectedClients} dispositivo(s) conectados`
              : 'Conecta TV, Tablet y Celular sin internet'}
          </p>
        </div>

        <div className="rounded-md border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Caché Facial Offline
            </span>
            <HardDriveDownload className="h-4 w-4 text-muted-foreground" />
          </div>
          <p className="mt-1 text-base font-bold tabular-nums">{cachedClientsCount} clientes</p>
          <p className="text-[11px] text-muted-foreground">
            {queueCount > 0 ? `${queueCount} registro(s) por sincronizar` : 'Cola sincronizada'}
          </p>
        </div>
      </div>

      {/* Configuración del Hub Local */}
      <div className="rounded-md border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">1. Hub Local del Gimnasio (Wi-Fi sin Internet)</h3>
            <p className="text-[11px] text-muted-foreground">
              Inicia el Hub en la PC de recepción para que la TV, la Tablet Facial y tu celular se
              comuniquen por el Wi-Fi local aunque se caiga el internet.
            </p>
          </div>
          {hubHealth && (
            <Badge variant="outline" className="gap-1">
              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
              LAN Activo
            </Badge>
          )}
        </div>

        <div className="rounded border border-border bg-secondary/40 p-3 space-y-1.5">
          <p className="text-[11px] font-medium">Comando para iniciar el Hub en la PC de recepción:</p>
          <div className="flex items-center justify-between gap-2">
            <code className="font-mono text-xs font-semibold">node biometric-bridge/server.mjs</code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => copyText('node biometric-bridge/server.mjs', 'Comando')}
            >
              <Copy className="h-3 w-3" />
              Copiar
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={hubUrl}
            onChange={(e) => setHubUrl(e.target.value)}
            placeholder="Ej. http://192.168.0.224:4545"
            className="font-mono"
          />
          <Button type="button" onClick={handleSaveAndTest} disabled={testing}>
            {testing ? 'Probando...' : 'Guardar y Probar Conexión'}
          </Button>
        </div>

        {hubHealth && hubHealth.lanIps.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            IPs detectadas en tu red local:{' '}
            <strong className="font-mono text-foreground">
              {hubHealth.lanIps.map((ip) => `http://${ip}:${hubHealth.port}`).join(' · ')}
            </strong>
          </p>
        )}
      </div>

      {/* Enlaces con auto-vinculación del Hub Local */}
      <div className="rounded-md border border-border bg-card p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold">2. Enlaces Directos para TV y Tablet (con respaldo LAN)</h3>
          <p className="text-[11px] text-muted-foreground">
            Abre estos enlaces en la TV y en la Tablet Facial: guardan automáticamente la IP del Hub
            Local para seguir operando sin internet.
          </p>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded border border-border p-3 space-y-2">
            <p className="font-semibold">TV — Temporizador Pantalla Completa</p>
            <p className="font-mono text-[10px] text-muted-foreground break-all">{tvLink}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => copyText(tvLink, 'Enlace TV con Hub Local')}
            >
              <Copy className="h-3.5 w-3.5" />
              Copiar Link TV
            </Button>
          </div>

          <div className="rounded border border-border p-3 space-y-2">
            <p className="font-semibold">Tablet — Pantalla de Registro Facial</p>
            <p className="font-mono text-[10px] text-muted-foreground break-all">{kioskLink}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => copyText(kioskLink, 'Enlace Tablet con Hub Local')}
            >
              <Copy className="h-3.5 w-3.5" />
              Copiar Link Tablet
            </Button>
          </div>
        </div>
      </div>

      {/* Sincronización manual de caché y cola */}
      <div className="rounded-md border border-border bg-card p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold">3. Caché Offline y Cola de Sincronización</h3>
          <p className="text-[11px] text-muted-foreground">
            {cachedAt
              ? `Última descarga de rostros y clientes: ${new Date(cachedAt).toLocaleString('es-EC')}`
              : 'Descarga los vectores faciales y membresías para validar accesos sin internet.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownloadSnapshot}
            disabled={caching}
          >
            <HardDriveDownload className="h-3.5 w-3.5" />
            {caching ? 'Descargando...' : 'Actualizar Caché Facial'}
          </Button>
          <Button type="button" size="sm" onClick={handleSyncQueue} disabled={syncing}>
            <RefreshCw className="h-3.5 w-3.5" />
            {syncing ? 'Sincronizando...' : `Sincronizar Cola (${queueCount})`}
          </Button>
        </div>
      </div>
    </div>
  )
}
