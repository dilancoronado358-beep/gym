import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Printer } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { exportToExcelCSV, printDocumentHTML } from '@/lib/export'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function ReportsPage() {
  const { activeGym } = useAuth()
  const currency = activeGym?.currency_code || 'USD'

  const today = new Date().toISOString().slice(0, 10)
  const firstOfMonth = `${today.slice(0, 7)}-01`
  const [fromDate, setFromDate] = useState(firstOfMonth)
  const [toDate, setToDate] = useState(today)

  const { data } = useQuery({
    queryKey: ['reports-summary', activeGym?.id, fromDate, toDate],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const fromIso = `${fromDate}T00:00:00`
      const toIso = `${toDate}T23:59:59`
      const [payRes, expRes, memRes] = await Promise.all([
        supabase!
          .from('payments')
          .select('receipt_number, concept, amount, status, paid_at, payment_methods(name)')
          .eq('gym_id', activeGym!.id)
          .eq('status', 'COMPLETADO')
          .gte('paid_at', fromIso)
          .lte('paid_at', toIso)
          .order('paid_at', { ascending: false }),
        supabase!
          .from('expenses')
          .select('category, description, amount, paid_in_cash, expense_at')
          .eq('gym_id', activeGym!.id)
          .eq('status', 'COMPLETADO')
          .gte('expense_at', fromIso)
          .lte('expense_at', toIso)
          .order('expense_at', { ascending: false }),
        supabase!
          .from('memberships')
          .select('id, status, price_charged')
          .eq('gym_id', activeGym!.id)
          .gte('created_at', fromIso)
          .lte('created_at', toIso),
      ])
      return {
        payments: payRes.data ?? [],
        expenses: expRes.data ?? [],
        memberships: memRes.data ?? [],
      }
    },
  })

  const totalIncome = (data?.payments ?? []).reduce((a: number, p: any) => a + Number(p.amount), 0)
  const totalExpenses = (data?.expenses ?? []).reduce((a: number, e: any) => a + Number(e.amount), 0)
  const netProfit = totalIncome - totalExpenses

  const exportExcel = () => {
    exportToExcelCSV(
      `reporte-financiero-${fromDate}-a-${toDate}.csv`,
      ['Tipo', 'Referencia', 'Concepto', 'Método', 'Monto', 'Fecha'],
      [
        ...(data?.payments ?? []).map((p: any) => [
          'INGRESO',
          p.receipt_number,
          p.concept,
          p.payment_methods?.name,
          p.amount,
          formatDateTime(p.paid_at),
        ]),
        ...(data?.expenses ?? []).map((e: any) => [
          'EGRESO',
          e.category,
          e.description,
          e.paid_in_cash ? 'Efectivo' : 'Electrónico',
          -Number(e.amount),
          formatDateTime(e.expense_at),
        ]),
      ],
    )
  }

  const exportPDF = () => {
    const html = `
      <h1>${activeGym?.commercial_name} — Reporte Financiero</h1>
      <div class="meta">Periodo: ${fromDate} al ${toDate}</div>
      <table>
        <tr><th>Indicador</th><th class="right">Valor</th></tr>
        <tr><td>Total Ingresos</td><td class="right">${formatCurrency(totalIncome, currency)}</td></tr>
        <tr><td>Total Egresos</td><td class="right">-${formatCurrency(totalExpenses, currency)}</td></tr>
        <tr class="total-row"><td>Ganancia Neta</td><td class="right">${formatCurrency(netProfit, currency)}</td></tr>
        <tr><td>Membresías emitidas</td><td class="right">${data?.memberships.length ?? 0}</td></tr>
      </table>
    `
    printDocumentHTML(`Reporte Financiero ${fromDate} a ${toDate}`, html)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Reportes Administrativos</h1>
          <p className="text-xs text-muted-foreground">
            Análisis financiero por fechas con exportación directa a Excel y PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-8 w-36 text-xs"
          />
          <Input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-8 w-36 text-xs"
          />
          <Button variant="outline" size="sm" onClick={exportExcel}>
            <Download className="h-3.5 w-3.5" />
            Excel
          </Button>
          <Button size="sm" onClick={exportPDF}>
            <Printer className="h-3.5 w-3.5" />
            PDF
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-md border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Ingresos</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {formatCurrency(totalIncome, currency)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Egresos</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-destructive">
            -{formatCurrency(totalExpenses, currency)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Ganancia Neta</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {formatCurrency(netProfit, currency)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
            Membresías Emitidas
          </p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {data?.memberships.length ?? 0}
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-md border border-border bg-card">
          <div className="border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold">Detalle de Ingresos ({data?.payments.length ?? 0})</h2>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-border px-5 text-xs">
            {(data?.payments ?? []).map((p: any, i: number) => (
              <div key={i} className="flex items-center justify-between py-2.5">
                <div>
                  <p className="font-medium">{p.concept}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {p.receipt_number} · {p.payment_methods?.name}
                  </p>
                </div>
                <span className="font-semibold tabular-nums">
                  {formatCurrency(Number(p.amount), currency)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-md border border-border bg-card">
          <div className="border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold">Detalle de Egresos ({data?.expenses.length ?? 0})</h2>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-border px-5 text-xs">
            {(data?.expenses ?? []).map((e: any, i: number) => (
              <div key={i} className="flex items-center justify-between py-2.5">
                <div>
                  <p className="font-medium">{e.description}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {e.category.replace(/_/g, ' ')} · {e.paid_in_cash ? 'Efectivo' : 'Electrónico'}
                  </p>
                </div>
                <span className="font-semibold tabular-nums text-destructive">
                  -{formatCurrency(Number(e.amount), currency)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
