import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  CupSoda,
  Edit3,
  Minus,
  Package,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Tag,
  Trash2,
  Truck,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import {
  SaleTicketModal,
  type PrintableSaleTicket,
} from '@/components/inventory/SaleTicketModal'

const PREPARED_TAG = '[PREPARADO]'

const SUGGESTED_GYM_CATEGORIES = [
  'Aguas',
  'Jugos y Batidos',
  'Proteínas',
  'Suplementos',
  'Bebidas Energéticas',
  'Snacks Saludables',
  'Accesorios',
]

function isPreparedProduct(product: any): boolean {
  return String(product?.description || '').includes(PREPARED_TAG)
}

function cleanDescription(desc: string | null | undefined): string {
  return String(desc || '')
    .replace(PREPARED_TAG, '')
    .trim()
}

/** Sugiere un código corto tipo AG, JU, PR a partir del nombre del producto */
function suggestShortCode(name: string, existingCodes: string[]): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .toUpperCase()
  if (!clean) return ''

  const words = clean.split(/\s+/).filter(Boolean)
  const base = words[0].slice(0, 2)
  const taken = new Set(existingCodes.map((c) => c.toUpperCase()))

  if (!taken.has(base)) return base
  if (words.length >= 2) {
    const combo = `${words[0].slice(0, 2)}${words[1].slice(0, 1)}`
    if (!taken.has(combo)) return combo
  }
  for (let i = 1; i <= 99; i++) {
    const candidate = `${base}${i}`
    if (!taken.has(candidate)) return candidate
  }
  return base
}

export function InventoryPage() {
  const { activeGym, user } = useAuth()
  const queryClient = useQueryClient()
  const currency = activeGym?.currency_code || 'USD'

  const [tab, setTab] = useState<'pos' | 'products' | 'sales' | 'suppliers'>('pos')

  // Filters & search
  const [posSearch, setPosSearch] = useState('')
  const [posCategoryId, setPosCategoryId] = useState<string>('ALL')
  const [catalogSearch, setCatalogSearch] = useState('')
  const [catalogCategoryId, setCatalogCategoryId] = useState<string>('ALL')
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'OUT'>('ALL')

  const posInputRef = useRef<HTMLInputElement>(null)

  // Modals
  const [prodModal, setProdModal] = useState(false)
  const [editingProduct, setEditingProduct] = useState<any | null>(null)
  const [restockTarget, setRestockTarget] = useState<any | null>(null)
  const [restockQty, setRestockQty] = useState('12')
  const [restockNote, setRestockNote] = useState('')
  const [supModal, setSupModal] = useState(false)
  const [editingSupplier, setEditingSupplier] = useState<any | null>(null)
  const [catModal, setCatModal] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [ticketPreview, setTicketPreview] = useState<PrintableSaleTicket | null>(null)

  // Product Form
  const [prodForm, setProdForm] = useState({
    short_code: '',
    name: '',
    category_id: '',
    description: '',
    is_prepared: false,
    cost_price: '',
    sale_price: '',
    stock: '0',
    min_stock: '5',
    supplier_id: '',
  })

  // Supplier Form
  const [supForm, setSupForm] = useState({
    name: '',
    tax_id: '',
    phone: '',
    email: '',
    address: '',
  })

  // POS Cart
  const [cart, setCart] = useState<{ product: any; qty: number }[]>([])
  const [saleClientId, setSaleClientId] = useState('')
  const [salePaymentMethodId, setSalePaymentMethodId] = useState('')
  const [bankReference, setBankReference] = useState('')
  const [discountInput, setDiscountInput] = useState('')
  const [cashReceivedInput, setCashReceivedInput] = useState('')
  const [isCreditSale, setIsCreditSale] = useState(false)
  const [creditInitialPayment, setCreditInitialPayment] = useState('0')
  const [creditDueDate, setCreditDueDate] = useState('')

  // Queries
  const { data: categories = [] } = useQuery({
    queryKey: ['product-categories', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('product_categories')
        .select('*')
        .eq('gym_id', activeGym!.id)
        .order('name')
      return data ?? []
    },
  })

  const { data: products = [] } = useQuery({
    queryKey: ['products', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('products')
        .select('*, suppliers(name), product_categories(name)')
        .eq('gym_id', activeGym!.id)
        .eq('active', true)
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
        .eq('active', true)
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
        .select('id, first_name, last_name, access_code')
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
        .order('is_cash', { ascending: false })
      return data ?? []
    },
  })

  const { data: recentSales = [] } = useQuery({
    queryKey: ['pos-sales-history', activeGym?.id],
    enabled: Boolean(supabase && activeGym?.id),
    queryFn: async () => {
      const { data } = await supabase!
        .from('sales')
        .select(
          '*, clients(first_name, last_name), payments(receipt_number, bank_reference, payment_methods(name, is_cash)), sale_items(quantity, unit_price, subtotal, products(name, barcode))',
        )
        .eq('gym_id', activeGym!.id)
        .order('sold_at', { ascending: false })
        .limit(50)
      return data ?? []
    },
  })

  // Derived metrics
  const todayStr = new Date().toISOString().slice(0, 10)
  const todaySales = useMemo(
    () => (recentSales as any[]).filter((s) => String(s.sold_at || '').slice(0, 10) === todayStr),
    [recentSales, todayStr],
  )
  const todaySalesTotal = useMemo(
    () => todaySales.reduce((acc, s) => acc + Number(s.total || 0), 0),
    [todaySales],
  )
  const lowStockCount = useMemo(
    () =>
      (products as any[]).filter(
        (p) => !isPreparedProduct(p) && Number(p.stock) <= Number(p.min_stock),
      ).length,
    [products],
  )
  const inventoryRetailValue = useMemo(
    () =>
      (products as any[]).reduce(
        (acc, p) => (isPreparedProduct(p) ? acc : acc + Number(p.stock) * Number(p.sale_price)),
        0,
      ),
    [products],
  )

  const existingCodes = useMemo(
    () => (products as any[]).map((p) => String(p.barcode || '')).filter(Boolean),
    [products],
  )

  // Filtered products for POS
  const posProducts = useMemo(() => {
    const q = posSearch.trim().toLowerCase()
    return (products as any[]).filter((p) => {
      if (posCategoryId !== 'ALL' && p.category_id !== posCategoryId) return false
      if (!q) return true
      const code = String(p.barcode || '').toLowerCase()
      const name = String(p.name || '').toLowerCase()
      const cat = String(p.product_categories?.name || '').toLowerCase()
      return code.includes(q) || name.includes(q) || cat.includes(q)
    })
  }, [products, posSearch, posCategoryId])

  // Filtered products for Catalog
  const catalogProducts = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    return (products as any[]).filter((p) => {
      if (catalogCategoryId !== 'ALL' && p.category_id !== catalogCategoryId) return false
      const prepared = isPreparedProduct(p)
      if (stockFilter === 'LOW' && (prepared || p.stock > p.min_stock || p.stock === 0)) return false
      if (stockFilter === 'OUT' && (prepared || p.stock > 0)) return false
      if (!q) return true
      const code = String(p.barcode || '').toLowerCase()
      const name = String(p.name || '').toLowerCase()
      return code.includes(q) || name.includes(q)
    })
  }, [products, catalogSearch, catalogCategoryId, stockFilter])

  // Cart calculations
  const activePaymentMethod = useMemo(() => {
    const list = paymentMethods as any[]
    return list.find((m) => m.id === salePaymentMethodId) ?? list[0] ?? null
  }, [paymentMethods, salePaymentMethodId])

  const cartSubtotal = cart.reduce((acc, i) => acc + Number(i.product.sale_price) * i.qty, 0)
  const cartDiscount = Math.max(0, Math.min(cartSubtotal, Number(discountInput || 0)))
  const cartTotal = Math.max(0, cartSubtotal - cartDiscount)
  const cashReceived = Number(cashReceivedInput || 0)
  const changeDue = cashReceived > 0 ? Math.max(0, cashReceived - cartTotal) : 0

  // Mutations
  const createCategoryMutation = useMutation({
    mutationFn: async (name: string) => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const clean = name.trim()
      if (!clean) throw new Error('Ingresa el nombre de la categoría')
      const { data, error } = await supabase
        .from('product_categories')
        .insert({ gym_id: activeGym.id, name: clean })
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return data
    },
    onSuccess: (created) => {
      toast.success(`Categoría "${created.name}" creada`)
      queryClient.invalidateQueries({ queryKey: ['product-categories'] })
      setNewCategoryName('')
      setCatModal(false)
      if (prodModal) {
        setProdForm((prev) => ({ ...prev, category_id: created.id }))
      }
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const saveProductMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) throw new Error('Sesión no activa')
      const name = prodForm.name.trim()
      if (!name) throw new Error('El nombre del producto es obligatorio')
      const shortCode = prodForm.short_code.trim().toUpperCase() || suggestShortCode(name, existingCodes)
      const descClean = prodForm.description.trim()
      const finalDescription = prodForm.is_prepared
        ? `${PREPARED_TAG}${descClean ? ` ${descClean}` : ''}`
        : descClean || null

      const payload = {
        gym_id: activeGym.id,
        barcode: shortCode || null,
        name,
        category_id: prodForm.category_id || null,
        description: finalDescription,
        cost_price: Math.max(0, Number(prodForm.cost_price || 0)),
        sale_price: Math.max(0, Number(prodForm.sale_price || 0)),
        stock: prodForm.is_prepared ? 999 : Math.max(0, Number(prodForm.stock || 0)),
        min_stock: prodForm.is_prepared ? 0 : Math.max(0, Number(prodForm.min_stock || 5)),
        supplier_id: prodForm.supplier_id || null,
      }

      if (editingProduct) {
        const { error } = await supabase
          .from('products')
          .update(payload)
          .eq('id', editingProduct.id)
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase.from('products').insert(payload)
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success(editingProduct ? 'Producto actualizado' : 'Producto registrado en el POS')
      queryClient.invalidateQueries({ queryKey: ['products'] })
      setProdModal(false)
      setEditingProduct(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteProductMutation = useMutation({
    mutationFn: async (productId: string) => {
      if (!supabase) return
      const { error } = await supabase.from('products').update({ active: false }).eq('id', productId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      toast.success('Producto retirado del catálogo')
      queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const restockMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id || !restockTarget) return
      const qty = Number(restockQty)
      if (!Number.isFinite(qty) || qty === 0) throw new Error('Ingresa una cantidad válida')
      const prevStock = Number(restockTarget.stock || 0)
      const nextStock = Math.max(0, prevStock + qty)

      const { error: updErr } = await supabase
        .from('products')
        .update({ stock: nextStock })
        .eq('id', restockTarget.id)
      if (updErr) throw new Error(updErr.message)

      await supabase.from('inventory_movements').insert({
        gym_id: activeGym.id,
        product_id: restockTarget.id,
        movement_type: qty > 0 ? 'ENTRADA' : 'AJUSTE',
        quantity: qty,
        previous_stock: prevStock,
        new_stock: nextStock,
        notes: restockNote.trim() || (qty > 0 ? 'Reposición de inventario' : 'Ajuste de inventario'),
        performed_by: user.id,
      })
    },
    onSuccess: () => {
      toast.success('Stock actualizado y movimiento registrado')
      queryClient.invalidateQueries({ queryKey: ['products'] })
      setRestockTarget(null)
      setRestockQty('12')
      setRestockNote('')
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const saveSupplierMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id) return
      const payload = {
        gym_id: activeGym.id,
        name: supForm.name.trim(),
        tax_id: supForm.tax_id.trim() || null,
        phone: supForm.phone.trim() || null,
        email: supForm.email.trim() || null,
        address: supForm.address.trim() || null,
      }
      if (editingSupplier) {
        const { error } = await supabase
          .from('suppliers')
          .update(payload)
          .eq('id', editingSupplier.id)
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase.from('suppliers').insert(payload)
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () => {
      toast.success(editingSupplier ? 'Proveedor actualizado' : 'Proveedor registrado')
      queryClient.invalidateQueries({ queryKey: ['suppliers'] })
      setSupModal(false)
      setEditingSupplier(null)
      setSupForm({ name: '', tax_id: '', phone: '', email: '', address: '' })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const addToCart = (product: any) => {
    const prepared = isPreparedProduct(product)
    if (!prepared && product.stock <= 0) {
      toast.error(`${product.name}: sin stock disponible`)
      return
    }
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id)
      if (idx >= 0) {
        const nextQty = prev[idx].qty + 1
        if (!prepared && nextQty > product.stock) {
          toast.error(`Solo quedan ${product.stock} u. de ${product.name}`)
          return prev
        }
        return prev.map((item, i) => (i === idx ? { ...item, qty: nextQty } : item))
      }
      return [...prev, { product, qty: 1 }]
    })
  }

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id !== productId) return item
          const next = item.qty + delta
          if (next <= 0) return null
          if (!isPreparedProduct(item.product) && next > item.product.stock) {
            toast.error(`Stock máximo: ${item.product.stock} u.`)
            return item
          }
          return { ...item, qty: next }
        })
        .filter(Boolean) as { product: any; qty: number }[],
    )
  }

  /** Al presionar Enter en el buscador del POS, agrega por código corto exacto (ej. AG, JU) o único resultado */
  const handleQuickCodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const q = posSearch.trim().toUpperCase()
    if (!q) return

    const exactCodeMatch = (products as any[]).find(
      (p) => String(p.barcode || '').toUpperCase() === q,
    )
    if (exactCodeMatch) {
      addToCart(exactCodeMatch)
      setPosSearch('')
      toast.success(`+1 ${exactCodeMatch.name}`)
      return
    }

    if (posProducts.length === 1) {
      addToCart(posProducts[0])
      setPosSearch('')
      toast.success(`+1 ${posProducts[0].name}`)
    }
  }

  const checkoutMutation = useMutation({
    mutationFn: async () => {
      if (!supabase || !activeGym?.id || !user?.id) throw new Error('Sesión no activa')
      if (cart.length === 0) throw new Error('El carrito está vacío')
      const pm = activePaymentMethod
      if (!pm) throw new Error('Selecciona un método de pago')
      if (cartTotal <= 0) throw new Error('El total debe ser mayor a 0')
      if (isCreditSale && !saleClientId) {
        throw new Error('Selecciona un cliente registrado para vender a crédito / a cuenta')
      }

      const paidNow = isCreditSale
        ? Math.max(0, Math.min(cartTotal, Number(creditInitialPayment || 0)))
        : cartTotal
      const creditBalance = Math.max(0, Number((cartTotal - paidNow).toFixed(2)))

      // Asegurar caja abierta automáticamente
      let registerId: string | null = null
      try {
        const { data: ensuredId } = await supabase.rpc('ensure_open_cash_register', {
          p_gym_id: activeGym.id,
        })
        if (ensuredId) registerId = String(ensuredId)
      } catch {
        const { data: openReg } = await supabase
          .from('cash_registers')
          .select('id')
          .eq('gym_id', activeGym.id)
          .eq('status', 'ABIERTA')
          .order('opened_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        registerId = openReg?.id ?? null
      }

      const receiptNo = `VTA-${Date.now().toString().slice(-6)}`
      const itemsSummary = cart
        .map((i) => `${i.qty}x ${i.product.barcode || i.product.name}`)
        .join(', ')

      let paymentId: string | null = null
      if (paidNow > 0) {
        const { data: payment, error: payErr } = await supabase
          .from('payments')
          .insert({
            gym_id: activeGym.id,
            cash_register_id: registerId,
            receipt_number: receiptNo,
            client_id: saleClientId || null,
            concept:
              creditBalance > 0
                ? `Abono POS: ${itemsSummary}`.slice(0, 140)
                : `Venta POS: ${itemsSummary}`.slice(0, 140),
            amount: paidNow,
            payment_method_id: pm.id,
            bank_reference: bankReference.trim() || null,
            status: 'COMPLETADO',
            created_by: user.id,
          })
          .select('id')
          .single()
        if (payErr) throw new Error(payErr.message)
        paymentId = payment.id
      }

      const { data: sale, error: saleErr } = await supabase
        .from('sales')
        .insert({
          gym_id: activeGym.id,
          client_id: saleClientId || null,
          payment_id: paymentId,
          subtotal: cartSubtotal,
          discount: cartDiscount,
          total: cartTotal,
          status: 'COMPLETADO',
          sold_by: user.id,
        })
        .select('id')
        .single()
      if (saleErr) throw new Error(saleErr.message)

      if (paymentId) {
        await supabase.from('invoices').insert({
          gym_id: activeGym.id,
          payment_id: paymentId,
          client_id: saleClientId || null,
          document_type: 'COMPROBANTE_VENTA',
          sequential_number: receiptNo,
          subtotal: paidNow,
          tax_rate: 0,
          tax_amount: 0,
          total: paidNow,
          status: 'COMPLETADO',
          created_by: user.id,
        })
      }

      if (isCreditSale && creditBalance > 0.009) {
        const { data: recRow, error: recErr } = await supabase
          .from('client_receivables')
          .insert({
            gym_id: activeGym.id,
            client_id: saleClientId,
            source_type: 'POS',
            sale_id: sale.id,
            concept: `Consumo POS (${receiptNo}): ${itemsSummary}`.slice(0, 160),
            total_amount: cartTotal,
            paid_amount: paidNow,
            due_date: creditDueDate || null,
            status: paidNow > 0 ? 'PARCIAL' : 'PENDIENTE',
            created_by: user.id,
          })
          .select('id')
          .single()
        if (recErr) throw new Error(recErr.message)

        if (paymentId && paidNow > 0 && recRow?.id) {
          await supabase.from('receivable_payments').insert({
            gym_id: activeGym.id,
            receivable_id: recRow.id,
            payment_id: paymentId,
            amount: paidNow,
            notes: `Abono inicial venta ${receiptNo}`,
            created_by: user.id,
          })
        }
      }

      for (const item of cart) {
        await supabase.from('sale_items').insert({
          sale_id: sale.id,
          product_id: item.product.id,
          quantity: item.qty,
          unit_price: item.product.sale_price,
          subtotal: Number(item.product.sale_price) * item.qty,
        })

        if (!isPreparedProduct(item.product)) {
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
      }

      const selectedClient = (clients as any[]).find((c) => c.id === saleClientId)
      const ticket: PrintableSaleTicket = {
        receiptNumber: receiptNo,
        gymName: activeGym.commercial_name,
        gymTaxId: activeGym.tax_id,
        gymAddress: activeGym.address,
        gymPhone: activeGym.phone,
        date: new Date().toISOString(),
        clientName: selectedClient
          ? `${selectedClient.first_name} ${selectedClient.last_name}`
          : 'Público general',
        paymentMethodName: pm.name,
        bankReference: bankReference.trim() || null,
        items: cart.map((i) => ({
          code: i.product.barcode,
          name: i.product.name,
          qty: i.qty,
          unitPrice: Number(i.product.sale_price),
          subtotal: Number(i.product.sale_price) * i.qty,
        })),
        subtotal: cartSubtotal,
        discount: cartDiscount,
        total: cartTotal,
        cashReceived: pm.is_cash && cashReceived > 0 ? cashReceived : null,
        changeDue: pm.is_cash && cashReceived > 0 ? changeDue : null,
        currency,
      }
      return ticket
    },
    onSuccess: (ticket) => {
      toast.success(`Venta ${ticket.receiptNumber} cobrada e integrada en Caja`)
      setCart([])
      setDiscountInput('')
      setCashReceivedInput('')
      setBankReference('')
      setSaleClientId('')
      setIsCreditSale(false)
      setCreditInitialPayment('0')
      setCreditDueDate('')
      setTicketPreview(ticket)
      queryClient.invalidateQueries({ queryKey: ['products'] })
      queryClient.invalidateQueries({ queryKey: ['pos-sales-history'] })
      queryClient.invalidateQueries({ queryKey: ['client-receivables'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard-metrics'] })
      queryClient.invalidateQueries({ queryKey: ['cash-register-active'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const openNewProductModal = () => {
    setEditingProduct(null)
    setProdForm({
      short_code: '',
      name: '',
      category_id: (categories as any[])[0]?.id ?? '',
      description: '',
      is_prepared: false,
      cost_price: '',
      sale_price: '',
      stock: '10',
      min_stock: '5',
      supplier_id: '',
    })
    setProdModal(true)
  }

  const openEditProductModal = (p: any) => {
    setEditingProduct(p)
    setProdForm({
      short_code: p.barcode ?? '',
      name: p.name,
      category_id: p.category_id ?? '',
      description: cleanDescription(p.description),
      is_prepared: isPreparedProduct(p),
      cost_price: String(p.cost_price ?? 0),
      sale_price: String(p.sale_price ?? 0),
      stock: String(p.stock ?? 0),
      min_stock: String(p.min_stock ?? 5),
      supplier_id: p.supplier_id ?? '',
    })
    setProdModal(true)
  }

  const profitMarginPct = useMemo(() => {
    const cost = Number(prodForm.cost_price || 0)
    const sale = Number(prodForm.sale_price || 0)
    if (sale <= 0) return null
    if (cost <= 0) return 100
    return Math.round(((sale - cost) / sale) * 100)
  }, [prodForm.cost_price, prodForm.sale_price])

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Punto de Venta e Inventario</h1>
          <p className="text-xs text-muted-foreground">
            Códigos rápidos (ej. AG, JU, PR), bebidas preparadas al momento, control de stock y
            cobro integrado con caja.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setCatModal(true)}>
            <Tag className="h-3.5 w-3.5" />
            Categoría
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEditingSupplier(null)
              setSupForm({ name: '', tax_id: '', phone: '', email: '', address: '' })
              setSupModal(true)
            }}
          >
            <Truck className="h-3.5 w-3.5" />
            Proveedor
          </Button>
          <Button size="sm" onClick={openNewProductModal}>
            <Plus className="h-3.5 w-3.5" />
            Nuevo Producto
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Ventas de Hoy
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums">
            {formatCurrency(todaySalesTotal, currency)}
          </p>
          <p className="text-[11px] text-muted-foreground">{todaySales.length} comprobante(s)</p>
        </div>
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Productos Activos
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums">{products.length}</p>
          <p className="text-[11px] text-muted-foreground">{categories.length} categoría(s)</p>
        </div>
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Alertas de Stock
          </p>
          <p
            className={`mt-1 text-xl font-bold tabular-nums ${
              lowStockCount > 0 ? 'text-destructive' : ''
            }`}
          >
            {lowStockCount}
          </p>
          <p className="text-[11px] text-muted-foreground">En stock mínimo o agotado</p>
        </div>
        <div className="rounded-md border border-border bg-card p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Valor en Stock
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums">
            {formatCurrency(inventoryRetailValue, currency)}
          </p>
          <p className="text-[11px] text-muted-foreground">A precio de venta</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar gap-1 border-b border-border text-xs">
        {(
          [
            ['pos', `Punto de Venta${cart.length > 0 ? ` (${cart.reduce((a, b) => a + b.qty, 0)})` : ''}`],
            ['products', `Catálogo e Inventario (${products.length})`],
            ['sales', `Historial de Ventas (${recentSales.length})`],
            ['suppliers', `Proveedores (${suppliers.length})`],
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

      {/* ==================== TAB 1: PUNTO DE VENTA (POS) ==================== */}
      {tab === 'pos' && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Izquierda: Buscador rápido + Categorías + Cuadrícula táctil */}
          <div className="space-y-4 lg:col-span-7 xl:col-span-8">
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  ref={posInputRef}
                  value={posSearch}
                  onChange={(e) => setPosSearch(e.target.value)}
                  onKeyDown={handleQuickCodeEnter}
                  placeholder="Escribe código rápido (ej. AG, JU, PR) o nombre y presiona Enter..."
                  className="pl-9 h-10 text-sm"
                />
              </div>
              {posSearch && (
                <Button type="button" variant="outline" onClick={() => setPosSearch('')}>
                  Limpiar
                </Button>
              )}
            </div>

            {/* Filtros de categoría */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setPosCategoryId('ALL')}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  posCategoryId === 'ALL'
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-card text-muted-foreground hover:border-foreground hover:text-foreground'
                }`}
              >
                Todos ({products.length})
              </button>
              {(categories as any[]).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setPosCategoryId(cat.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    posCategoryId === cat.id
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card text-muted-foreground hover:border-foreground hover:text-foreground'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Cuadrícula de productos */}
            {posProducts.length === 0 ? (
              <div className="rounded-md border border-dashed border-border bg-card p-10 text-center space-y-3">
                <Package className="mx-auto h-8 w-8 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">
                    {products.length === 0
                      ? 'Aún no tienes productos registrados'
                      : 'No hay productos que coincidan con tu búsqueda'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Crea productos con códigos cortos como AG (Agua), JU (Jugo) o PR (Proteína) para
                    vender en un toque.
                  </p>
                </div>
                {products.length === 0 && (
                  <Button size="sm" onClick={openNewProductModal}>
                    <Plus className="h-3.5 w-3.5" />
                    Crear Primer Producto
                  </Button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {posProducts.map((p) => {
                  const prepared = isPreparedProduct(p)
                  const outOfStock = !prepared && Number(p.stock) <= 0
                  const inCartQty = cart.find((i) => i.product.id === p.id)?.qty ?? 0

                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={outOfStock}
                      onClick={() => addToCart(p)}
                      className={`group relative flex flex-col justify-between rounded-md border p-3.5 text-left transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        inCartQty > 0
                          ? 'border-foreground bg-secondary/70 ring-1 ring-foreground'
                          : 'border-border bg-card hover:border-foreground hover:bg-secondary/40'
                      }`}
                    >
                      {inCartQty > 0 && (
                        <span className="absolute -right-2 -top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-foreground px-1.5 text-[11px] font-bold text-background shadow">
                          {inCartQty}
                        </span>
                      )}

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-1">
                          <span className="inline-flex items-center rounded bg-foreground px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-background">
                            {p.barcode || 'S/C'}
                          </span>
                          {prepared ? (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-muted-foreground"
                              title="Preparado al momento"
                            >
                              <CupSoda className="h-3 w-3" />
                              Al momento
                            </span>
                          ) : (
                            <span
                              className={`text-[10px] font-semibold tabular-nums ${
                                p.stock <= p.min_stock ? 'text-destructive' : 'text-muted-foreground'
                              }`}
                            >
                              {p.stock} u.
                            </span>
                          )}
                        </div>

                        <div>
                          <p className="line-clamp-2 text-xs font-semibold leading-snug">{p.name}</p>
                          {p.product_categories?.name && (
                            <p className="mt-0.5 text-[10px] text-muted-foreground truncate">
                              {p.product_categories.name}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2">
                        <span className="text-sm font-bold tabular-nums">
                          {formatCurrency(Number(p.sale_price), currency)}
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground group-hover:text-foreground">
                          + Agregar
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Derecha: Ticket / Carrito de Cobro */}
          <div className="lg:col-span-5 xl:col-span-4">
            <div className="sticky top-4 rounded-md border border-border bg-card p-5 text-xs space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <ShoppingCart className="h-4 w-4" />
                  <h2 className="text-sm font-semibold">Ticket de Venta</h2>
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
                  >
                    Vaciar
                  </button>
                )}
              </div>

              {/* Lista de ítems */}
              {cart.length === 0 ? (
                <div className="py-10 text-center text-muted-foreground space-y-1">
                  <p className="font-medium text-foreground/80">Carrito vacío</p>
                  <p className="text-[11px]">
                    Toca un producto o escribe su código corto (ej. AG, JU) + Enter.
                  </p>
                </div>
              ) : (
                <div className="max-h-60 divide-y divide-border overflow-y-auto pr-1">
                  {cart.map((item) => (
                    <div key={item.product.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">
                          {item.product.barcode && (
                            <span className="mr-1.5 font-mono text-[10px] font-bold text-muted-foreground">
                              [{item.product.barcode}]
                            </span>
                          )}
                          {item.product.name}
                        </p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {formatCurrency(Number(item.product.sale_price), currency)} c/u
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product.id, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded border border-border hover:bg-secondary cursor-pointer"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-6 text-center font-mono font-semibold tabular-nums">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.product.id, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded border border-border hover:bg-secondary cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="w-16 text-right font-semibold tabular-nums">
                        {formatCurrency(Number(item.product.sale_price) * item.qty, currency)}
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

              {/* Cliente y Descuento */}
              <div className="space-y-2.5 border-t border-border pt-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">Cliente</label>
                  <select
                    value={saleClientId}
                    onChange={(e) => setSaleClientId(e.target.value)}
                    className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
                  >
                    <option value="">Público general (sin cliente)</option>
                    {(clients as any[]).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.first_name} {c.last_name} {c.access_code ? `(${c.access_code})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Opción: Vender a Crédito / A cuenta del cliente */}
                <label className="flex items-center gap-2 rounded border border-border bg-secondary/40 px-2.5 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isCreditSale}
                    onChange={(e) => setIsCreditSale(e.target.checked)}
                    className="h-3.5 w-3.5 accent-foreground"
                  />
                  <span className="font-medium">Dejar a cuenta / Crédito (Cuentas por Cobrar)</span>
                </label>

                {isCreditSale && (
                  <div className="grid grid-cols-2 gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2.5">
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium">Abono hoy ($)</label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        max={cartTotal}
                        value={creditInitialPayment}
                        onChange={(e) => setCreditInitialPayment(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium">Fecha límite</label>
                      <Input
                        type="date"
                        value={creditDueDate}
                        onChange={(e) => setCreditDueDate(e.target.value)}
                      />
                    </div>
                    <p className="col-span-2 text-[10px] font-medium">
                      Saldo a cuenta del cliente:{' '}
                      <strong>
                        {formatCurrency(
                          Math.max(0, cartTotal - Number(creditInitialPayment || 0)),
                          currency,
                        )}
                      </strong>
                    </p>
                  </div>
                )}

                {/* Método de pago como botones táctiles */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Método de Pago
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(paymentMethods as any[]).map((pm) => {
                      const active = activePaymentMethod?.id === pm.id
                      return (
                        <button
                          key={pm.id}
                          type="button"
                          onClick={() => setSalePaymentMethodId(pm.id)}
                          className={`rounded border px-2.5 py-2 text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'border-foreground bg-foreground text-background'
                              : 'border-border bg-secondary/40 text-foreground hover:border-foreground'
                          }`}
                        >
                          {pm.name}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {activePaymentMethod && !activePaymentMethod.is_cash && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Referencia bancaria / comprobante (opcional)
                    </label>
                    <Input
                      value={bankReference}
                      onChange={(e) => setBankReference(e.target.value)}
                      placeholder="Ej. # transferencia o voucher"
                    />
                  </div>
                )}

                {/* Descuento + Calculadora de cambio (si es efectivo) */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Descuento ($)
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={discountInput}
                      onChange={(e) => setDiscountInput(e.target.value)}
                    />
                  </div>
                  {activePaymentMethod?.is_cash && (
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        Efectivo recibido ($)
                      </label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder={cartTotal.toFixed(2)}
                        value={cashReceivedInput}
                        onChange={(e) => setCashReceivedInput(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                {activePaymentMethod?.is_cash && cartTotal > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {[
                      { label: 'Exacto', val: cartTotal },
                      { label: '$1', val: 1 },
                      { label: '$5', val: 5 },
                      { label: '$10', val: 10 },
                      { label: '$20', val: 20 },
                    ].map((b) => (
                      <button
                        key={b.label}
                        type="button"
                        onClick={() => setCashReceivedInput(b.val.toFixed(2))}
                        className="rounded border border-border bg-secondary/50 px-2 py-1 text-[10px] font-semibold hover:border-foreground cursor-pointer"
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Totales */}
              <div className="space-y-1.5 border-t border-border pt-3">
                {cartDiscount > 0 && (
                  <div className="flex justify-between text-muted-foreground tabular-nums">
                    <span>Subtotal</span>
                    <span>{formatCurrency(cartSubtotal, currency)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-lg font-bold tabular-nums">
                  <span>TOTAL</span>
                  <span>{formatCurrency(cartTotal, currency)}</span>
                </div>
                {activePaymentMethod?.is_cash && cashReceived > 0 && (
                  <div className="flex items-center justify-between rounded bg-secondary px-2.5 py-1.5 font-semibold tabular-nums">
                    <span>Cambio / Vuelto</span>
                    <span>{formatCurrency(changeDue, currency)}</span>
                  </div>
                )}
              </div>

              <Button
                className="h-11 w-full text-xs font-semibold uppercase tracking-wider"
                disabled={cart.length === 0 || checkoutMutation.isPending}
                onClick={() => checkoutMutation.mutate()}
              >
                <CheckCircle2 className="h-4 w-4" />
                {checkoutMutation.isPending ? 'Procesando cobro...' : 'Cobrar y Emitir Ticket'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: CATÁLOGO E INVENTARIO ==================== */}
      {tab === 'products' && (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Buscar por código corto (AG, JU) o nombre..."
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={catalogCategoryId}
                onChange={(e) => setCatalogCategoryId(e.target.value)}
                className="h-9 rounded border border-input bg-card px-2.5 text-xs"
              >
                <option value="ALL">Todas las categorías</option>
                {(categories as any[]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {(
                [
                  ['ALL', 'Todos'],
                  ['LOW', 'Stock Bajo'],
                  ['OUT', 'Agotados'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStockFilter(k)}
                  className={`rounded border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                    stockFilter === k
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-md border border-border bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-2.5">Código</th>
                    <th className="px-4 py-2.5">Producto</th>
                    <th className="px-4 py-2.5">Categoría</th>
                    <th className="px-4 py-2.5 text-right">Costo</th>
                    <th className="px-4 py-2.5 text-right">Venta</th>
                    <th className="px-4 py-2.5 text-right">Stock</th>
                    <th className="px-4 py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {catalogProducts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                        No hay productos registrados en esta vista.
                      </td>
                    </tr>
                  ) : (
                    catalogProducts.map((p) => {
                      const prepared = isPreparedProduct(p)
                      return (
                        <tr key={p.id} className="hover:bg-muted/30">
                          <td className="px-4 py-2.5">
                            <span className="inline-flex rounded bg-foreground px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-background">
                              {p.barcode || '—'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="font-medium">{p.name}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {p.suppliers?.name || cleanDescription(p.description) || ''}
                            </p>
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground">
                            {p.product_categories?.name || 'General'}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums">
                            {formatCurrency(Number(p.cost_price), currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                            {formatCurrency(Number(p.sale_price), currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {prepared ? (
                              <Badge variant="outline">Al momento</Badge>
                            ) : (
                              <Badge variant={p.stock <= p.min_stock ? 'destructive' : 'outline'}>
                                {p.stock <= p.min_stock && (
                                  <AlertTriangle className="mr-1 h-3 w-3" />
                                )}
                                {p.stock} u.
                              </Badge>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              {!prepared && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 text-[11px]"
                                  onClick={() => {
                                    setRestockTarget(p)
                                    setRestockQty('12')
                                    setRestockNote('')
                                  }}
                                >
                                  <ArrowDownUp className="h-3 w-3" />
                                  Stock
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Editar producto"
                                onClick={() => openEditProductModal(p)}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Retirar producto"
                                className="text-muted-foreground hover:text-destructive"
                                onClick={() => deleteProductMutation.mutate(p.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: HISTORIAL DE VENTAS ==================== */}
      {tab === 'sales' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Comprobante</th>
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Cliente</th>
                  <th className="px-4 py-2.5">Detalle</th>
                  <th className="px-4 py-2.5">Método</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Ticket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recentSales.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                      Aún no se han registrado ventas en el punto de venta.
                    </td>
                  </tr>
                ) : (
                  (recentSales as any[]).map((s) => {
                    const clientName = s.clients
                      ? `${s.clients.first_name} ${s.clients.last_name}`
                      : 'Público general'
                    const pmName = s.payments?.payment_methods?.name || 'Efectivo'
                    const receiptNo = s.payments?.receipt_number || s.id.slice(0, 8)
                    const itemsList = (s.sale_items || []) as any[]

                    return (
                      <tr key={s.id} className="hover:bg-muted/30">
                        <td className="px-4 py-2.5 font-mono font-semibold">{receiptNo}</td>
                        <td className="px-4 py-2.5 text-muted-foreground">
                          {formatDateTime(s.sold_at)}
                        </td>
                        <td className="px-4 py-2.5">{clientName}</td>
                        <td className="px-4 py-2.5 text-muted-foreground">
                          {itemsList
                            .map((it) => `${it.quantity}× ${it.products?.name || 'Producto'}`)
                            .join(', ') || '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant="outline">{pmName}</Badge>
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          {formatCurrency(Number(s.total), currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-[11px]"
                            onClick={() =>
                              setTicketPreview({
                                receiptNumber: receiptNo,
                                gymName: activeGym?.commercial_name || 'ENSING Fit',
                                gymTaxId: activeGym?.tax_id,
                                gymAddress: activeGym?.address,
                                gymPhone: activeGym?.phone,
                                date: s.sold_at,
                                clientName,
                                paymentMethodName: pmName,
                                bankReference: s.payments?.bank_reference,
                                items: itemsList.map((it) => ({
                                  code: it.products?.barcode,
                                  name: it.products?.name || 'Producto',
                                  qty: Number(it.quantity),
                                  unitPrice: Number(it.unit_price),
                                  subtotal: Number(it.subtotal),
                                })),
                                subtotal: Number(s.subtotal),
                                discount: Number(s.discount || 0),
                                total: Number(s.total),
                                currency,
                              })
                            }
                          >
                            <Printer className="h-3 w-3" />
                            Ver
                          </Button>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: PROVEEDORES ==================== */}
      {tab === 'suppliers' && (
        <div className="overflow-hidden rounded-md border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Proveedor</th>
                  <th className="px-4 py-2.5">RUC / ID</th>
                  <th className="px-4 py-2.5">Teléfono</th>
                  <th className="px-4 py-2.5">Correo</th>
                  <th className="px-4 py-2.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {suppliers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      No hay proveedores registrados.
                    </td>
                  </tr>
                ) : (
                  (suppliers as any[]).map((s) => (
                    <tr key={s.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5">
                        <p className="font-medium">{s.name}</p>
                        {s.address && (
                          <p className="text-[11px] text-muted-foreground">{s.address}</p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{s.tax_id || '—'}</td>
                      <td className="px-4 py-2.5">{s.phone || '—'}</td>
                      <td className="px-4 py-2.5">{s.email || '—'}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            setEditingSupplier(s)
                            setSupForm({
                              name: s.name || '',
                              tax_id: s.tax_id || '',
                              phone: s.phone || '',
                              email: s.email || '',
                              address: s.address || '',
                            })
                            setSupModal(true)
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== MODAL: NUEVO / EDITAR PRODUCTO ==================== */}
      <Modal
        open={prodModal}
        onClose={() => setProdModal(false)}
        title={editingProduct ? 'Editar Producto' : 'Nuevo Producto'}
        description="Asigna un código corto fácil de recordar (ej. AG para Agua, JU para Jugo, PR para Proteína)."
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            saveProductMutation.mutate()
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1 sm:col-span-2">
              <label className="font-medium">Nombre del producto *</label>
              <Input
                placeholder="Ej. Agua Mineral 500ml, Jugo Verde, Batido Proteína..."
                value={prodForm.name}
                onChange={(e) => {
                  const nextName = e.target.value
                  setProdForm((prev) => ({
                    ...prev,
                    name: nextName,
                    short_code:
                      !editingProduct && !prev.short_code
                        ? suggestShortCode(nextName, existingCodes)
                        : prev.short_code,
                  }))
                }}
                required
              />
            </div>

            <div className="space-y-1">
              <label className="font-medium">Código Rápido (POS)</label>
              <div className="flex gap-1">
                <Input
                  placeholder="Ej. AG, JU, PR"
                  value={prodForm.short_code}
                  maxLength={10}
                  onChange={(e) =>
                    setProdForm({ ...prodForm, short_code: e.target.value.toUpperCase() })
                  }
                  className="font-mono font-bold uppercase"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  title="Sugerir código corto automático"
                  onClick={() =>
                    setProdForm((prev) => ({
                      ...prev,
                      short_code: suggestShortCode(prev.name, existingCodes),
                    }))
                  }
                >
                  Auto
                </Button>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-medium">Categoría</label>
                <button
                  type="button"
                  onClick={() => setCatModal(true)}
                  className="text-[11px] font-medium underline underline-offset-2 cursor-pointer"
                >
                  + Crear categoría
                </button>
              </div>
              <select
                value={prodForm.category_id}
                onChange={(e) => setProdForm({ ...prodForm, category_id: e.target.value })}
                className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
              >
                <option value="">Sin categoría (General)</option>
                {(categories as any[]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-medium">Proveedor (opcional)</label>
              <select
                value={prodForm.supplier_id}
                onChange={(e) => setProdForm({ ...prodForm, supplier_id: e.target.value })}
                className="h-9 w-full rounded border border-input bg-card px-2.5 text-xs"
              >
                <option value="">Sin proveedor asignado</option>
                {(suppliers as any[]).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Toggle preparado al momento (jugos, batidos, café) */}
          <label className="flex items-start gap-2.5 rounded border border-border bg-secondary/40 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={prodForm.is_prepared}
              onChange={(e) => setProdForm({ ...prodForm, is_prepared: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-foreground"
            />
            <div>
              <p className="font-medium">Producto preparado al momento (jugos, batidos, café)</p>
              <p className="text-[11px] text-muted-foreground">
                No descuenta stock físico ni se bloquea por inventario; siempre disponible para
                vender en el POS.
              </p>
            </div>
          </label>

          {/* Precios y Stock con etiquetas claras */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Precio de compra / costo ($)</label>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="0.50"
                value={prodForm.cost_price}
                onChange={(e) => setProdForm({ ...prodForm, cost_price: e.target.value })}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-medium">Precio de venta al público ($) *</label>
                {profitMarginPct !== null && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    Margen: {profitMarginPct}%
                  </span>
                )}
              </div>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="1.50"
                value={prodForm.sale_price}
                onChange={(e) => setProdForm({ ...prodForm, sale_price: e.target.value })}
                required
              />
            </div>
          </div>

          {!prodForm.is_prepared && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium">Stock disponible (unidades)</label>
                <Input
                  type="number"
                  min="0"
                  placeholder="24"
                  value={prodForm.stock}
                  onChange={(e) => setProdForm({ ...prodForm, stock: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Stock mínimo (alerta)</label>
                <Input
                  type="number"
                  min="0"
                  placeholder="5"
                  value={prodForm.min_stock}
                  onChange={(e) => setProdForm({ ...prodForm, min_stock: e.target.value })}
                />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label className="font-medium">Nota / presentación (opcional)</label>
            <Input
              placeholder="Ej. Botella 500ml fría, Vaso 16oz con proteína..."
              value={prodForm.description}
              onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setProdModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saveProductMutation.isPending}>
              {saveProductMutation.isPending ? 'Guardando...' : 'Guardar Producto'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ==================== MODAL: REPONER / AJUSTAR STOCK ==================== */}
      <Modal
        open={Boolean(restockTarget)}
        onClose={() => setRestockTarget(null)}
        title={`Mover Stock — ${restockTarget?.name || ''}`}
        description={`Stock actual: ${restockTarget?.stock ?? 0} unidades. Usa números positivos para entradas o negativos para ajustes.`}
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            restockMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Cantidad a sumar o restar *</label>
            <Input
              type="number"
              value={restockQty}
              onChange={(e) => setRestockQty(e.target.value)}
              required
            />
            <div className="flex gap-1.5 pt-1">
              {[6, 12, 24, 50].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRestockQty(String(n))}
                  className="rounded border border-border bg-secondary/60 px-2 py-1 text-[11px] font-medium hover:border-foreground cursor-pointer"
                >
                  +{n}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium">Motivo / observación</label>
            <Input
              placeholder="Ej. Compra proveedor, reposición semanal..."
              value={restockNote}
              onChange={(e) => setRestockNote(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setRestockTarget(null)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={restockMutation.isPending}>
              Aplicar Movimiento
            </Button>
          </div>
        </form>
      </Modal>

      {/* ==================== MODAL: CATEGORÍA ==================== */}
      <Modal
        open={catModal}
        onClose={() => setCatModal(false)}
        title="Nueva Categoría de Productos"
        description="Organiza el punto de venta por tipo de producto."
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createCategoryMutation.mutate(newCategoryName)
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Nombre de la categoría *</label>
            <Input
              placeholder="Ej. Aguas, Jugos Naturales, Proteínas..."
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] text-muted-foreground">Sugerencias rápidas para gimnasio:</p>
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTED_GYM_CATEGORIES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setNewCategoryName(s)}
                  className="rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] hover:border-foreground cursor-pointer"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCatModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createCategoryMutation.isPending}>
              Crear Categoría
            </Button>
          </div>
        </form>
      </Modal>

      {/* ==================== MODAL: PROVEEDOR ==================== */}
      <Modal
        open={supModal}
        onClose={() => setSupModal(false)}
        title={editingSupplier ? 'Editar Proveedor' : 'Nuevo Proveedor'}
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            saveSupplierMutation.mutate()
          }}
          className="space-y-3 text-xs"
        >
          <div className="space-y-1">
            <label className="font-medium">Razón social / Nombre *</label>
            <Input
              placeholder="Ej. Distribuidora Fitness S.A."
              value={supForm.name}
              onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
              required
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium">RUC / Identificación</label>
            <Input
              placeholder="Ej. 1790012345001"
              value={supForm.tax_id}
              onChange={(e) => setSupForm({ ...supForm, tax_id: e.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Teléfono</label>
              <Input
                placeholder="0999999999"
                value={supForm.phone}
                onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Correo</label>
              <Input
                type="email"
                placeholder="ventas@proveedor.com"
                value={supForm.email}
                onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Dirección</label>
            <Input
              placeholder="Dirección del proveedor"
              value={supForm.address}
              onChange={(e) => setSupForm({ ...supForm, address: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setSupModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saveSupplierMutation.isPending}>
              Guardar Proveedor
            </Button>
          </div>
        </form>
      </Modal>

      {/* ==================== MODAL: TICKET IMPRIMIBLE ==================== */}
      <SaleTicketModal ticket={ticketPreview} onClose={() => setTicketPreview(null)} />
    </div>
  )
}
