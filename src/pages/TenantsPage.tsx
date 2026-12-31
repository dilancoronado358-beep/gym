import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createClient } from '@supabase/supabase-js'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Copy,
  Dumbbell,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Power,
  RotateCcw,
  ScanLine,
  Timer,
  Trash2,
  UserPlus,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { ROLE_LABELS } from '@/lib/permissions'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import type { UserRole } from '@/types/database'

interface OrgOverview {
  id: string
  commercial_name: string
  tax_id: string | null
  phone: string | null
  address: string | null
  email: string | null
  saas_plan: 'BASICO' | 'PROFESIONAL' | 'EMPRESARIAL'
  currency_code: string
  invite_code: string | null
  active: boolean
  created_at: string
  clients_count: number
  active_memberships_count: number
  users_count: number
}

interface GlobalUserRow {
  id: string
  full_name: string
  email: string
  phone: string | null
  role: UserRole
  gym_id: string | null
  gym_name: string | null
  active: boolean
  last_login_at: string | null
  created_at: string
}

export function TenantsPage() {
  const { user, activeGym, setActiveGymId, refreshAuth } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [tab, setTab] = useState<'orgs' | 'users'>('orgs')

  // New Organization modal
  const [modalOpen, setModalOpen] = useState(false)
  const [switchAfterCreate, setSwitchAfterCreate] = useState(true)
  const [form, setForm] = useState({
    commercial_name: '',
    tax_id: '',
    phone: '',
    email: '',
    address: '',
    saas_plan: 'PROFESIONAL' as 'BASICO' | 'PROFESIONAL' | 'EMPRESARIAL',
    currency_code: 'USD',
  })

  // Add User & Assign to Organization modal
  const [userModalOpen, setUserModalOpen] = useState(false)
  const [changePassOpen, setChangePassOpen] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [deleteOrgTarget, setDeleteOrgTarget] = useState<OrgOverview | null>(null)
  const [resetOrgTarget, setResetOrgTarget] = useState<OrgOverview | null>(null)
  const [keepConfigOnReset, setKeepConfigOnReset] = useState(true)
  const [resetConfirmText, setResetConfirmText] = useState('')
  const [userForm, setUserForm] = useState({
    full_name: '',
    email: '',
    password: '',
    gym_id: '',
    role: 'ADMINISTRADOR' as UserRole,
  })

  const { data: orgs = [], isLoading } = useQuery<OrgOverview[]>({
    queryKey: ['organizations-overview'],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await supabase!.rpc('get_organizations_overview')
      if (error) {
        const { data: fallback } = await supabase!
          .from('gyms')
          .select('*')
          .order('created_at', { ascending: false })
        return ((fallback ?? []) as any[]).map((g) => ({
          ...g,
          invite_code: g.invite_code ?? null,
          clients_count: 0,
          active_memberships_count: 0,
          users_count: 0,
        }))
      }
      return (data ?? []) as OrgOverview[]
    },
  })

  const { data: globalUsers = [], isLoading: loadingUsers } = useQuery<GlobalUserRow[]>({
    queryKey: ['global-system-users'],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await supabase!.rpc('get_all_system_users')
      if (!error && data) return data as GlobalUserRow[]
      const { data: fallback } = await supabase!
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false })
      return ((fallback ?? []) as any[]).map((p) => ({
        ...p,
        gym_name: null,
      })) as GlobalUserRow[]
    },
  })

  const createOrgMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error('Sesión no activa')
      const cleanName = form.commercial_name.trim()
      if (orgs.some((o) => o.commercial_name.trim().toLowerCase() === cleanName.toLowerCase())) {
        throw new Error(`Ya existe una organización llamada "${cleanName}".`)
      }
      const { data, error } = await supabase.rpc('create_organization', {
        p_commercial_name: cleanName,
        p_tax_id: form.tax_id.trim() || null,
        p_phone: form.phone.trim() || null,
        p_address: form.address.trim() || null,
        p_email: form.email.trim() || null,
        p_saas_plan: form.saas_plan,
        p_currency_code: form.currency_code,
      })
      if (error) throw new Error(error.message)
      return data as { id: string; commercial_name: string; invite_code: string }
    },
    onSuccess: async (created) => {
      toast.success(`Organización "${created.commercial_name}" creada desde 0`, {
        description: `Código de invitación: ${created.invite_code}`,
      })
      await refreshAuth()
      queryClient.invalidateQueries({ queryKey: ['organizations-overview'] })
      setModalOpen(false)
      setForm({
        commercial_name: '',
        tax_id: '',
        phone: '',
        email: '',
        address: '',
        saas_plan: 'PROFESIONAL',
        currency_code: 'USD',
      })
      if (switchAfterCreate && created?.id) {
        setActiveGymId(created.id)
        navigate('/')
      }
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const createAndAssignUserMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error('Sesión no activa')
      const email = userForm.email.trim().toLowerCase()
      const fullName = userForm.full_name.trim()
      if (!fullName || !email || userForm.password.length < 6 || !userForm.gym_id) {
        throw new Error('Completa nombre, correo, contraseña (mín. 6 caracteres) y organización')
      }

      // Cliente secundario sin persistencia de sesión para NO cerrar la sesión actual del SuperAdmin
      const tempClient = createClient(
        import.meta.env.VITE_SUPABASE_URL as string,
        import.meta.env.VITE_SUPABASE_ANON_KEY as string,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        },
      )

      const { error: signUpErr } = await tempClient.auth.signUp({
        email,
        password: userForm.password,
        options: {
          data: { full_name: fullName, role: userForm.role },
        },
      })

      // Si el correo ya existía en Auth, continuamos para asignarlo a la organización elegida
      if (signUpErr && !signUpErr.message.toLowerCase().includes('already registered')) {
        throw new Error(signUpErr.message)
      }

      // Asignar usuario a la organización + rol elegidos y confirmar correo automáticamente
      const { error: assignErr } = await supabase.rpc('assign_user_by_email_to_organization', {
        p_email: email,
        p_full_name: fullName,
        p_gym_id: userForm.gym_id,
        p_role: userForm.role,
      })
      if (assignErr) throw new Error(assignErr.message)
    },
    onSuccess: () => {
      const targetOrg = orgs.find((o) => o.id === userForm.gym_id)
      toast.success('Usuario creado y asignado correctamente', {
        description: `${userForm.full_name} → ${targetOrg?.commercial_name || 'Organización'} (${ROLE_LABELS[userForm.role]})`,
      })
      queryClient.invalidateQueries({ queryKey: ['global-system-users'] })
      queryClient.invalidateQueries({ queryKey: ['organizations-overview'] })
      setUserModalOpen(false)
      setUserForm({
        full_name: '',
        email: '',
        password: '',
        gym_id: activeGym?.id ?? orgs[0]?.id ?? '',
        role: 'ADMINISTRADOR',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const reassignUserMutation = useMutation({
    mutationFn: async (payload: {
      profileId: string
      gymId: string | null
      role: UserRole
      active: boolean
    }) => {
      if (!supabase) return
      const { error } = await supabase.rpc('assign_user_to_organization', {
        p_profile_id: payload.profileId,
        p_gym_id: payload.gymId,
        p_role: payload.role,
        p_active: payload.active,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Asignación de usuario actualizada')
      queryClient.invalidateQueries({ queryKey: ['global-system-users'] })
      queryClient.invalidateQueries({ queryKey: ['organizations-overview'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const toggleActiveMutation = useMutation({
    mutationFn: async (org: OrgOverview) => {
      if (!supabase) return
      const { error } = await supabase
        .from('gyms')
        .update({ active: !org.active })
        .eq('id', org.id)
      if (error) throw new Error(error.message)
    },
    onSuccess: async () => {
      toast.success('Estado de la organización actualizado')
      queryClient.invalidateQueries({ queryKey: ['organizations-overview'] })
      await refreshAuth()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const resetOrgMutation = useMutation({
    mutationFn: async (org: OrgOverview) => {
      if (!supabase) throw new Error('Sesión no activa')
      const { data, error } = await supabase.rpc('reset_organization_to_zero', {
        p_gym_id: org.id,
        p_keep_config: keepConfigOnReset,
      })
      if (error) throw new Error(error.message)
      return data as string
    },
    onSuccess: (msg) => {
      toast.success(msg || 'Organización reiniciada en 0')
      setResetOrgTarget(null)
      setResetConfirmText('')
      queryClient.clear()
      queryClient.invalidateQueries({ queryKey: ['organizations-overview'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const changeMyPasswordMutation = useMutation({
    mutationFn: async () => {
      if (!supabase) throw new Error('Sesión no activa')
      if (newPassword.length < 6) {
        throw new Error('La nueva contraseña debe tener al menos 6 caracteres')
      }
      if (newPassword !== confirmPassword) {
        throw new Error('Las contraseñas no coinciden')
      }
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Tu contraseña ha sido actualizada correctamente')
      setChangePassOpen(false)
      setNewPassword('')
      setConfirmPassword('')
      setShowNewPassword(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const sendUserResetMutation = useMutation({
    mutationFn: async (email: string) => {
      if (!supabase) throw new Error('Sesión no activa')
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/login`,
      })
      if (error) throw new Error(error.message)
      return email
    },
    onSuccess: (email) => {
      toast.success(`Enlace de restablecimiento enviado a ${email}`)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteOrgMutation = useMutation({
    mutationFn: async (orgId: string) => {
      if (!supabase) throw new Error('Sesión no activa')
      const { data, error } = await supabase.rpc('delete_organization_safely', {
        p_gym_id: orgId,
      })
      if (error) throw new Error(error.message)
      return data as string
    },
    onSuccess: async (msg) => {
      toast.success(msg || 'Organización eliminada')
      setDeleteOrgTarget(null)
      queryClient.invalidateQueries({ queryKey: ['organizations-overview'] })
      queryClient.invalidateQueries({ queryKey: ['global-system-users'] })
      await refreshAuth()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const enterOrganization = (org: OrgOverview) => {
    setActiveGymId(org.id)
    toast.success(`Cambiado a organización: ${org.commercial_name}`)
    navigate('/')
  }

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    toast.success(`${label} copiado al portapapeles`)
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : ''

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Organizaciones y Usuarios (Multi-Cuenta)</h1>
          <p className="text-xs text-muted-foreground">
            Crea organizaciones desde 0 y asigna usuarios como administradores o cualquier rol por
            organización.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setNewPassword('')
              setConfirmPassword('')
              setChangePassOpen(true)
            }}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Mi Contraseña
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setUserForm({
                full_name: '',
                email: '',
                password: '',
                gym_id: activeGym?.id ?? orgs[0]?.id ?? '',
                role: 'ADMINISTRADOR',
              })
              setUserModalOpen(true)
            }}
          >
            <UserPlus className="h-3.5 w-3.5" />
            Agregar Usuario
          </Button>
          <Button size="sm" onClick={() => setModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Nueva Organización
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar gap-1 border-b border-border text-xs">
        <button
          type="button"
          onClick={() => setTab('orgs')}
          className={`shrink-0 whitespace-nowrap border-b-2 px-4 py-2 font-medium cursor-pointer ${
            tab === 'orgs'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Organizaciones ({orgs.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('users')}
          className={`shrink-0 whitespace-nowrap border-b-2 px-4 py-2 font-medium cursor-pointer ${
            tab === 'users'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Usuarios y Asignaciones ({globalUsers.length})
        </button>
      </div>

      {tab === 'orgs' ? (
        isLoading ? (
          <div className="rounded-md border border-border bg-card p-10 text-center text-xs text-muted-foreground">
            Cargando organizaciones...
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {orgs.map((org) => {
              const isCurrent = activeGym?.id === org.id
              return (
                <div
                  key={org.id}
                  className={`flex flex-col justify-between rounded-md border bg-card p-5 text-xs ${
                    isCurrent ? 'border-foreground ring-1 ring-foreground/15' : 'border-border'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-border bg-secondary">
                          <Building2 className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="truncate text-sm font-semibold text-foreground">
                              {org.commercial_name}
                            </h2>
                            {isCurrent && (
                              <Badge variant="default" className="gap-1">
                                <CheckCircle2 className="h-3 w-3" />
                                Activa
                              </Badge>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                            {org.tax_id ? `RUC: ${org.tax_id}` : 'Sin RUC'} ·{' '}
                            {org.address || 'Sin dirección'}
                          </p>
                        </div>
                      </div>
                      <Badge variant={org.active ? 'outline' : 'destructive'}>
                        {org.active ? org.saas_plan : 'Suspendida'}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-3 divide-x divide-border rounded border border-border bg-muted/30 py-2.5 text-center">
                      <div>
                        <p className="text-base font-semibold tabular-nums">{org.clients_count}</p>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Clientes
                        </p>
                      </div>
                      <div>
                        <p className="text-base font-semibold tabular-nums">
                          {org.active_memberships_count}
                        </p>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Membresías
                        </p>
                      </div>
                      <div>
                        <p className="text-base font-semibold tabular-nums">{org.users_count}</p>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Usuarios
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-border pt-3">
                      {org.invite_code && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">Código de invitación:</span>
                          <button
                            type="button"
                            onClick={() => copyText(org.invite_code!, 'Código de organización')}
                            className="inline-flex items-center gap-1.5 rounded border border-border bg-secondary px-2 py-0.5 font-mono text-xs font-semibold hover:bg-accent cursor-pointer"
                          >
                            {org.invite_code}
                            <Copy className="h-3 w-3 text-muted-foreground" />
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px]"
                          onClick={() => {
                            setUserForm({
                              full_name: '',
                              email: '',
                              password: '',
                              gym_id: org.id,
                              role: 'ADMINISTRADOR',
                            })
                            setUserModalOpen(true)
                          }}
                        >
                          <UserPlus className="h-3 w-3" />
                          Agregar Usuario Aquí
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px]"
                          onClick={() =>
                            copyText(`${origin}/pantalla-registro?org=${org.id}`, 'Enlace Kiosco')
                          }
                        >
                          <ScanLine className="h-3 w-3" />
                          Link Kiosco
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px]"
                          onClick={() =>
                            copyText(`${origin}/mi-rutina?org=${org.id}`, 'Enlace Portal Clientes')
                          }
                        >
                          <Dumbbell className="h-3 w-3" />
                          Link Clientes
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px]"
                          onClick={() =>
                            copyText(`${origin}/temporizador?org=${org.id}`, 'Enlace Temporizador')
                          }
                        >
                          <Timer className="h-3 w-3" />
                          Link Temporizador
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isCurrent && org.active}
                        onClick={() => toggleActiveMutation.mutate(org)}
                        className="gap-1.5 text-muted-foreground"
                      >
                        <Power className="h-3.5 w-3.5" />
                        {org.active ? 'Suspender' : 'Reactivar'}
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setResetOrgTarget(org)
                          setKeepConfigOnReset(true)
                          setResetConfirmText('')
                        }}
                        className="gap-1 text-amber-700 hover:text-amber-800 dark:text-amber-400"
                        title="Borrar datos de prueba y dejar esta organización en 0"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Dejar en 0
                      </Button>

                      {!isCurrent && orgs.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeleteOrgTarget(org)}
                          className="gap-1 text-destructive hover:text-destructive"
                          title="Eliminar organización"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Eliminar
                        </Button>
                      )}
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      variant={isCurrent ? 'outline' : 'default'}
                      onClick={() => enterOrganization(org)}
                    >
                      {isCurrent ? 'Ir al Dashboard' : 'Entrar a esta Organización'}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : (
        /* Global Users & Organization Assignment Tab */
        <div className="space-y-3">
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {loadingUsers ? (
              <div className="rounded-md border border-border bg-card p-8 text-center text-xs text-muted-foreground">
                Cargando usuarios...
              </div>
            ) : (
              globalUsers.map((u) => (
                <div key={u.id} className="rounded-md border border-border bg-card p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{u.full_name}</p>
                      <p className="truncate text-muted-foreground">{u.email}</p>
                    </div>
                    <Badge variant={u.active ? 'default' : 'secondary'}>
                      {u.active ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </div>
                  <div className="grid gap-2">
                    <select
                      value={u.gym_id ?? ''}
                      onChange={(e) =>
                        reassignUserMutation.mutate({
                          profileId: u.id,
                          gymId: e.target.value || null,
                          role: u.role,
                          active: u.active,
                        })
                      }
                      className="h-9 w-full rounded border border-input bg-background px-2.5 text-xs"
                    >
                      <option value="">Sin organización</option>
                      {orgs.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.commercial_name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={u.role}
                      disabled={u.id === user?.id}
                      onChange={(e) =>
                        reassignUserMutation.mutate({
                          profileId: u.id,
                          gymId: u.gym_id,
                          role: e.target.value as UserRole,
                          active: u.active,
                        })
                      }
                      className="h-9 w-full rounded border border-input bg-background px-2.5 text-xs"
                    >
                      {(Object.keys(ROLE_LABELS) as UserRole[]).map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                    {u.id === user?.id ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full"
                        onClick={() => {
                          setNewPassword('')
                          setConfirmPassword('')
                          setChangePassOpen(true)
                        }}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Cambiar mi contraseña
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full"
                        disabled={sendUserResetMutation.isPending}
                        onClick={() => sendUserResetMutation.mutate(u.email)}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Enviar enlace de clave
                      </Button>
                    )}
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
                    <th className="px-4 py-2.5">Usuario</th>
                    <th className="px-4 py-2.5">Organización Asignada</th>
                    <th className="px-4 py-2.5">Rol</th>
                    <th className="px-4 py-2.5">Estado</th>
                    <th className="px-4 py-2.5">Último acceso</th>
                    <th className="px-4 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loadingUsers ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                        Cargando usuarios...
                      </td>
                    </tr>
                  ) : globalUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                        Ejecuta la migración 0010 para administrar usuarios globales.
                      </td>
                    </tr>
                  ) : (
                    globalUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-muted/30">
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-foreground">{u.full_name}</p>
                          <p className="text-[11px] text-muted-foreground">{u.email}</p>
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={u.gym_id ?? ''}
                            onChange={(e) =>
                              reassignUserMutation.mutate({
                                profileId: u.id,
                                gymId: e.target.value || null,
                                role: u.role,
                                active: u.active,
                              })
                            }
                            className="h-8 rounded border border-input bg-card px-2 text-xs"
                          >
                            <option value="">Sin asignar</option>
                            {orgs.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.commercial_name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={u.role}
                            disabled={u.id === user?.id}
                            onChange={(e) =>
                              reassignUserMutation.mutate({
                                profileId: u.id,
                                gymId: u.gym_id,
                                role: e.target.value as UserRole,
                                active: u.active,
                              })
                            }
                            className="h-8 rounded border border-input bg-card px-2 text-xs disabled:opacity-60"
                          >
                            {(Object.keys(ROLE_LABELS) as UserRole[]).map((role) => (
                              <option key={role} value={role}>
                                {ROLE_LABELS[role]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            disabled={u.id === user?.id}
                            onClick={() =>
                              reassignUserMutation.mutate({
                                profileId: u.id,
                                gymId: u.gym_id,
                                role: u.role,
                                active: !u.active,
                              })
                            }
                            className="cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Badge variant={u.active ? 'default' : 'secondary'}>
                              {u.active ? 'Activo' : 'Inactivo'}
                            </Badge>
                          </button>
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                          {formatDateTime(u.last_login_at)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {u.id === user?.id ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-[11px]"
                              onClick={() => {
                                setNewPassword('')
                                setConfirmPassword('')
                                setChangePassOpen(true)
                              }}
                            >
                              <KeyRound className="h-3 w-3" />
                              Cambiar mi clave
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 text-[11px] text-muted-foreground hover:text-foreground"
                              disabled={sendUserResetMutation.isPending}
                              onClick={() => sendUserResetMutation.mutate(u.email)}
                            >
                              <KeyRound className="h-3 w-3" />
                              Restablecer clave
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create New Organization */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Nueva Organización (Desde 0)"
        description="Se creará un espacio completamente independiente sin mezclar datos con otras organizaciones."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (createOrgMutation.isPending) return
            createOrgMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Nombre comercial de la organización *</label>
            <Input
              placeholder="Ej. ENSING Fit Sucursal Sur"
              value={form.commercial_name}
              onChange={(e) => setForm({ ...form, commercial_name: e.target.value })}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">RUC / Identificación tributaria</label>
              <Input
                placeholder="1790012345001"
                value={form.tax_id}
                onChange={(e) => setForm({ ...form, tax_id: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Plan SaaS</label>
              <select
                value={form.saas_plan}
                onChange={(e) =>
                  setForm({
                    ...form,
                    saas_plan: e.target.value as 'BASICO' | 'PROFESIONAL' | 'EMPRESARIAL',
                  })
                }
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="BASICO">Plan Básico</option>
                <option value="PROFESIONAL">Plan Profesional</option>
                <option value="EMPRESARIAL">Plan Empresarial</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Teléfono</label>
              <Input
                placeholder="0991234567"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Correo comercial</label>
              <Input
                type="email"
                placeholder="contacto@organizacion.com"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Dirección</label>
            <Input
              placeholder="Dirección del establecimiento"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>

          <label className="flex items-center gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={switchAfterCreate}
              onChange={(e) => setSwitchAfterCreate(e.target.checked)}
            />
            <span>Entrar automáticamente a esta nueva organización al crearla</span>
          </label>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createOrgMutation.isPending}>
              {createOrgMutation.isPending ? 'Creando...' : 'Crear Organización desde 0'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add User & Assign to Organization */}
      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title="Agregar Usuario y Enviar a Organización"
        description="El usuario quedará vinculado exclusivamente a la organización seleccionada y podrá iniciar sesión de inmediato."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createAndAssignUserMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Nombre completo *</label>
            <Input
              placeholder="Ej. María Gómez"
              value={userForm.full_name}
              onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Correo electrónico *</label>
              <Input
                type="email"
                placeholder="maria@organizacion.com"
                value={userForm.email}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Contraseña inicial *</label>
              <Input
                type="password"
                placeholder="Mínimo 6 caracteres"
                minLength={6}
                value={userForm.password}
                onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Organización destino *</label>
              <select
                value={userForm.gym_id}
                onChange={(e) => setUserForm({ ...userForm, gym_id: e.target.value })}
                required
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                <option value="">Seleccionar organización...</option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.commercial_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium">Rol asignado *</label>
              <select
                value={userForm.role}
                onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
                className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
              >
                {(Object.keys(ROLE_LABELS) as UserRole[]).map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setUserModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createAndAssignUserMutation.isPending}>
              {createAndAssignUserMutation.isPending ? 'Creando usuario...' : 'Crear y Asignar Usuario'}
            </Button>
          </div>
        </form>
      </Modal>
      {/* Modal: Confirm Reset Organization to 0 */}
      <Modal
        open={Boolean(resetOrgTarget)}
        onClose={() => setResetOrgTarget(null)}
        title={`Dejar en 0 — ${resetOrgTarget?.commercial_name || ''}`}
        description="Elimina todos los datos operativos y de prueba de esta organización para arrancarla limpia desde 0."
        maxWidth="sm"
      >
        {resetOrgTarget && (
          <div className="space-y-4 text-xs">
            <div className="rounded border border-amber-500/35 bg-amber-500/10 p-3 text-[11px] text-amber-900 dark:text-amber-300">
              Se eliminarán todos los <strong>clientes, membresías, caja, ingresos, egresos, comprobantes, ventas, inventario, accesos, personal y rutinas</strong> de{' '}
              <strong>{resetOrgTarget.commercial_name}</strong>. La organización y sus usuarios se
              mantendrán intactos.
            </div>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={keepConfigOnReset}
                onChange={(e) => setKeepConfigOnReset(e.target.checked)}
              />
              <span>Conservar planes de membresía y frases diarias configuradas</span>
            </label>

            <div className="space-y-1">
              <label className="font-medium">
                Escribe <strong>{resetOrgTarget.commercial_name}</strong> para confirmar:
              </label>
              <Input
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder={resetOrgTarget.commercial_name}
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="outline" onClick={() => setResetOrgTarget(null)}>
                Cancelar
              </Button>
              <Button
                variant="destructive"
                disabled={
                  resetOrgMutation.isPending ||
                  resetConfirmText.trim().toLowerCase() !==
                    resetOrgTarget.commercial_name.trim().toLowerCase()
                }
                onClick={() => resetOrgMutation.mutate(resetOrgTarget)}
              >
                {resetOrgMutation.isPending ? 'Reiniciando...' : 'Sí, Dejar en 0'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal: Change My Password */}
      <Modal
        open={changePassOpen}
        onClose={() => setChangePassOpen(false)}
        title="Cambiar mi Contraseña"
        description={`Actualiza la contraseña de acceso para ${user?.email || 'tu cuenta'}.`}
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            changeMyPasswordMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Nueva contraseña *</label>
            <div className="relative">
              <Input
                type={showNewPassword ? 'text' : 'password'}
                placeholder="Mínimo 6 caracteres"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={6}
                className="pr-9"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((s) => !s)}
                className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Confirmar nueva contraseña *</label>
            <Input
              type={showNewPassword ? 'text' : 'password'}
              placeholder="Repite la nueva contraseña"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={6}
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setChangePassOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={changeMyPasswordMutation.isPending}>
              {changeMyPasswordMutation.isPending ? 'Actualizando...' : 'Guardar Contraseña'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Confirm Delete Organization */}
      <Modal
        open={Boolean(deleteOrgTarget)}
        onClose={() => setDeleteOrgTarget(null)}
        title="Eliminar Organización"
        description="Esta acción eliminará permanentemente esta organización y todos sus registros."
        maxWidth="sm"
      >
        {deleteOrgTarget && (
          <div className="space-y-4 text-xs">
            <p>
              ¿Estás seguro de eliminar permanentemente la organización{' '}
              <strong>{deleteOrgTarget.commercial_name}</strong>?
            </p>
            <div className="rounded border border-destructive/30 bg-destructive/5 p-3 text-[11px] text-destructive">
              Se eliminarán sus {deleteOrgTarget.clients_count} cliente(s), membresías, movimientos
              de caja e inventario. Las demás organizaciones no se verán afectadas.
            </div>
            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="outline" onClick={() => setDeleteOrgTarget(null)}>
                Cancelar
              </Button>
              <Button
                variant="destructive"
                disabled={deleteOrgMutation.isPending}
                onClick={() => deleteOrgMutation.mutate(deleteOrgTarget.id)}
              >
                {deleteOrgMutation.isPending ? 'Eliminando...' : 'Sí, Eliminar Organización'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
