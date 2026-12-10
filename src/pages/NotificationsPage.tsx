import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRing, Send } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function NotificationsPage() {
  const { activeGym } = useAuth()
  const queryClient = useQueryClient()

  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [channel, setChannel] = useState<'SISTEMA' | 'EMAIL' | 'WHATSAPP'>('SISTEMA')

  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications-page', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('notifications')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('created_at', { ascending: false })
        .limit(60)
      return data ?? []
    },
  })

  const sendMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const { error } = await supabase.from('notifications').insert({
        gym_id: activeGym.id,
        channel,
        title: title.trim(),
        message: message.trim(),
        severity: 'info',
        sent_at: new Date().toISOString(),
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Notificación registrada')
      setTitle('')
      setMessage('')
      queryClient.invalidateQueries({ queryKey: ['notifications-page'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const generateExpiringAlertsMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return 0
      const today = new Date().toISOString().slice(0, 10)
      const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
      const { data: expiring } = await supabase
        .from('memberships')
        .select('id, end_date, client_id, clients(first_name, last_name)')
        .eq('gym_id', activeGym.id)
        .eq('status', 'ACTIVA')
        .gte('end_date', today)
        .lte('end_date', in7)

      const list = (expiring ?? []) as any[]
      for (const m of list) {
        await supabase.from('notifications').insert({
          gym_id: activeGym.id,
          client_id: m.client_id,
          channel: 'SISTEMA',
          title: 'Membresía próxima a vencer',
          message: `${m.clients?.first_name} ${m.clients?.last_name} vence el ${m.end_date}.`,
          severity: 'warning',
        })
      }
      return list.length
    },
    onSuccess: (count) => {
      toast.success(`${count} alerta(s) de vencimiento generada(s)`)
      queryClient.invalidateQueries({ queryKey: ['notifications-page'] })
    },
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Notificaciones</h1>
          <p className="text-xs text-muted-foreground">
            Alertas internas, vencimientos y preparación de canales WhatsApp Business / Email.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => generateExpiringAlertsMutation.mutate()}
          disabled={generateExpiringAlertsMutation.isPending}
        >
          <BellRing className="h-3.5 w-3.5" />
          Generar Alertas de Vencimiento
        </Button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          sendMutation.mutate()
        }}
        className="rounded-md border border-border bg-card p-5 space-y-3 text-xs"
      >
        <h2 className="text-sm font-semibold">Enviar Aviso / Recordatorio</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input
            placeholder="Título del aviso *"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value as 'SISTEMA' | 'EMAIL' | 'WHATSAPP')}
            className="h-10 rounded border border-input bg-card px-3 text-xs"
          >
            <option value="SISTEMA">Notificación Interna</option>
            <option value="WHATSAPP">WhatsApp Business (Cola)</option>
            <option value="EMAIL">Correo Electrónico (Cola)</option>
          </select>
          <Button type="submit" disabled={sendMutation.isPending}>
            <Send className="h-3.5 w-3.5" />
            Emitir Notificación
          </Button>
        </div>
        <Input
          placeholder="Mensaje del recordatorio o promoción *"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
        />
      </form>

      <div className="rounded-md border border-border bg-card divide-y divide-border">
        {(notifications as any[]).length === 0 ? (
          <p className="py-10 text-center text-xs text-muted-foreground">
            Sin notificaciones registradas.
          </p>
        ) : (
          (notifications as any[]).map((n) => (
            <div key={n.id} className="flex items-start justify-between gap-4 px-5 py-3 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{n.title}</span>
                  <Badge variant="outline">{n.channel}</Badge>
                </div>
                <p className="mt-0.5 text-muted-foreground">{n.message}</p>
              </div>
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                {formatDateTime(n.created_at)}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
