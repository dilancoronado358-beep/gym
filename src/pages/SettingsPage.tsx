import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { ROLE_LABELS } from '@/lib/permissions'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { UserRole } from '@/types/database'

export function SettingsPage() {
  const { activeGym, refreshAuth } = useAuth()
  const [tab, setTab] = useState<'gym' | 'users' | 'audit'>('gym')

  const [gymForm, setGymForm] = useState({
    commercial_name: activeGym?.commercial_name || '',
    tax_id: activeGym?.tax_id || '',
    phone: activeGym?.phone || '',
    address: activeGym?.address || '',
    email: activeGym?.email || '',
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

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Configuración y Auditoría</h1>
        <p className="text-xs text-muted-foreground">
          Información tributaria, usuarios, roles y registro inmutable de auditoría.
        </p>
      </div>

      <div className="flex gap-1 border-b border-border text-xs">
        {(
          [
            ['gym', 'Datos del Gimnasio'],
            ['users', `Usuarios y Roles (${users.length})`],
            ['audit', 'Auditoría de Movimientos'],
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

      {tab === 'users' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5">Usuario</th>
                <th className="px-4 py-2.5">Correo</th>
                <th className="px-4 py-2.5">Rol</th>
                <th className="px-4 py-2.5">Último acceso</th>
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
                      {(Object.keys(ROLE_LABELS) as UserRole[]).map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                    {formatDateTime(u.last_login_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
    </div>
  )
}
