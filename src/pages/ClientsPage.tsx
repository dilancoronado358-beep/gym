import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Copy,
  Download,
  Edit3,
  Eye,
  FileUp,
  KeyRound,
  Plus,
  RefreshCw,
  ScanFace,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserX,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { exportToExcelCSV } from '@/lib/export'
import { sendHubFaceEnrollRequest } from '@/lib/offlineHub'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime, formatShortDate } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

interface ClientRow {
  id: string
  gym_id: string
  access_code: string
  document_id: string
  first_name: string
  last_name: string
  phone: string | null
  email: string | null
  address: string | null
  birth_date: string | null
  photo_url: string | null
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
  notes: string | null
  status: 'ACTIVO' | 'INACTIVO' | 'SUSPENDIDO'
  biometric_consent: boolean
  registered_at: string
}

const EMPTY_FORM = {
  access_code: '',
  document_id: '',
  first_name: '',
  last_name: '',
  phone: '',
  email: '',
  address: '',
  birth_date: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  notes: '',
  status: 'ACTIVO' as 'ACTIVO' | 'INACTIVO' | 'SUSPENDIDO',
  biometric_consent: false,
}

const PAGE_SIZE = 15

export function ClientsPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('ALL')
  const [page, setPage] = useState(0)

  const [formOpen, setFormOpen] = useState(false)
  const [editingClient, setEditingClient] = useState<ClientRow | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [photoFile, setPhotoFile] = useState<File | null>(null)

  const [detailClient, setDetailClient] = useState<ClientRow | null>(null)
  const [detailTab, setDetailTab] = useState<'memberships' | 'payments' | 'access' | 'docs'>('memberships')
  const [uploadingDoc, setUploadingDoc] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ClientRow | null>(null)

  const { data: clients = [], isLoading } = useQuery<ClientRow[]>({
    queryKey: ['clients', activeGym?.id, search, statusFilter],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      let query = supabase!
        .from('clients')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })

      if (statusFilter !== 'ALL') {
        query = query.eq('status', statusFilter)
      }
      if (search.trim()) {
        const s = search.trim()
        query = query.or(
          `first_name.ilike.%${s}%,last_name.ilike.%${s}%,document_id.ilike.%${s}%,access_code.ilike.%${s}%`,
        )
      }

      const { data, error } = await query
      if (error) throw new Error(error.message)
      return (data ?? []) as ClientRow[]
    },
  })

  // Client 360° details query
  const { data: clientHistory, refetch: refetchHistory } = useQuery({
    queryKey: ['client-detail', detailClient?.id],
    enabled: Boolean(supabase && detailClient?.id),
    queryFn: async () => {
      const [mRes, pRes, aRes, dRes] = await Promise.all([
        supabase!
          .from('memberships')
          .select('id, start_date, end_date, status, price_charged, membership_plans(name)')
          .eq('client_id', detailClient!.id)
          .order('created_at', { ascending: false }),
        supabase!
          .from('payments')
          .select('id, receipt_number, concept, amount, status, paid_at, payment_methods(name)')
          .eq('client_id', detailClient!.id)
          .order('paid_at', { ascending: false }),
        supabase!
          .from('access_logs')
          .select('id, direction, method, access_granted, denial_reason, accessed_at')
          .eq('client_id', detailClient!.id)
          .order('accessed_at', { ascending: false })
          .limit(30),
        supabase!
          .from('client_documents')
          .select('*')
          .eq('client_id', detailClient!.id)
          .order('created_at', { ascending: false }),
      ])
      return {
        memberships: mRes.data ?? [],
        payments: pRes.data ?? [],
        access: aRes.data ?? [],
        docs: dRes.data ?? [],
      }
    },
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no inicializada')
      if (!form.document_id.trim() || !form.first_name.trim() || !form.last_name.trim()) {
        throw new Error('Identificación, nombres y apellidos son obligatorios')
      }

      let photoPath = editingClient?.photo_url ?? null
      if (photoFile) {
        const ext = photoFile.name.split('.').pop() || 'jpg'
        const path = `${activeGym.id}/${form.document_id.trim()}-${Date.now()}.${ext}`
        const { error: upErr } = await supabase.storage
          .from('client-photos')
          .upload(path, photoFile, { upsert: true })
        if (upErr) throw new Error(`Error al subir fotografía: ${upErr.message}`)
        photoPath = path
      }

      const payload = {
        gym_id: activeGym.id,
        access_code: form.access_code.trim().toUpperCase() || null,
        document_id: form.document_id.trim(),
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        birth_date: form.birth_date || null,
        photo_url: photoPath,
        emergency_contact_name: form.emergency_contact_name.trim() || null,
        emergency_contact_phone: form.emergency_contact_phone.trim() || null,
        notes: form.notes.trim() || null,
        status: form.status,
        biometric_consent: form.biometric_consent,
        biometric_consent_at: form.biometric_consent ? new Date().toISOString() : null,
      }

      if (editingClient) {
        const { data, error } = await supabase
          .from('clients')
          .update(payload)
          .eq('id', editingClient.id)
          .select('access_code')
          .single()
        if (error) throw new Error(error.message)
        return data?.access_code as string | undefined
      } else {
        const { data, error } = await supabase
          .from('clients')
          .insert({ ...payload, created_by: user?.id ?? null })
          .select('access_code')
          .single()
        if (error) throw new Error(error.message)
        return data?.access_code as string | undefined
      }
    },
    onSuccess: (assignedCode) => {
      toast.success(
        editingClient
          ? 'Cliente actualizado'
          : `Cliente registrado · Código especial: ${assignedCode || 'Asignado'}`,
      )
      queryClient.invalidateQueries({ queryKey: ['clients'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      setFormOpen(false)
      setEditingClient(null)
      setPhotoFile(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const toggleStatusMutation = useMutation({
    mutationFn: async (client: ClientRow) => {
      const nextStatus = client.status === 'ACTIVO' ? 'INACTIVO' : 'ACTIVO'
      const { error } = await supabase!
        .from('clients')
        .update({ status: nextStatus })
        .eq('id', client.id)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Estado del cliente actualizado')
      queryClient.invalidateQueries({ queryKey: ['clients'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const generateMissingCodesMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const { data, error } = await supabase.rpc('generate_missing_client_codes', {
        p_gym_id: activeGym.id,
      })
      if (error) throw new Error(error.message)
      return Number(data ?? 0)
    },
    onSuccess: (count) => {
      if (count > 0) {
        toast.success(`Se generaron ${count} código(s) nuevo(s)`)
      } else {
        toast.info('Todos los clientes ya tienen código asignado')
      }
      queryClient.invalidateQueries({ queryKey: ['clients'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const regenerateOneCodeMutation = useMutation({
    mutationFn: async (client: ClientRow) => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const newCode = String(Math.floor(100000 + Math.random() * 900000))
      const { error } = await supabase
        .from('clients')
        .update({ access_code: newCode })
        .eq('id', client.id)
      if (error) throw new Error(error.message)
      return newCode
    },
    onSuccess: (newCode) => {
      toast.success(`Código generado: ${newCode}`)
      queryClient.invalidateQueries({ queryKey: ['clients'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const requestTabletFaceMutation = useMutation({
    mutationFn: async (client: ClientRow) => {
      let sentOnline = false
      let sentLocal = false

      if (activeGym?.id) {
        sentLocal = await sendHubFaceEnrollRequest(activeGym.id, {
          request_id: `lan-${Date.now()}`,
          client_id: client.id,
          client_name: `${client.first_name} ${client.last_name}`,
          document_id: client.document_id,
          access_code: client.access_code || '',
          created_at: new Date().toISOString(),
        })
      }

      if (supabase && navigator.onLine) {
        const { error } = await supabase.rpc('request_tablet_face_enrollment', {
          p_client_id: client.id,
        })
        if (!error) sentOnline = true
        else if (!sentLocal) throw new Error(error.message)
      }

      if (!sentOnline && !sentLocal) {
        throw new Error('Sin internet ni Hub Local LAN configurado')
      }
      return { client, sentLocal, sentOnline }
    },
    onSuccess: ({ client, sentLocal, sentOnline }) => {
      toast.success(`Cámara activada en Tablet para ${client.first_name} ${client.last_name}`, {
        description:
          sentLocal && !sentOnline
            ? 'Enviado por Wi-Fi Local (Modo Offline).'
            : 'La Pantalla de Registro ya está lista para capturar su rostro.',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const resetPortalPasswordMutation = useMutation({
    mutationFn: async (client: ClientRow) => {
      if (!supabase) throw new Error('Sesión no activa')
      const { error } = await supabase.rpc('reset_client_portal_password', {
        p_client_id: client.id,
      })
      if (error) throw new Error(error.message)
      return client
    },
    onSuccess: (client) => {
      toast.success(
        `Contraseña del portal restablecida para ${client.first_name}. Podrá crear una nueva al ingresar.`,
      )
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteClientMutation = useMutation({
    mutationFn: async (clientId: string) => {
      if (!supabase) throw new Error('Sesión no activa')
      const { error } = await supabase.rpc('delete_client_safely', {
        p_client_id: clientId,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Cliente eliminado correctamente')
      queryClient.invalidateQueries({ queryKey: ['clients'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      setDeleteTarget(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const handleUploadDocument = async (file: File) => {
    if (!supabase || !activeGym?.id || !detailClient) return
    setUploadingDoc(true)
    try {
      const path = `${activeGym.id}/${detailClient.id}/${Date.now()}-${file.name}`
      const { error: upErr } = await supabase.storage.from('client-documents').upload(path, file)
      if (upErr) throw new Error(upErr.message)

      const { error: dbErr } = await supabase.from('client_documents').insert({
        gym_id: activeGym.id,
        client_id: detailClient.id,
        file_name: file.name,
        file_url: path,
        mime_type: file.type,
        file_size_bytes: file.size,
        uploaded_by: user?.id ?? null,
      })
      if (dbErr) throw new Error(dbErr.message)
      toast.success('Documento adjuntado')
      refetchHistory()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setUploadingDoc(false)
    }
  }

  const handleDownloadDoc = async (path: string) => {
    if (!supabase) return
    const { data, error } = await supabase.storage
      .from('client-documents')
      .createSignedUrl(path, 120)
    if (error || !data?.signedUrl) {
      toast.error('No se pudo generar enlace de descarga')
      return
    }
    window.open(data.signedUrl, '_blank')
  }

  const openCreate = () => {
    setEditingClient(null)
    setForm(EMPTY_FORM)
    setPhotoFile(null)
    setFormOpen(true)
  }

  const openEdit = (client: ClientRow) => {
    setEditingClient(client)
    setForm({
      access_code: client.access_code ?? '',
      document_id: client.document_id,
      first_name: client.first_name,
      last_name: client.last_name,
      phone: client.phone ?? '',
      email: client.email ?? '',
      address: client.address ?? '',
      birth_date: client.birth_date ?? '',
      emergency_contact_name: client.emergency_contact_name ?? '',
      emergency_contact_phone: client.emergency_contact_phone ?? '',
      notes: client.notes ?? '',
      status: client.status,
      biometric_consent: client.biometric_consent,
    })
    setPhotoFile(null)
    setFormOpen(true)
  }

  const handleExport = () => {
    exportToExcelCSV(
      `clientes-${activeGym?.commercial_name || 'gym'}.csv`,
      ['Código Acceso', 'Identificación', 'Nombres', 'Apellidos', 'Teléfono', 'Correo', 'Estado', 'Registro'],
      clients.map((c) => [
        c.access_code,
        c.document_id,
        c.first_name,
        c.last_name,
        c.phone,
        c.email,
        c.status,
        formatDateTime(c.registered_at),
      ]),
    )
    toast.success('Archivo exportado correctamente')
  }

  const totalPages = Math.max(1, Math.ceil(clients.length / PAGE_SIZE))
  const paginated = clients.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Clientes</h1>
          <p className="text-xs text-muted-foreground">
            Directorio de socios, expedientes, consentimiento biométrico e historial.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => generateMissingCodesMutation.mutate()}
            disabled={generateMissingCodesMutation.isPending}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Generar Códigos Faltantes
          </Button>
          <Button variant="outline" size="sm" onClick={handleExport}>
            <Download className="h-3.5 w-3.5" />
            Exportar Excel
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            Nuevo Cliente
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por código, identificación, nombre o apellido..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
            className="h-9 pl-9 text-xs"
          />
        </div>
        <div className="flex overflow-x-auto no-scrollbar rounded border border-border bg-card p-0.5 text-xs">
          {(['ALL', 'ACTIVO', 'INACTIVO', 'SUSPENDIDO'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st)
                setPage(0)
              }}
              className={`shrink-0 rounded-sm px-2.5 py-1 font-medium cursor-pointer ${
                statusFilter === st
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {st === 'ALL' ? 'Todos' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile Cards View */}
      <div className="space-y-3 md:hidden">
        {isLoading ? (
          <div className="rounded-md border border-border bg-card p-8 text-center text-xs text-muted-foreground">
            Cargando clientes...
          </div>
        ) : paginated.length === 0 ? (
          <div className="rounded-md border border-border bg-card p-8 text-center text-xs text-muted-foreground">
            No se encontraron clientes con los criterios actuales.
          </div>
        ) : (
          paginated.map((c) => (
            <div key={c.id} className="rounded-md border border-border bg-card p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {c.first_name} {c.last_name}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    ID: {c.document_id} {c.phone ? `· ${c.phone}` : ''}
                  </p>
                </div>
                <Badge
                  variant={
                    c.status === 'ACTIVO'
                      ? 'default'
                      : c.status === 'SUSPENDIDO'
                        ? 'destructive'
                        : 'secondary'
                  }
                >
                  {c.status}
                </Badge>
              </div>

              <div className="flex items-center justify-between border-t border-border pt-2.5">
                {c.access_code ? (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(c.access_code || '')
                      toast.success(`Código ${c.access_code} copiado`)
                    }}
                    className="inline-flex items-center gap-1.5 rounded border border-border bg-secondary px-2 py-1 font-mono text-xs font-semibold cursor-pointer"
                  >
                    Cód: {c.access_code}
                    <Copy className="h-3 w-3 text-muted-foreground" />
                  </button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => regenerateOneCodeMutation.mutate(c)}
                  >
                    <KeyRound className="h-3 w-3" />
                    Generar código
                  </Button>
                )}

                <div className="inline-flex items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    title="Registrar Facial"
                    onClick={() => requestTabletFaceMutation.mutate(c)}
                  >
                    <ScanFace className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="Ver historial"
                    onClick={() => {
                      setDetailClient(c)
                      setDetailTab('memberships')
                    }}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" title="Editar" onClick={() => openEdit(c)}>
                    <Edit3 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="Eliminar"
                    onClick={() => setDeleteTarget(c)}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Desktop Table */}
      <div className="hidden overflow-hidden rounded-md border border-border bg-card md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-3 font-medium">Código</th>
                <th className="px-4 py-3 font-medium">Identificación</th>
                <th className="px-4 py-3 font-medium">Cliente</th>
                <th className="px-4 py-3 font-medium">Contacto</th>
                <th className="px-4 py-3 font-medium">Estado</th>
                <th className="px-4 py-3 font-medium">Registro</th>
                <th className="px-4 py-3 text-right font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    Cargando clientes...
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    No se encontraron clientes con los criterios actuales.
                  </td>
                </tr>
              ) : (
                paginated.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3">
                      {c.access_code ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(c.access_code || '')
                              toast.success(`Código ${c.access_code} copiado`)
                            }}
                            title="Copiar código especial"
                            className="inline-flex items-center gap-1.5 rounded border border-border bg-secondary px-2 py-0.5 font-mono text-xs font-semibold text-foreground hover:bg-accent cursor-pointer"
                          >
                            {c.access_code}
                            <Copy className="h-3 w-3 text-muted-foreground" />
                          </button>
                          <button
                            type="button"
                            title="Regenerar código"
                            onClick={() => regenerateOneCodeMutation.mutate(c)}
                            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
                          >
                            <RefreshCw className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => regenerateOneCodeMutation.mutate(c)}
                        >
                          <KeyRound className="h-3 w-3" />
                          Generar
                        </Button>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{c.document_id}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">
                        {c.first_name} {c.last_name}
                      </p>
                      {c.biometric_consent && (
                        <span className="text-[10px] text-muted-foreground">
                          Consentimiento biométrico
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <p>{c.phone || '—'}</p>
                      <p className="text-[11px]">{c.email || ''}</p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          c.status === 'ACTIVO'
                            ? 'default'
                            : c.status === 'SUSPENDIDO'
                              ? 'destructive'
                              : 'secondary'
                        }
                      >
                        {c.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground tabular-nums">
                      {formatShortDate(c.registered_at)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Restablecer contraseña del Portal de Clientes"
                          onClick={() => resetPortalPasswordMutation.mutate(c)}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Registrar Facial en Tablet"
                          onClick={() => requestTabletFaceMutation.mutate(c)}
                        >
                          <ScanFace className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Ver historial completo"
                          onClick={() => {
                            setDetailClient(c)
                            setDetailTab('memberships')
                          }}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Editar"
                          onClick={() => openEdit(c)}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title={c.status === 'ACTIVO' ? 'Desactivar' : 'Activar'}
                          onClick={() => toggleStatusMutation.mutate(c)}
                        >
                          {c.status === 'ACTIVO' ? (
                            <UserX className="h-3.5 w-3.5" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Eliminar cliente"
                          onClick={() => setDeleteTarget(c)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          <span>
            {clients.length} cliente(s) · Página {page + 1} de {totalPages}
          </span>
          <div className="flex gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              Anterior
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Siguiente
            </Button>
          </div>
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingClient ? 'Editar Cliente' : 'Registrar Nuevo Cliente'}
        description="Completa los datos personales y de contacto del socio."
        maxWidth="xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            saveMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <label className="font-medium">Código especial (auto)</label>
              <div className="flex gap-1.5">
                <Input
                  value={form.access_code}
                  onChange={(e) => setForm({ ...form, access_code: e.target.value.toUpperCase() })}
                  placeholder="Automático 6 dígitos"
                  className="font-mono"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 shrink-0"
                  title="Generar código aleatorio"
                  onClick={() =>
                    setForm({
                      ...form,
                      access_code: String(Math.floor(100000 + Math.random() * 900000)),
                    })
                  }
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Identificación / Cédula *</label>
              <Input
                value={form.document_id}
                onChange={(e) => setForm({ ...form, document_id: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Nombres *</label>
              <Input
                value={form.first_name}
                onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Apellidos *</label>
              <Input
                value={form.last_name}
                onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium">Teléfono</label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Correo electrónico</label>
              <Input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Fecha de nacimiento</label>
              <Input
                type="date"
                value={form.birth_date}
                onChange={(e) => setForm({ ...form, birth_date: e.target.value })}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Dirección</label>
              <Input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Estado</label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as 'ACTIVO' | 'INACTIVO' | 'SUSPENDIDO' })
                }
                className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm"
              >
                <option value="ACTIVO">ACTIVO</option>
                <option value="INACTIVO">INACTIVO</option>
                <option value="SUSPENDIDO">SUSPENDIDO</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Contacto de emergencia (Nombre)</label>
              <Input
                value={form.emergency_contact_name}
                onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Teléfono de emergencia</label>
              <Input
                value={form.emergency_contact_phone}
                onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Fotografía del cliente</label>
              <label className="flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-input px-3 text-muted-foreground hover:bg-secondary">
                <Upload className="h-4 w-4" />
                <span className="truncate">{photoFile ? photoFile.name : 'Seleccionar imagen'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.biometric_consent}
                  onChange={(e) => setForm({ ...form, biometric_consent: e.target.checked })}
                  className="h-4 w-4"
                />
                <span>El cliente autoriza el uso de identificación biométrica</span>
              </label>
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Observaciones</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-lg border border-input bg-card p-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Guardando...' : 'Guardar Cliente'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Client 360° Detail Modal */}
      <Modal
        open={Boolean(detailClient)}
        onClose={() => setDetailClient(null)}
        title={detailClient ? `${detailClient.first_name} ${detailClient.last_name}` : ''}
        description={
          detailClient
            ? `Código: ${detailClient.access_code || '—'} · ID: ${detailClient.document_id} · ${detailClient.phone || 'Sin teléfono'}`
            : ''
        }
        maxWidth="2xl"
      >
        {detailClient && (
          <div className="space-y-4 text-xs">
            <div className="grid gap-3 rounded border border-border bg-muted/30 p-3 sm:grid-cols-3">
              <div>
                <span className="text-muted-foreground">Emergencia</span>
                <p className="font-medium">
                  {detailClient.emergency_contact_name || '—'}{' '}
                  {detailClient.emergency_contact_phone ? `(${detailClient.emergency_contact_phone})` : ''}
                </p>
              </div>
              <div>
                <span className="text-muted-foreground">Dirección</span>
                <p className="font-medium">{detailClient.address || '—'}</p>
              </div>
              <div>
                <span className="text-muted-foreground">Observaciones</span>
                <p className="font-medium">{detailClient.notes || '—'}</p>
              </div>
            </div>

            <div className="flex gap-1 border-b border-border">
              {(
                [
                  ['memberships', 'Membresías'],
                  ['payments', 'Pagos'],
                  ['access', 'Accesos'],
                  ['docs', 'Documentos'],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setDetailTab(tab)}
                  className={`border-b-2 px-3 py-2 font-medium cursor-pointer ${
                    detailTab === tab
                      ? 'border-foreground text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {detailTab === 'memberships' && (
              <div className="space-y-2">
                {(clientHistory?.memberships ?? []).length === 0 ? (
                  <p className="py-6 text-center text-muted-foreground">Sin membresías registradas.</p>
                ) : (
                  (clientHistory?.memberships as any[]).map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded border border-border p-3"
                    >
                      <div>
                        <p className="font-semibold">{m.membership_plans?.name || 'Plan'}</p>
                        <p className="text-muted-foreground">
                          {m.start_date} → {m.end_date}
                        </p>
                      </div>
                      <div className="text-right">
                        <Badge variant={m.status === 'ACTIVA' ? 'default' : 'secondary'}>
                          {m.status}
                        </Badge>
                        <p className="mt-1 font-semibold tabular-nums">
                          {formatCurrency(Number(m.price_charged), currency)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === 'payments' && (
              <div className="space-y-2">
                {(clientHistory?.payments ?? []).length === 0 ? (
                  <p className="py-6 text-center text-muted-foreground">Sin pagos registrados.</p>
                ) : (
                  (clientHistory?.payments as any[]).map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded border border-border p-3"
                    >
                      <div>
                        <p className="font-semibold">
                          {p.receipt_number} · {p.concept}
                        </p>
                        <p className="text-muted-foreground">
                          {p.payment_methods?.name} · {formatDateTime(p.paid_at)}
                        </p>
                      </div>
                      <p className="font-semibold tabular-nums">
                        {formatCurrency(Number(p.amount), currency)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === 'access' && (
              <div className="space-y-2">
                {(clientHistory?.access ?? []).length === 0 ? (
                  <p className="py-6 text-center text-muted-foreground">Sin accesos registrados.</p>
                ) : (
                  (clientHistory?.access as any[]).map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded border border-border p-2.5"
                    >
                      <span>
                        {a.direction} · {a.method}
                      </span>
                      <div className="flex items-center gap-2">
                        <Badge variant={a.access_granted ? 'default' : 'destructive'}>
                          {a.access_granted ? 'Autorizado' : a.denial_reason || 'Denegado'}
                        </Badge>
                        <span className="text-muted-foreground tabular-nums">
                          {formatDateTime(a.accessed_at)}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === 'docs' && (
              <div className="space-y-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded border border-border bg-secondary px-3 py-2 font-medium hover:bg-accent">
                  <FileUp className="h-3.5 w-3.5" />
                  {uploadingDoc ? 'Subiendo...' : 'Adjuntar documento (PDF / Imagen)'}
                  <input
                    type="file"
                    className="hidden"
                    disabled={uploadingDoc}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) handleUploadDocument(f)
                    }}
                  />
                </label>
                {(clientHistory?.docs ?? []).length === 0 ? (
                  <p className="py-4 text-center text-muted-foreground">
                    Sin documentos adjuntos.
                  </p>
                ) : (
                  (clientHistory?.docs as any[]).map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between rounded border border-border p-2.5"
                    >
                      <div>
                        <p className="font-medium">{d.file_name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatDateTime(d.created_at)}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDownloadDoc(d.file_url)}
                      >
                        Descargar
                      </Button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Eliminar Cliente"
        description="Esta acción eliminará el expediente del cliente y conservará el historial contable de pagos."
        maxWidth="sm"
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs">
            <p>
              ¿Confirmas que deseas eliminar a{' '}
              <strong>
                {deleteTarget.first_name} {deleteTarget.last_name}
              </strong>{' '}
              (ID: <span className="font-mono">{deleteTarget.document_id}</span>)?
            </p>
            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="outline" onClick={() => setDeleteTarget(null)}>
                Cancelar
              </Button>
              <Button
                variant="destructive"
                disabled={deleteClientMutation.isPending}
                onClick={() => deleteClientMutation.mutate(deleteTarget.id)}
              >
                {deleteClientMutation.isPending ? 'Eliminando...' : 'Eliminar Cliente'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
