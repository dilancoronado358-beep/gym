import { useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Edit3, Plus, Quote, Trash2, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { ROLE_LABELS } from '@/lib/permissions'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { OfflineHubTab } from '@/components/settings/OfflineHubTab'
import { TimerSettingsTab } from '@/components/settings/TimerSettingsTab'
import type { UserRole } from '@/types/database'

interface DailyPhraseRow {
  id: string
  gym_id: string
  phrase: string
  author: string | null
  scheduled_date: string | null
  active: boolean
  sort_order: number
  created_at: string
}

export function SettingsPage() {
  const { activeGym, user, profile, refreshAuth } = useAuth()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'gym' | 'timer' | 'offline' | 'phrases' | 'users' | 'audit'>('gym')

  const [gymForm, setGymForm] = useState({
    commercial_name: activeGym?.commercial_name || '',
    tax_id: activeGym?.tax_id || '',
    phone: activeGym?.phone || '',
    address: activeGym?.address || '',
    email: activeGym?.email || '',
  })

  const [phraseModal, setPhraseModal] = useState(false)
  const [editingPhrase, setEditingPhrase] = useState<DailyPhraseRow | null>(null)
  const [deleteUserTarget, setDeleteUserTarget] = useState<any | null>(null)
  const [createUserModal, setCreateUserModal] = useState(false)
  const [newUserForm, setNewUserForm] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'RECEPCIONISTA' as UserRole,
  })
  const [phraseForm, setPhraseForm] = useState({
    phrase: '',
    author: '',
    scheduled_date: '',
    active: true,
  })

  const { data: users = [], refetch: refetchUsers } = useQuery({
    queryKey: ['gym-users', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('profiles')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('full_name')
      return data ?? []
    },
  })

  const { data: phrases = [] } = useQuery<DailyPhraseRow[]>({
    queryKey: ['daily-phrases', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('daily_phrases')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true })
      if (error) throw new Error(error.message)
      return (data ?? []) as DailyPhraseRow[]
    },
  })

  const { data: auditLogs = [] } = useQuery({
    queryKey: ['audit-logs', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id && tab === 'audit'),
    queryFn: async () => {
      const { data } = await supabase!
        .from('audit_logs')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })
        .limit(80)
      return data ?? []
    },
  })

  const saveGymMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const { error } = await supabase
        .from('gyms')
        .update({
          commercial_name: gymForm.commercial_name.trim(),
          tax_id: gymForm.tax_id.trim() || null,
          phone: gymForm.phone.trim() || null,
          address: gymForm.address.trim() || null,
          email: gymForm.email.trim() || null,
        })
        .eq('id', activeGym.id)
      if (error) throw new Error(error.message)
    },
    onSuccess: async () => {
      toast.success('Configuración del gimnasio guardada')
      await refreshAuth()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const savePhraseMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      if (!phraseForm.phrase.trim()) throw new Error('Escribe el texto de la frase')

      const payload = {
        gym_id: activeGym.id,
        phrase: phraseForm.phrase.trim(),
        author: phraseForm.author.trim() || null,
        scheduled_date: phraseForm.scheduled_date || null,
        active: phraseForm.active,
        updated_at: new Date().toISOString(),
      }

      if (editingPhrase) {
        const { error } = await supabase
          .from('daily_phrases')
          .update(payload)
          .eq('id', editingPhrase.id)
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase.from('daily_phrases').insert({
          ...payload,
          sort_order: phrases.length + 1,
          created_by: user?.id ?? null,
        })
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success(editingPhrase ? 'Frase actualizada' : 'Frase agregada')
      queryClient.invalidateQueries({ queryKey: ['daily-phrases'] })
      setPhraseModal(false)
      setEditingPhrase(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deletePhraseMutation = useMutation({
    mutationFn: async (id: string) => {
      if (!supabase) return
      const { error } = await supabase.from('daily_phrases').delete().eq('id', id)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Frase eliminada')
      queryClient.invalidateQueries({ queryKey: ['daily-phrases'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateUserRole = async (profileId: string, role: UserRole) => {
    if (!supabase) return
    const { error } = await supabase.from('profiles').update({ role }).eq('id', profileId)
    if (error) {
      toast.error(error.message)
    } else {
      toast.success('Rol actualizado')
      refetchUsers()
    }
  }

  const createPlatformUserMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const fullName = newUserForm.full_name.trim()
      const email = newUserForm.email.trim().toLowerCase()
      if (!fullName || !email || newUserForm.password.length < 6) {
        throw new Error('Completa nombre, correo y contraseña (mín. 6 caracteres)')
      }

      // Cliente secundario sin persistencia para no cerrar la sesión del administrador actual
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
        password: newUserForm.password,
        options: { data: { full_name: fullName, role: newUserForm.role } },
      })
      if (signUpErr && !signUpErr.message.toLowerCase().includes('already registered')) {
        throw new Error(signUpErr.message)
      }

      const { error: assignErr } = await supabase.rpc('assign_user_by_email_to_organization', {
        p_email: email,
        p_full_name: fullName,
        p_gym_id: activeGym.id,
        p_role: newUserForm.role,
      })
      if (assignErr) throw new Error(assignErr.message)
    },
    onSuccess: () => {
      toast.success(`Usuario ${newUserForm.full_name} creado para ${activeGym?.commercial_name}`)
      setCreateUserModal(false)
      setNewUserForm({ full_name: '', email: '', password: '', role: 'RECEPCIONISTA' })
      refetchUsers()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteUserMutation = useMutation({
    mutationFn: async (profileId: string) => {
      if (!supabase) throw new Error('Sesión no activa')
      const { data, error } = await supabase.rpc('delete_gym_user', {
        p_profile_id: profileId,
      })
      if (error) throw new Error(error.message)
      return data as string
    },
    onSuccess: (msg) => {
      toast.success(msg || 'Usuario eliminado')
      setDeleteUserTarget(null)
      refetchUsers()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Calcular qué frase corresponde al día de hoy (misma lógica determinística que el RPC)
  const todayStr = new Date().toISOString().slice(0, 10)
  const scheduledToday = phrases.find((p) => p.active && p.scheduled_date === todayStr)
  const rotatingPool = phrases.filter((p) => p.active && !p.scheduled_date)
  const daysSinceEpoch = Math.floor(
    (new Date(`${todayStr}T00:00:00Z`).getTime() - new Date('2025-01-01T00:00:00Z').getTime()) /
      86_400_000,
  )
  const todaysPhrase =
    scheduledToday ??
    (rotatingPool.length > 0
      ? rotatingPool[((daysSinceEpoch % rotatingPool.length) + rotatingPool.length) % rotatingPool.length]
      : null)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Configuración y Auditoría</h1>
        <p className="text-xs text-muted-foreground">
          Datos del gimnasio, frases diarias de la pantalla de registro, usuarios y auditoría.
        </p>
      </div>

      <div className="flex overflow-x-auto no-scrollbar gap-1 border-b border-border text-xs">
        {(
          [
            ['gym', 'Datos del Gimnasio'],
            ['timer', 'Temporizador'],
            ['offline', 'Modo Offline / Hub'],
            ['phrases', `Frases Diarias (${phrases.length})`],
            ['users', `Usuarios y Roles (${users.length})`],
            ['audit', 'Auditoría de Movimientos'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`shrink-0 whitespace-nowrap border-b-2 px-4 py-2 font-medium cursor-pointer ${
              tab === k
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'timer' && <TimerSettingsTab />}
      {tab === 'offline' && <OfflineHubTab />}

      {tab === 'gym' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            saveGymMutation.mutate()
          }}
          className="max-w-xl rounded-md border border-border bg-card p-6 space-y-4 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Nombre comercial *</label>
            <Input
              value={gymForm.commercial_name}
              onChange={(e) => setGymForm({ ...gymForm, commercial_name: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">RUC / Identificación tributaria</label>
              <Input
                value={gymForm.tax_id}
                onChange={(e) => setGymForm({ ...gymForm, tax_id: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Teléfono</label>
              <Input
                value={gymForm.phone}
                onChange={(e) => setGymForm({ ...gymForm, phone: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Correo comercial</label>
            <Input
              type="email"
              value={gymForm.email}
              onChange={(e) => setGymForm({ ...gymForm, email: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Dirección</label>
            <Input
              value={gymForm.address}
              onChange={(e) => setGymForm({ ...gymForm, address: e.target.value })}
            />
          </div>
          <Button type="submit" disabled={saveGymMutation.isPending}>
            Guardar Cambios
          </Button>
        </form>
      )}

      {tab === 'phrases' && (
        <div className="space-y-5">
          {/* Today's Preview */}
          <div className="rounded-md border border-border bg-card p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <Quote className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Frase activa hoy ({todayStr}) — Rota automáticamente cada día
                  </p>
                  <p className="mt-1 text-base font-semibold text-foreground">
                    {todaysPhrase ? `“${todaysPhrase.phrase}”` : 'Sin frases activas registradas.'}
                  </p>
                  {todaysPhrase?.author && (
                    <p className="mt-0.5 text-xs text-muted-foreground">— {todaysPhrase.author}</p>
                  )}
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  setEditingPhrase(null)
                  setPhraseForm({ phrase: '', author: activeGym?.commercial_name || '', scheduled_date: '', active: true })
                  setPhraseModal(true)
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Nueva Frase
              </Button>
            </div>
          </div>

          {/* Phrases List */}
          <div className="overflow-hidden rounded-md border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Frase</th>
                  <th className="px-4 py-2.5">Programación</th>
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-4 py-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {phrases.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                      Agrega varias frases para que cada día aparezca una diferente al registrar entrada.
                    </td>
                  </tr>
                ) : (
                  phrases.map((p) => (
                    <tr key={p.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">“{p.phrase}”</p>
                        {p.author && (
                          <p className="text-[11px] text-muted-foreground">— {p.author}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {p.scheduled_date ? (
                          <Badge variant="outline">Fecha fija: {p.scheduled_date}</Badge>
                        ) : (
                          <span>Rotación diaria automática</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={p.active ? 'default' : 'secondary'}>
                          {p.active ? 'Activa' : 'Inactiva'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Editar frase"
                            onClick={() => {
                              setEditingPhrase(p)
                              setPhraseForm({
                                phrase: p.phrase,
                                author: p.author ?? '',
                                scheduled_date: p.scheduled_date ?? '',
                                active: p.active,
                              })
                              setPhraseModal(true)
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Eliminar frase"
                            onClick={() => deletePhraseMutation.mutate(p.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              Cuentas con acceso al sistema para <strong>{activeGym?.commercial_name}</strong>.
            </p>
            <Button size="sm" onClick={() => setCreateUserModal(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              Crear Usuario de Plataforma
            </Button>
          </div>

          <div className="overflow-hidden rounded-md border border-border bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2.5">Usuario</th>
                    <th className="px-4 py-2.5">Correo</th>
                    <th className="px-4 py-2.5">Rol</th>
                    <th className="px-4 py-2.5">Último acceso</th>
                    <th className="px-4 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(users as any[]).map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-2.5 font-medium">{u.full_name}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{u.email}</td>
                      <td className="px-4 py-2.5">
                        <select
                          value={u.role}
                          onChange={(e) => updateUserRole(u.id, e.target.value as UserRole)}
                          className="h-8 rounded border border-input bg-card px-2 text-xs"
                        >
                          {(Object.keys(ROLE_LABELS) as UserRole[])
                            .filter((r) => profile?.role === 'SUPERADMIN' || r !== 'SUPERADMIN')
                            .map((role) => (
                              <option key={role} value={role}>
                                {ROLE_LABELS[role]}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                        {formatDateTime(u.last_login_at)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={u.id === user?.id}
                          title={
                            u.id === user?.id ? 'No puedes eliminarte a ti mismo' : 'Eliminar usuario'
                          }
                          onClick={() => setDeleteUserTarget(u)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5">Fecha</th>
                <th className="px-4 py-2.5">Tabla</th>
                <th className="px-4 py-2.5">Acción</th>
                <th className="px-4 py-2.5">Registro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(auditLogs as any[]).map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                    {formatDateTime(a.created_at)}
                  </td>
                  <td className="px-4 py-2.5 font-mono">{a.table_name}</td>
                  <td className="px-4 py-2.5">
                    <Badge variant="outline">{a.action}</Badge>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                    {a.record_id || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Phrase Modal */}
      <Modal
        open={phraseModal}
        onClose={() => setPhraseModal(false)}
        title={editingPhrase ? 'Editar Frase Diaria' : 'Nueva Frase Diaria'}
        description="Si dejas la fecha vacía, la frase rotará automáticamente cada día en la Pantalla de Registro."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            savePhraseMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Frase motivacional o mensaje *</label>
            <textarea
              rows={3}
              required
              value={phraseForm.phrase}
              onChange={(e) => setPhraseForm({ ...phraseForm, phrase: e.target.value })}
              placeholder="Ej. La disciplina de hoy construye los resultados de mañana."
              className="w-full rounded border border-input bg-card p-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Autor / Firma (opcional)</label>
              <Input
                value={phraseForm.author}
                onChange={(e) => setPhraseForm({ ...phraseForm, author: e.target.value })}
                placeholder={activeGym?.commercial_name || 'ENSING Fit'}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Fecha específica (opcional)</label>
              <Input
                type="date"
                value={phraseForm.scheduled_date}
                onChange={(e) => setPhraseForm({ ...phraseForm, scheduled_date: e.target.value })}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={phraseForm.active}
              onChange={(e) => setPhraseForm({ ...phraseForm, active: e.target.checked })}
            />
            <span>Frase activa para mostrar en Pantalla de Registro</span>
          </label>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setPhraseModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savePhraseMutation.isPending}>
              Guardar Frase
            </Button>
          </div>
        </form>
      </Modal>
      {/* Create Platform User Modal */}
      <Modal
        open={createUserModal}
        onClose={() => setCreateUserModal(false)}
        title={`Crear Usuario de Plataforma — ${activeGym?.commercial_name || ''}`}
        description="Crea una cuenta con acceso directo a esta organización y al rol asignado."
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createPlatformUserMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Nombre completo *</label>
            <Input
              placeholder="Ej. Andrea Torres"
              value={newUserForm.full_name}
              onChange={(e) => setNewUserForm({ ...newUserForm, full_name: e.target.value })}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Correo electrónico *</label>
              <Input
                type="email"
                placeholder="andrea@gimnasio.com"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Contraseña inicial *</label>
              <Input
                type="password"
                minLength={6}
                placeholder="Mínimo 6 caracteres"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Rol en la plataforma *</label>
            <select
              value={newUserForm.role}
              onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value as UserRole })}
              className="h-10 w-full rounded border border-input bg-card px-3 text-xs"
            >
              {(Object.keys(ROLE_LABELS) as UserRole[])
                .filter((r) => profile?.role === 'SUPERADMIN' || r !== 'SUPERADMIN')
                .map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setCreateUserModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createPlatformUserMutation.isPending}>
              {createPlatformUserMutation.isPending ? 'Creando...' : 'Crear Usuario'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete User Confirmation Modal */}
      <Modal
        open={Boolean(deleteUserTarget)}
        onClose={() => setDeleteUserTarget(null)}
        title="Eliminar Usuario del Gimnasio"
        description="Se revocará su acceso inmediatamente conservando el historial de auditoría."
        maxWidth="sm"
      >
        {deleteUserTarget && (
          <div className="space-y-4 text-xs">
            <p>
              ¿Confirmas que deseas eliminar a <strong>{deleteUserTarget.full_name}</strong> (
              {deleteUserTarget.email})?
            </p>
            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="outline" onClick={() => setDeleteUserTarget(null)}>
                Cancelar
              </Button>
              <Button
                variant="destructive"
                disabled={deleteUserMutation.isPending}
                onClick={() => deleteUserMutation.mutate(deleteUserTarget.id)}
              >
                {deleteUserMutation.isPending ? 'Eliminando...' : 'Eliminar Usuario'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
