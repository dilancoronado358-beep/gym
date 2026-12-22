import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Edit3, Plus, ShoppingCart, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatCurrency } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'

export function InventoryPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [tab, setTab] = useState<'products' | 'pos' | 'suppliers'>('products')
  const [prodModal, setProdModal] = useState(false)
  const [editingProduct, setEditingProduct] = useState<any | null>(null)
  const [supModal, setSupModal] = useState(false)

  const [prodForm, setProdForm] = useState({
    barcode: '',
    name: '',
    cost_price: '0',
    sale_price: '0',
    stock: '0',
    min_stock: '5',
    supplier_id: '',
  })

  const [supForm, setSupForm] = useState({ name: '', tax_id: '', phone: '', email: '' })

  // POS Cart
  const [cart, setCart] = useState<{ product: any; qty: number }[]>([])
  const [saleClientId, setSaleClientId] = useState('')
  const [salePaymentMethodId, setSalePaymentMethodId] = useState('')

  const { data: products = [] } = useQuery({
    queryKey: ['products', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('products')
        .select('*, suppliers(name)')
        .eq('gym_id', activeGym!.id)
        .order('name')
      return data ?? []
    },
  })

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('suppliers')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('name')
      return data ?? []
    },
  })

  const { data: clients = [] } = useQuery({
    queryKey: ['clients-select', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('clients')
        .select('id, first_name, last_name')
        .eq('gym_id', activeGym!.id)
        .order('first_name')
      return data ?? []
    },
  })

  const { data: paymentMethods = [] } = useQuery({
    queryKey: ['payment-methods', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('payment_methods')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .eq('active', true)
      return data ?? []
    },
  })

  const createProductMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const payload = {
        gym_id: activeGym.id,
        barcode: prodForm.barcode.trim() || null,
        name: prodForm.name.trim(),
        cost_price: Number(prodForm.cost_price || 0),
        sale_price: Number(prodForm.sale_price || 0),
        stock: Number(prodForm.stock || 0),
        min_stock: Number(prodForm.min_stock || 5),
        supplier_id: prodForm.supplier_id || null,
      }
      if (editingProduct) {
        const { error } = await supabase.from('products').update(payload).eq('id', editingProduct.id)
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase.from('products').insert(payload)
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success(editingProduct ? 'Producto actualizado' : 'Producto registrado')
      queryClient.invalidateQueries({ queryKey: ['products'] })
      setProdModal(false)
      setEditingProduct(null)
      setProdForm({
        barcode: '',
        name: '',
        cost_price: '0',
        sale_price: '0',
        stock: '0',
        min_stock: '5',
        supplier_id: '',
      })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const createSupplierMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const { error } = await supabase.from('suppliers').insert({
        gym_id: activeGym.id,
        name: supForm.name.trim(),
        tax_id: supForm.tax_id.trim() || null,
        phone: supForm.phone.trim() || null,
        email: supForm.email.trim() || null,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Proveedor registrado')
      queryClient.invalidateQueries({ queryKey: ['suppliers'] })
      setSupModal(false)
      setSupForm({ name: '', tax_id: '', phone: '', email: '' })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const addToCart = (product: any) => {
    if (product.stock <= 0) {
      toast.error('Sin stock disponible')
      return
    }
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id)
      if (idx >= 0) {
        const nextQty = prev[idx].qty + 1
        if (nextQty > product.stock) {
          toast.error('Stock insuficiente')
          return prev
        }
        return prev.map((item, i) => (i === idx ? { ...item, qty: nextQty } : item))
      }
      return [...prev, { product, qty: 1 }]
    })
  }

  const cartTotal = cart.reduce((acc, i) => acc + Number(i.product.sale_price) * i.qty, 0)

  const checkoutMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      if (cart.length === 0) throw new Error('El carrito está vacío')
      const pmId = salePaymentMethodId || (paymentMethods as any[])[0]?.id
      if (!pmId) throw new Error('Selecciona un método de pago')

      const { data: openReg } = await supabase
        .from('cash_registers')
        .select('id')
        .eq('gym_id', activeGym.id)
        .eq('status', 'ABIERTA')
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      const receiptNo = `VTA-${Date.now().toString().slice(-6)}`
      const { data: payment, error: payErr } = await supabase
        .from('payments')
        .insert({
          gym_id: activeGym.id,
          cash_register_id: openReg?.id ?? null,
          receipt_number: receiptNo,
          client_id: saleClientId || null,
          concept: `Venta POS (${cart.length} ítem/s)`,
          amount: cartTotal,
          payment_method_id: pmId,
          status: 'COMPLETADO',
          created_by: user.id,
        })
        .select('id')
        .single()
      if (payErr) throw new Error(payErr.message)

      const { data: sale, error: saleErr } = await supabase
        .from('sales')
        .insert({
          gym_id: activeGym.id,
          client_id: saleClientId || null,
          payment_id: payment.id,
          subtotal: cartTotal,
          discount: 0,
          total: cartTotal,
          status: 'COMPLETADO',
          sold_by: user.id,
        })
        .select('id')
        .single()
      if (saleErr) throw new Error(saleErr.message)

      await supabase.from('invoices').insert({
        gym_id: activeGym.id,
        payment_id: payment.id,
        client_id: saleClientId || null,
        document_type: 'COMPROBANTE_VENTA',
        sequential_number: receiptNo,
        subtotal: cartTotal,
        tax_rate: 0,
        tax_amount: 0,
        total: cartTotal,
        status: 'COMPLETADO',
        created_by: user.id,
      })

      for (const item of cart) {
        await supabase.from('sale_items').insert({
          sale_id: sale.id,
          product_id: item.product.id,
          quantity: item.qty,
          unit_price: item.product.sale_price,
          subtotal: Number(item.product.sale_price) * item.qty,
        })
        const newStock = Math.max(0, Number(item.product.stock) - item.qty)
        await supabase.from('products').update({ stock: newStock }).eq('id', item.product.id)
        await supabase.from('inventory_movements').insert({
          gym_id: activeGym.id,
          product_id: item.product.id,
          movement_type: 'VENTA',
          quantity: -item.qty,
          previous_stock: item.product.stock,
          new_stock: newStock,
          reference_id: sale.id,
          performed_by: user.id,
        })
      }
    },
    onSuccess: () => {
      toast.success('Venta registrada e integrada en caja e inventario')
      setCart([])
      queryClient.invalidateQueries({ queryKey: ['products'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Inventario y Ventas</h1>
          <p className="text-xs text-muted-foreground">
            Productos, stock mínimo, proveedores y punto de venta integrado con caja.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSupModal(true)}>
            <Plus className="h-3.5 w-3.5" />
            Proveedor
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditingProduct(null)
              setProdForm({
                barcode: '',
                name: '',
                cost_price: '0',
                sale_price: '0',
                stock: '0',
                min_stock: '5',
                supplier_id: '',
              })
              setProdModal(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Nuevo Producto
          </Button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-border text-xs">
        {(
          [
            ['products', `Catálogo (${products.length})`],
            ['pos', `Punto de Venta (${cart.length})`],
            ['suppliers', `Proveedores (${suppliers.length})`],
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

      {tab === 'products' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Código</th>
                  <th className="px-4 py-2.5">Producto</th>
                  <th className="px-4 py-2.5 text-right">Costo</th>
                  <th className="px-4 py-2.5 text-right">Venta</th>
                  <th className="px-4 py-2.5 text-right">Stock</th>
                  <th className="px-4 py-2.5 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(products as any[]).map((p) => (
                  <tr key={p.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-mono text-[11px]">{p.barcode || '—'}</td>
                    <td className="px-4 py-2.5">
                      <p className="font-medium">{p.name}</p>
                      <p className="text-[11px] text-muted-foreground">{p.suppliers?.name || ''}</p>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatCurrency(Number(p.cost_price), currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {formatCurrency(Number(p.sale_price), currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Badge variant={p.stock <= p.min_stock ? 'destructive' : 'outline'}>
                        {p.stock} u.
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Editar precios y stock"
                          onClick={() => {
                            setEditingProduct(p)
                            setProdForm({
                              barcode: p.barcode ?? '',
                              name: p.name,
                              cost_price: String(p.cost_price),
                              sale_price: String(p.sale_price),
                              stock: String(p.stock),
                              min_stock: String(p.min_stock),
                              supplier_id: p.supplier_id ?? '',
                            })
                            setProdModal(true)
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            addToCart(p)
                            setTab('pos')
                          }}
                        >
                          <ShoppingCart className="h-3 w-3" />
                          Vender
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'pos' && (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:col-span-2">
            {(products as any[]).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => addToCart(p)}
                className="flex items-center justify-between rounded-md border border-border bg-card p-4 text-left transition-colors hover:bg-secondary cursor-pointer"
              >
                <div>
                  <p className="text-sm font-medium">{p.name}</p>
                  <p className="text-xs text-muted-foreground">Stock: {p.stock}</p>
                </div>
                <span className="text-sm font-semibold tabular-nums">
                  {formatCurrency(Number(p.sale_price), currency)}
                </span>
              </button>
            ))}
          </div>

          <div className="rounded-md border border-border bg-card p-5 text-xs space-y-4">
            <h2 className="text-sm font-semibold">Resumen de Venta</h2>
            {cart.length === 0 ? (
              <p className="py-8 text-center text-muted-foreground">Selecciona productos.</p>
            ) : (
              <div className="divide-y divide-border">
                {cart.map((item) => (
                  <div key={item.product.id} className="flex items-center justify-between py-2">
                    <div>
                      <p className="font-medium">{item.product.name}</p>
                      <p className="text-muted-foreground">
                        {item.qty} × {formatCurrency(Number(item.product.sale_price), currency)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) => prev.filter((i) => i.product.id !== item.product.id))
                      }
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 border-t border-border pt-3">
              <select
                value={saleClientId}
                onChange={(e) => setSaleClientId(e.target.value)}
                className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
              >
                <option value="">Cliente: Público general</option>
                {(clients as any[]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.first_name} {c.last_name}
                  </option>
                ))}
              </select>
              <select
                value={salePaymentMethodId}
                onChange={(e) => setSalePaymentMethodId(e.target.value)}
                className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
              >
                {(paymentMethods as any[]).map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between border-t border-border pt-3 text-base font-bold tabular-nums">
              <span>Total</span>
              <span>{formatCurrency(cartTotal, currency)}</span>
            </div>

            <Button
              className="w-full"
              disabled={cart.length === 0 || checkoutMutation.isPending}
              onClick={() => checkoutMutation.mutate()}
            >
              {checkoutMutation.isPending ? 'Procesando...' : 'Cobrar y Emitir Comprobante'}
            </Button>
          </div>
        </div>
      )}

      {tab === 'suppliers' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5">Proveedor</th>
                <th className="px-4 py-2.5">RUC / ID</th>
                <th className="px-4 py-2.5">Teléfono</th>
                <th className="px-4 py-2.5">Correo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(suppliers as any[]).map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-2.5 font-medium">{s.name}</td>
                  <td className="px-4 py-2.5 font-mono">{s.tax_id || '—'}</td>
                  <td className="px-4 py-2.5">{s.phone || '—'}</td>
                  <td className="px-4 py-2.5">{s.email || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Product Modal */}
      <Modal
        open={prodModal}
        onClose={() => setProdModal(false)}
        title={editingProduct ? 'Editar Producto y Precios' : 'Nuevo Producto'}
        maxWidth="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createProductMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              placeholder="Código de barras"
              value={prodForm.barcode}
              onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })}
            />
            <Input
              placeholder="Nombre del producto *"
              value={prodForm.name}
              onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Input
              type="number"
              step="0.01"
              placeholder="Costo"
              value={prodForm.cost_price}
              onChange={(e) => setProdForm({ ...prodForm, cost_price: e.target.value })}
            />
            <Input
              type="number"
              step="0.01"
              placeholder="Venta *"
              value={prodForm.sale_price}
              onChange={(e) => setProdForm({ ...prodForm, sale_price: e.target.value })}
              required
            />
            <Input
              type="number"
              placeholder="Stock inicial"
              value={prodForm.stock}
              onChange={(e) => setProdForm({ ...prodForm, stock: e.target.value })}
            />
            <Input
              type="number"
              placeholder="Stock mínimo"
              value={prodForm.min_stock}
              onChange={(e) => setProdForm({ ...prodForm, min_stock: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button type="button" variant="outline" onClick={() => setProdModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Guardar Producto</Button>
          </div>
        </form>
      </Modal>

      {/* Supplier Modal */}
      <Modal open={supModal} onClose={() => setSupModal(false)} title="Nuevo Proveedor" maxWidth="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createSupplierMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <Input
            placeholder="Razón social / Nombre *"
            value={supForm.name}
            onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
            required
          />
          <Input
            placeholder="RUC / Identificación"
            value={supForm.tax_id}
            onChange={(e) => setSupForm({ ...supForm, tax_id: e.target.value })}
          />
          <Input
            placeholder="Teléfono"
            value={supForm.phone}
            onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
          />
          <Input
            placeholder="Correo"
            type="email"
            value={supForm.email}
            onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setSupModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Guardar</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
