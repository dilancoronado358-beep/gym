import { Printer, X } from 'lucide-react'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export interface PrintableSaleTicket {
  receiptNumber: string
  gymName: string
  gymTaxId?: string | null
  gymAddress?: string | null
  gymPhone?: string | null
  date: string
  clientName: string
  paymentMethodName: string
  bankReference?: string | null
  items: {
    code?: string | null
    name: string
    qty: number
    unitPrice: number
    subtotal: number
  }[]
  subtotal: number
  discount: number
  total: number
  cashReceived?: number | null
  changeDue?: number | null
  currency: string
}

interface SaleTicketModalProps {
  ticket: PrintableSaleTicket | null
  onClose: () => void
}

export function SaleTicketModal({ ticket, onClose }: SaleTicketModalProps) {
  if (!ticket) return null

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=380,height=640')
    if (!win) return

    const rowsHtml = ticket.items
      .map(
        (i) => `
        <tr>
          <td style="padding:4px 0;">
            ${i.code ? `<strong>[${i.code}]</strong> ` : ''}${i.name}
            <div style="font-size:11px;color:#555;">${i.qty} x ${formatCurrency(i.unitPrice, ticket.currency)}</div>
          </td>
          <td style="text-align:right;vertical-align:top;padding:4px 0;font-weight:600;">
            ${formatCurrency(i.subtotal, ticket.currency)}
          </td>
        </tr>`,
      )
      .join('')

    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Ticket ${ticket.receiptNumber}</title>
          <style>
            body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin: 0; padding: 14px; color: #09090b; font-size: 12px; }
            .center { text-align: center; }
            .divider { border-top: 1px dashed #999; margin: 10px 0; }
            table { width: 100%; border-collapse: collapse; }
            .row { display: flex; justify-content: space-between; margin: 3px 0; }
            .total { font-size: 16px; font-weight: 800; margin-top: 6px; }
          </style>
        </head>
        <body>
          <div class="center">
            <div style="font-size:15px;font-weight:800;letter-spacing:1px;">${ticket.gymName}</div>
            ${ticket.gymTaxId ? `<div>RUC: ${ticket.gymTaxId}</div>` : ''}
            ${ticket.gymAddress ? `<div>${ticket.gymAddress}</div>` : ''}
            ${ticket.gymPhone ? `<div>Tel: ${ticket.gymPhone}</div>` : ''}
          </div>
          <div class="divider"></div>
          <div class="row"><span>Comprobante:</span><strong>${ticket.receiptNumber}</strong></div>
          <div class="row"><span>Fecha:</span><span>${formatDateTime(ticket.date)}</span></div>
          <div class="row"><span>Cliente:</span><span>${ticket.clientName}</span></div>
          <div class="row"><span>Pago:</span><span>${ticket.paymentMethodName}</span></div>
          ${ticket.bankReference ? `<div class="row"><span>Ref:</span><span>${ticket.bankReference}</span></div>` : ''}
          <div class="divider"></div>
          <table>${rowsHtml}</table>
          <div class="divider"></div>
          <div class="row"><span>Subtotal:</span><span>${formatCurrency(ticket.subtotal, ticket.currency)}</span></div>
          ${ticket.discount > 0 ? `<div class="row"><span>Descuento:</span><span>-${formatCurrency(ticket.discount, ticket.currency)}</span></div>` : ''}
          <div class="row total"><span>TOTAL:</span><span>${formatCurrency(ticket.total, ticket.currency)}</span></div>
          ${
            ticket.cashReceived != null && ticket.cashReceived > 0
              ? `<div class="row"><span>Recibido:</span><span>${formatCurrency(ticket.cashReceived, ticket.currency)}</span></div>
                 <div class="row"><span>Cambio:</span><strong>${formatCurrency(ticket.changeDue ?? 0, ticket.currency)}</strong></div>`
              : ''
          }
          <div class="divider"></div>
          <div class="center" style="font-size:11px;color:#555;">Gracias por su compra</div>
        </body>
      </html>
    `)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-sm rounded-md border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold">Comprobante de Venta</h3>
            <p className="font-mono text-[11px] text-muted-foreground">{ticket.receiptNumber}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4 font-mono text-xs">
          <div className="text-center border-b border-dashed border-border pb-3">
            <p className="text-sm font-bold uppercase tracking-wider">{ticket.gymName}</p>
            {ticket.gymTaxId && (
              <p className="text-[11px] text-muted-foreground">RUC: {ticket.gymTaxId}</p>
            )}
            <p className="text-[11px] text-muted-foreground">{formatDateTime(ticket.date)}</p>
          </div>

          <div className="space-y-1 text-[11px]">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Cliente:</span>
              <span className="font-medium">{ticket.clientName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Método de pago:</span>
              <span className="font-medium">{ticket.paymentMethodName}</span>
            </div>
            {ticket.bankReference && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Referencia:</span>
                <span>{ticket.bankReference}</span>
              </div>
            )}
          </div>

          <div className="border-y border-dashed border-border py-2.5 space-y-1.5">
            {ticket.items.map((item, idx) => (
              <div key={`${item.name}-${idx}`} className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium truncate">
                    {item.code ? `[${item.code}] ` : ''}
                    {item.name}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {item.qty} × {formatCurrency(item.unitPrice, ticket.currency)}
                  </p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums">
                  {formatCurrency(item.subtotal, ticket.currency)}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-muted-foreground">Subtotal</span>
              <span className="tabular-nums">{formatCurrency(ticket.subtotal, ticket.currency)}</span>
            </div>
            {ticket.discount > 0 && (
              <div className="flex justify-between text-[11px] text-destructive">
                <span>Descuento</span>
                <span className="tabular-nums">-{formatCurrency(ticket.discount, ticket.currency)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 text-base font-bold">
              <span>TOTAL</span>
              <span className="tabular-nums">{formatCurrency(ticket.total, ticket.currency)}</span>
            </div>
            {ticket.cashReceived != null && ticket.cashReceived > 0 && (
              <>
                <div className="flex justify-between text-[11px] pt-1">
                  <span className="text-muted-foreground">Efectivo recibido</span>
                  <span className="tabular-nums">
                    {formatCurrency(ticket.cashReceived, ticket.currency)}
                  </span>
                </div>
                <div className="flex justify-between text-xs font-semibold">
                  <span>Cambio / Vuelto</span>
                  <span className="tabular-nums">
                    {formatCurrency(ticket.changeDue ?? 0, ticket.currency)}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cerrar
          </Button>
          <Button type="button" size="sm" onClick={handlePrint}>
            <Printer className="h-3.5 w-3.5" />
            Imprimir Ticket
          </Button>
        </div>
      </div>
    </div>
  )
}
