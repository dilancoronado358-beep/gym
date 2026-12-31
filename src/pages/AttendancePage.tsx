import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useAuth } from '@/contexts/AuthContext'
import { exportToExcelCSV } from '@/lib/export'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'

export function AttendancePage() {
  const { activeGym } = useAuth()
  const [periodDays, setPeriodDays] = useState<1 | 7 | 30>(30)

  const { data: logs = [] } = useQuery({
    queryKey: ['attendance-logs', activeGym?.id, periodDays],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const since = new Date()
      since.setDate(since.getDate() - periodDays)
      const { data } = await supabase!
        .from('access_logs')
        .select('id, client_id, direction, access_granted, accessed_at, clients(first_name, last_name, document_id)')
        .eq('gym_id', activeGym!.id)
        .eq('access_granted', true)
        .gte('accessed_at', since.toISOString())
        .order('accessed_at', { ascending: false })
      return data ?? []
    },
  })

  const { data: activeClients = [] } = useQuery({
    queryKey: ['attendance-active-clients', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('clients')
        .select('id, first_name, last_name, document_id, phone')
        .eq('gym_id', activeGym!.id)
        .eq('status', 'ACTIVO')
      return data ?? []
    },
  })

  const analytics = useMemo(() => {
    const entries = (logs as any[]).filter((l) => l.direction === 'ENTRADA')
    const byHour = Array.from({ length: 19 }, (_, i) => ({
      hour: `${String(i + 5).padStart(2, '0')}:00`,
      count: 0,
    }))
    const clientCounts = new Map<
      string,
      { name: string; doc: string; visits: number; daysSet: Set<string> }
    >()

    for (const e of entries) {
      const dt = new Date(e.accessed_at)
      const h = dt.getHours()
      if (h >= 5 && h <= 23) byHour[h - 5].count++
      if (e.client_id && e.clients) {
        const dayKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
          dt.getDate(),
        ).padStart(2, '0')}`
        const cur = clientCounts.get(e.client_id) ?? {
          name: `${e.clients.first_name} ${e.clients.last_name}`,
          doc: e.clients.document_id,
          visits: 0,
          daysSet: new Set<string>(),
        }
        cur.visits++
        cur.daysSet.add(dayKey)
        clientCounts.set(e.client_id, cur)
      }
    }

    const topClients = Array.from(clientCounts.values())
      .map((c) => ({
        name: c.name,
        doc: c.doc,
        days: c.daysSet.size,
        visits: c.visits,
      }))
      .sort((a, b) => b.days - a.days || b.visits - a.visits)
      .slice(0, 10)

    const inactiveClients = (activeClients as any[])
      .filter((c) => !clientCounts.has(c.id))
      .slice(0, 15)

    return { totalEntries: entries.length, uniqueClients: clientCounts.size, byHour, topClients, inactiveClients }
  }, [logs, activeClients])

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Control de Asistencia</h1>
          <p className="text-xs text-muted-foreground">
            Afluencia por horarios, socios frecuentes y detección de inactividad.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded border border-border bg-card p-0.5 text-xs">
            {(
              [
                [1, 'Hoy'],
                [7, '7 días'],
                [30, '30 días'],
              ] as const
            ).map(([d, label]) => (
              <button
                key={d}
                type="button"
                onClick={() => setPeriodDays(d)}
                className={`rounded-sm px-2.5 py-1 font-medium cursor-pointer ${
                  periodDays === d
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              exportToExcelCSV(
                `asistencia-${periodDays}d.csv`,
                ['Cliente', 'Identificación', 'Días asistidos', 'Visitas totales'],
                analytics.topClients.map((c) => [c.name, c.doc, c.days, c.visits]),
              )
            }
          >
            <Download className="h-3.5 w-3.5" />
            Exportar
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-md border border-border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
            Entradas ({periodDays}d)
          </p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{analytics.totalEntries}</p>
        </div>
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
            Clientes Únicos
          </p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{analytics.uniqueClients}</p>
        </div>
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
            Activos Sin Asistencia ({periodDays}d)
          </p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {analytics.inactiveClients.length}
          </p>
        </div>
      </div>

      <div className="rounded-md border border-border bg-card">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold">Horarios de Mayor Afluencia</h2>
        </div>
        <div className="h-60 p-5">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={analytics.byHour}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
              <XAxis dataKey="hour" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip />
              <Bar dataKey="count" name="Ingresos" fill="#18181b" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-md border border-border bg-card">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold">Clientes Más Frecuentes</h2>
          </div>
          <div className="divide-y divide-border px-5 text-xs">
            {analytics.topClients.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">Sin registros en el periodo.</p>
            ) : (
              analytics.topClients.map((c) => (
                <div key={c.doc} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-medium">{c.name}</p>
                    <p className="text-[11px] text-muted-foreground">{c.doc}</p>
                  </div>
                  <div className="text-right tabular-nums">
                    <p className="font-semibold">
                      {c.days} {c.days === 1 ? 'día' : 'días'}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {c.visits} {c.visits === 1 ? 'visita' : 'visitas'}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-md border border-border bg-card">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold">Clientes Activos que Dejaron de Asistir</h2>
          </div>
          <div className="divide-y divide-border px-5 text-xs">
            {analytics.inactiveClients.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">Todos los clientes activos asistieron.</p>
            ) : (
              analytics.inactiveClients.map((c: any) => (
                <div key={c.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-medium">
                      {c.first_name} {c.last_name}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{c.document_id}</p>
                  </div>
                  <span className="text-muted-foreground">{c.phone || 'Sin teléfono'}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
