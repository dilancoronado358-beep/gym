import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { printDocumentHTML } from '@/lib/export'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

export function InvoicesPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [voidTarget, setVoidTarget] = useState<any | null>(null)
  const [voidReason, setVoidReason] = useState('')

  const { data: invoices = [] } = useQuery({
    queryKey: ['invoices', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('invoices')
        .select('*, clients(first_name, last_name, document_id)')
        .eq('gym_id', activeGym!.id)
        .order('issued_at', { ascending: false })
        .limit(100)
      return data ?? []
    },
  })

  const voidMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !voidTarget || !user?.id) return
      if (!voidReason.trim()) throw new Error('Ingresa el motivo de anulación')
      const { error } = await supabase
        .from('invoices')
        .update({
          status: 'ANULADO',
          void_reason: voidReason.trim(),
          voided_by: user.id,
        })
        .eq('id', voidTarget.id)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Comprobante anulado con registro de auditoría')
      queryClient.invalidateQueries({ queryKey: ['invoices'] })
      setVoidTarget(null)
      setVoidReason('')
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const handlePrint = (inv: any) => {
    const html = `
      <h1>${activeGym?.commercial_name}</h1>
      <div class="meta">RUC: ${activeGym?.tax_id || 'No configurado'} · ${activeGym?.address || ''}</div>
      <h2>${inv.document_type.replace(/_/g, ' ')} Nro. ${inv.sequential_number}</h2>
      <div class="box">
        <p><strong>Cliente:</strong> ${inv.clients ? `${inv.clients.first_name} ${inv.clients.last_name} (${inv.clients.document_id})` : 'Consumidor Final'}</p>
        <p><strong>Fecha de emisión:</strong> ${formatDateTime(inv.issued_at)}</p>
        <p><strong>Estado:</strong> ${inv.status}</p>
      </div>
      <table>
        <tr><th>Detalle</th><th class="right">Valor</th></tr>
        <tr><td>Subtotal</td><td class="right">${formatCurrency(Number(inv.subtotal), currency)}</td></tr>
        <tr><td>Impuestos (${inv.tax_rate}%)</td><td class="right">${formatCurrency(Number(inv.tax_amount), currency)}</td></tr>
        <tr class="total-row"><td>TOTAL</td><td class="right">${formatCurrency(Number(inv.total), currency)}</td></tr>
      </table>
    `
    printDocumentHTML(`Comprobante ${inv.sequential_number}`, html)
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Facturación y Comprobantes</h1>
        <p className="text-xs text-muted-foreground">
          Comprobantes internos de pago, reimpresión, anulación controlada y estructura preparada
          para facturación electrónica SRI Ecuador.
        </p>
      </div>

      <div className="overflow-hidden rounded-md border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5">Número</th>
                <th className="px-4 py-2.5">Tipo</th>
                <th className="px-4 py-2.5">Cliente</th>
                <th className="px-4 py-2.5">Estado</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5">Emisión</th>
                <th className="px-4 py-2.5 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(invoices as any[]).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    Sin comprobantes emitidos todavía.
                  </td>
                </tr>
              ) : (
                (invoices as any[]).map((inv) => (
                  <tr key={inv.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-mono">{inv.sequential_number}</td>
                    <td className="px-4 py-2.5">{inv.document_type.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-2.5">
                      {inv.clients
                        ? `${inv.clients.first_name} ${inv.clients.last_name}`
                        : 'Consumidor Final'}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={inv.status === 'ANULADO' ? 'destructive' : 'default'}>
                        {inv.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {formatCurrency(Number(inv.total), currency)}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                      {formatDateTime(inv.issued_at)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Reimprimir / PDF"
                          onClick={() => handlePrint(inv)}
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                        {inv.status !== 'ANULADO' && (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Anular comprobante"
                            onClick={() => setVoidTarget(inv)}
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        title={`Anular Comprobante ${voidTarget?.sequential_number || ''}`}
        description="El documento no se elimina; queda marcado como ANULADO en auditoría."
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            voidMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <Input
            placeholder="Motivo obligatorio de anulación..."
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setVoidTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" variant="destructive">
              Confirmar Anulación
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
