import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fingerprint, Plus, ScanFace, ScanLine, ShieldCheck, ShieldOff, Wifi } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

const DEVICE_TYPES = [
  'HUELLA',
  'FACIAL',
  'RFID',
  'TARJETA_PROXIMIDAD',
  'QR',
  'TORNIQUETE',
  'CERRADURA_ELECTRONICA',
  'HIBRIDO',
] as const

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function AccessControlPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()

  const [tab, setTab] = useState<'live' | 'devices' | 'credentials'>('live')
  const [identifierInput, setIdentifierInput] = useState('')
  const [direction, setDirection] = useState<'ENTRADA' | 'SALIDA'>('ENTRADA')
  const [method, setMethod] = useState<string>('QR')
  const [adminOverride, setAdminOverride] = useState(false)
  const [bridgeStatus, setBridgeStatus] = useState<'unknown' | 'online' | 'offline'>('unknown')

  const [deviceModal, setDeviceModal] = useState(false)
  const [deviceForm, setDeviceForm] = useState({
    name: '',
    device_type: 'HUELLA',
    manufacturer: 'ZKTeco',
    model: '',
    serial_number: '',
    ip_address: '',
    port: '4370',
    bridge_endpoint: 'http://localhost:4545',
    location: 'Recepción Principal',
    supports_exit: false,
  })

  const [credModal, setCredModal] = useState(false)
  const [tabletFaceModal, setTabletFaceModal] = useState(false)
  const [tabletFaceClientId, setTabletFaceClientId] = useState('')
  const [credForm, setCredForm] = useState({
    client_id: '',
    device_id: '',
    credential_type: 'RFID',
    external_device_user_id: '',
    raw_token: '',
  })

  const { data: logs = [] } = useQuery({
    queryKey: ['access-logs', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('access_logs')
        .select('*, clients(first_name, last_name, document_id), biometric_devices(name)')
        .eq('gym_id', activeGym!.id)
        .order('accessed_at', { ascending: false })
        .limit(80)
      if (error) throw new Error(error.message)
      return data ?? []
    },
  })

  const { data: devices = [] } = useQuery({
    queryKey: ['biometric-devices', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('biometric_devices')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })
      return data ?? []
    },
  })

  const { data: credentials = [] } = useQuery({
    queryKey: ['biometric-credentials', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('biometric_credentials')
        .select('*, clients(first_name, last_name, document_id), biometric_devices(name)')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })
      return data ?? []
    },
  })

  const { data: clients = [] } = useQuery({
    queryKey: ['clients-biometric', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('clients')
        .select('id, first_name, last_name, document_id, biometric_consent')
        .eq('gym_id', activeGym!.id)
        .order('first_name')
      return data ?? []
    },
  })

  useEffect(() => {
    if (!supabase || !activeGym?.id) return
    const channel = supabase
      .channel(`access-live-${activeGym.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'access_logs', filter: `gym_id=eq.${activeGym.id}` },
        () => {
          queryClient.invalidateQueries({ queryKey: ['access-logs'] })
          queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
        },
      )
      .subscribe()
    return () => {
      supabase?.removeChannel(channel)
    }
  }, [activeGym?.id, queryClient])

  const checkBridge = async () => {
    const url = import.meta.env.VITE_BIOMETRIC_BRIDGE_URL || 'http://localhost:4545'
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2500) })
      if (res.ok) {
        setBridgeStatus('online')
        toast.success('Puente biométrico local conectado')
      } else {
        setBridgeStatus('offline')
        toast.error('El puente biométrico respondió con error')
      }
    } catch {
      setBridgeStatus('offline')
      toast.error('Puente biométrico local no detectado en ' + url)
    }
  }

  const validateAccessMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      const queryVal = identifierInput.trim()
      if (!queryVal) throw new Error('Ingresa una identificación o código RFID/QR')

      // Buscar por cédula o por hash de credencial protegida
      const tokenHash = await sha256Hex(queryVal)
      let client: any = null

      const { data: byDoc } = await supabase
        .from('clients')
        .select('id, first_name, last_name, status')
        .eq('gym_id', activeGym.id)
        .eq('document_id', queryVal)
        .maybeSingle()

      if (byDoc) {
        client = byDoc
      } else {
        const { data: byCred } = await supabase
          .from('biometric_credentials')
          .select('client_id, clients(id, first_name, last_name, status)')
          .eq('gym_id', activeGym.id)
          .eq('protected_token_hash', tokenHash)
          .eq('active', true)
          .maybeSingle()
        if (byCred?.clients) client = byCred.clients
      }

      if (!client) {
        await supabase.from('access_logs').insert({
          gym_id: activeGym.id,
          direction,
          method,
          access_granted: false,
          denial_reason: 'Cliente o credencial no registrada',
          authorized_by: user.id,
        })
        throw new Error('Acceso denegado: cliente o credencial no encontrada')
      }

      const today = new Date().toISOString().slice(0, 10)
      const { data: activeMembership } = await supabase
        .from('memberships')
        .select('id, status, end_date')
        .eq('gym_id', activeGym.id)
        .eq('client_id', client.id)
        .eq('status', 'ACTIVA')
        .gte('end_date', today)
        .order('end_date', { ascending: false })
        .limit(1)
        .maybeSingle()

      const hasValidAccess =
        client.status === 'ACTIVO' && Boolean(activeMembership)
      const granted = hasValidAccess || adminOverride
      const denialReason = granted
        ? null
        : client.status !== 'ACTIVO'
          ? `Cliente ${client.status}`
          : 'Sin membresía activa o membresía vencida'

      await supabase.from('access_logs').insert({
        gym_id: activeGym.id,
        client_id: client.id,
        membership_id: activeMembership?.id ?? null,
        direction,
        method,
        access_granted: granted,
        denial_reason: denialReason,
        admin_override: !hasValidAccess && adminOverride,
        authorized_by: user.id,
      })

      return { granted, client, denialReason }
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['access-logs'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      setIdentifierInput('')
      setAdminOverride(false)
      if (res.granted) {
        toast.success(`Acceso autorizado: ${res.client.first_name} ${res.client.last_name}`)
      } else {
        toast.error(`Acceso denegado: ${res.denialReason}`)
      }
    },
    onError: (err: Error) => {
      queryClient.invalidateQueries({ queryKey: ['access-logs'] })
      toast.error(err.message)
    },
  })

  const createDeviceMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const { error } = await supabase.from('biometric_devices').insert({
        gym_id: activeGym.id,
        name: deviceForm.name.trim(),
        device_type: deviceForm.device_type,
        manufacturer: deviceForm.manufacturer.trim(),
        model: deviceForm.model.trim() || null,
        serial_number: deviceForm.serial_number.trim() || null,
        ip_address: deviceForm.ip_address.trim() || null,
        port: deviceForm.port ? Number(deviceForm.port) : null,
        bridge_endpoint: deviceForm.bridge_endpoint.trim() || null,
        location: deviceForm.location.trim() || null,
        supports_exit: deviceForm.supports_exit,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Dispositivo registrado')
      queryClient.invalidateQueries({ queryKey: ['biometric-devices'] })
      setDeviceModal(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const requestTabletFaceMutation = useMutation({
    mutationFn: async (clientId: string) => {
      if (!supabase) throw new Error('Sesión no activa')
      if (!clientId) throw new Error('Selecciona un cliente')
      const { error } = await supabase.rpc('request_tablet_face_enrollment', {
        p_client_id: clientId,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Cámara activada en la Tablet', {
        description:
          'La Pantalla de Registro abrió automáticamente la cámara para capturar el rostro del cliente.',
      })
      setTabletFaceModal(false)
      setTabletFaceClientId('')
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const enrollCredentialMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      const client = (clients as any[]).find((c) => c.id === credForm.client_id)
      if (!client) throw new Error('Selecciona un cliente')
      if (!client.biometric_consent) {
        throw new Error(
          'El cliente no ha otorgado consentimiento biométrico. Actívalo en su ficha primero.',
        )
      }
      if (!credForm.raw_token.trim()) throw new Error('Ingresa el código RFID/QR o ID biométrico')

      // Hash SHA-256 protegido — nunca guardar biometría o tokens en texto plano
      const hash = await sha256Hex(credForm.raw_token.trim())
      const { error } = await supabase.from('biometric_credentials').insert({
        gym_id: activeGym.id,
        client_id: credForm.client_id,
        device_id: credForm.device_id || null,
        credential_type: credForm.credential_type,
        external_device_user_id: credForm.external_device_user_id.trim() || null,
        protected_token_hash: hash,
        enrolled_by: user.id,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Credencial protegida registrada (SHA-256)')
      queryClient.invalidateQueries({ queryKey: ['biometric-credentials'] })
      setCredModal(false)
      setCredForm({
        client_id: '',
        device_id: '',
        credential_type: 'RFID',
        external_device_user_id: '',
        raw_token: '',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Control Biométrico y Accesos</h1>
          <p className="text-xs text-muted-foreground">
            Validación automática de membresía, hardware local y registro protegido SHA-256.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setTabletFaceModal(true)}>
            <ScanFace className="h-3.5 w-3.5" />
            Registrar Facial en Tablet
          </Button>
          <Link to="/pantalla-registro">
            <Button variant="outline" size="sm">
              <ScanLine className="h-3.5 w-3.5" />
              Pantalla de Registro
            </Button>
          </Link>
          <Button variant="outline" size="sm" onClick={checkBridge}>
            <Wifi className="h-3.5 w-3.5" />
            Puente local:{' '}
            {bridgeStatus === 'online'
              ? 'Conectado'
              : bridgeStatus === 'offline'
                ? 'Desconectado'
                : 'Verificar'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setCredModal(true)}>
            <Fingerprint className="h-3.5 w-3.5" />
            Enrolar Credencial
          </Button>
          <Button variant="outline" size="sm" onClick={() => setDeviceModal(true)}>
            <Plus className="h-3.5 w-3.5" />
            Dispositivo
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-border text-xs">
        {(
          [
            ['live', `Control en Tiempo Real (${logs.length})`],
            ['devices', `Dispositivos (${devices.length})`],
            ['credentials', `Credenciales Protegidas (${credentials.length})`],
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

      {tab === 'live' && (
        <div className="space-y-5">
          {/* Reception / Scanner Verification Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              validateAccessMutation.mutate()
            }}
            className="rounded-md border border-border bg-card p-5"
          >
            <h2 className="text-sm font-semibold">Validación de Acceso (Recepción / Lector QR-RFID)</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Escanea el código QR/RFID o digita la cédula del socio para validar su membresía activa.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <Input
                  placeholder="Cédula o lectura RFID / QR..."
                  value={identifierInput}
                  onChange={(e) => setIdentifierInput(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="sm:col-span-2">
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as 'ENTRADA' | 'SALIDA')}
                  className="h-10 w-full rounded border border-input bg-card px-2.5 text-xs"
                >
                  <option value="ENTRADA">ENTRADA</option>
                  <option value="SALIDA">SALIDA</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  className="h-10 w-full rounded border border-input bg-card px-2.5 text-xs"
                >
                  {DEVICE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <Button
                  type="submit"
                  className="h-10 w-full"
                  disabled={validateAccessMutation.isPending}
                >
                  Validar Acceso
                </Button>
              </div>
            </div>
            <label className="mt-3 inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={adminOverride}
                onChange={(e) => setAdminOverride(e.target.checked)}
              />
              <span>Acceso administrativo autorizado (omite bloqueo y registra auditoría)</span>
            </label>
          </form>

          {/* Live Logs Table */}
          <div className="overflow-hidden rounded-md border border-border bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2.5">Cliente</th>
                    <th className="px-4 py-2.5">Método</th>
                    <th className="px-4 py-2.5">Dirección</th>
                    <th className="px-4 py-2.5">Resultado</th>
                    <th className="px-4 py-2.5">Fecha y Hora</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(logs as any[]).map((log) => (
                    <tr key={log.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5">
                        <p className="font-medium">
                          {log.clients
                            ? `${log.clients.first_name} ${log.clients.last_name}`
                            : 'No identificado'}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {log.clients?.document_id || '—'}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">{log.method}</td>
                      <td className="px-4 py-2.5">{log.direction}</td>
                      <td className="px-4 py-2.5">
                        {log.access_granted ? (
                          <Badge variant="default" className="gap-1">
                            <ShieldCheck className="h-3 w-3" />
                            {log.admin_override ? 'Override Admin' : 'Autorizado'}
                          </Badge>
                        ) : (
                          <Badge variant="destructive" className="gap-1">
                            <ShieldOff className="h-3 w-3" />
                            {log.denial_reason || 'Denegado'}
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                        {formatDateTime(log.accessed_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'devices' && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(devices as any[]).length === 0 ? (
            <div className="col-span-full rounded-md border border-border bg-card p-8 text-center text-xs text-muted-foreground">
              Sin dispositivos biométricos configurados. Registra lectores ZKTeco, Hikvision, RFID o
              torniquetes conectados al servicio local en <code className="text-foreground">biometric-bridge/</code>.
            </div>
          ) : (
            (devices as any[]).map((d) => (
              <div key={d.id} className="rounded-md border border-border bg-card p-5 text-xs">
                <div className="flex items-start justify-between">
                  <div>
                    <Badge variant="outline">{d.device_type}</Badge>
                    <h3 className="mt-2 text-sm font-semibold">{d.name}</h3>
                    <p className="text-muted-foreground">
                      {d.manufacturer} {d.model || ''}
                    </p>
                  </div>
                  <Badge variant={d.online ? 'default' : 'secondary'}>
                    {d.online ? 'En línea' : 'Sin enlace'}
                  </Badge>
                </div>
                <div className="mt-4 space-y-1 border-t border-border pt-3 text-muted-foreground">
                  <p>IP: {d.ip_address || '—'}:{d.port || '—'}</p>
                  <p>Ubicación: {d.location || '—'}</p>
                  <p>Salida habilitada: {d.supports_exit ? 'Sí' : 'No'}</p>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'credentials' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Cliente</th>
                  <th className="px-4 py-2.5">Tipo</th>
                  <th className="px-4 py-2.5">ID Hardware</th>
                  <th className="px-4 py-2.5">Hash Protegido (SHA-256)</th>
                  <th className="px-4 py-2.5">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(credentials as any[]).map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5 font-medium">
                      {c.clients?.first_name} {c.clients?.last_name}
                    </td>
                    <td className="px-4 py-2.5">{c.credential_type}</td>
                    <td className="px-4 py-2.5 font-mono">{c.external_device_user_id || '—'}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                      {String(c.protected_token_hash).slice(0, 18)}…
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={c.active ? 'default' : 'secondary'}>
                        {c.active ? 'Activa' : 'Inactiva'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Device Modal */}
      <Modal
        open={deviceModal}
        onClose={() => setDeviceModal(false)}
        title="Registrar Dispositivo Biométrico"
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createDeviceMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Nombre *</label>
              <Input
                value={deviceForm.name}
                onChange={(e) => setDeviceForm({ ...deviceForm, name: e.target.value })}
                placeholder="Torniquete Entrada Principal"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Tipo</label>
              <select
                value={deviceForm.device_type}
                onChange={(e) => setDeviceForm({ ...deviceForm, device_type: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                {DEVICE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium">Fabricante *</label>
              <Input
                value={deviceForm.manufacturer}
                onChange={(e) => setDeviceForm({ ...deviceForm, manufacturer: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">IP Local</label>
              <Input
                value={deviceForm.ip_address}
                onChange={(e) => setDeviceForm({ ...deviceForm, ip_address: e.target.value })}
                placeholder="192.168.1.201"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Puerto</label>
              <Input
                type="number"
                value={deviceForm.port}
                onChange={(e) => setDeviceForm({ ...deviceForm, port: e.target.value })}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Ubicación</label>
              <Input
                value={deviceForm.location}
                onChange={(e) => setDeviceForm({ ...deviceForm, location: e.target.value })}
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deviceForm.supports_exit}
                  onChange={(e) => setDeviceForm({ ...deviceForm, supports_exit: e.target.checked })}
                />
                <span>Registra salidas (bidireccional)</span>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setDeviceModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Guardar Dispositivo</Button>
          </div>
        </form>
      </Modal>

      {/* Enroll Credential Modal */}
      <Modal
        open={credModal}
        onClose={() => setCredModal(false)}
        title="Enrolar Credencial Biométrica / RFID / QR"
        description="Se almacena únicamente el hash SHA-256 e identificador externo del dispositivo."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            enrollCredentialMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Cliente (con consentimiento biométrico) *</label>
            <select
              value={credForm.client_id}
              onChange={(e) => setCredForm({ ...credForm, client_id: e.target.value })}
              required
              className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
            >
              <option value="">Seleccionar cliente...</option>
              {(clients as any[]).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.first_name} {c.last_name} ({c.document_id}){' '}
                  {c.biometric_consent ? '✓' : '— Sin consentimiento'}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Tipo</label>
              <select
                value={credForm.credential_type}
                onChange={(e) => setCredForm({ ...credForm, credential_type: e.target.value })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                {DEVICE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">ID en hardware (ZKTeco/Hikvision)</label>
              <Input
                value={credForm.external_device_user_id}
                onChange={(e) =>
                  setCredForm({ ...credForm, external_device_user_id: e.target.value })
                }
                placeholder="Ej. USER_104"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Código RFID / QR / Token de enrolamiento *</label>
            <Input
              value={credForm.raw_token}
              onChange={(e) => setCredForm({ ...credForm, raw_token: e.target.value })}
              placeholder="Se cifrará con SHA-256 antes de guardar"
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setCredModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Guardar Credencial</Button>
          </div>
        </form>
      </Modal>
      {/* Remote Tablet Facial Enrollment Modal */}
      <Modal
        open={tabletFaceModal}
        onClose={() => setTabletFaceModal(false)}
        title="Registrar Facial en Tablet"
        description="Al confirmar, la cámara se abrirá automáticamente en la Pantalla de Registro de tu tablet para capturar el rostro del cliente."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            requestTabletFaceMutation.mutate(tabletFaceClientId)
          }}
          className="space-y-4 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Cliente a registrar *</label>
            <select
              value={tabletFaceClientId}
              onChange={(e) => setTabletFaceClientId(e.target.value)}
              required
              className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
            >
              <option value="">Seleccionar cliente...</option>
              {(clients as any[]).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.first_name} {c.last_name} ({c.document_id})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setTabletFaceModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={requestTabletFaceMutation.isPending}>
              <ScanFace className="h-3.5 w-3.5" />
              {requestTabletFaceMutation.isPending ? 'Enviando...' : 'Activar Cámara en Tablet'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
