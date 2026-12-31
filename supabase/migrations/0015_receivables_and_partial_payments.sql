-- ============================================================================
-- MIGRACIÓN 0015: CUENTAS POR COBRAR, ABONOS Y PAGOS PARCIALES
-- ============================================================================
-- Permite registrar pagos parciales en membresías, ventas a crédito en el POS
-- (barra de jugos/aguas/suplementos) y deudas manuales, con historial de abonos
-- integrado automáticamente a Caja y alerta en la Pantalla de Registro.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.client_receivables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL DEFAULT 'OTRO' CHECK (source_type IN ('MEMBRESIA', 'POS', 'OTRO')),
  membership_id UUID REFERENCES public.memberships(id) ON DELETE SET NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  concept TEXT NOT NULL,
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount > 0),
  paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  balance NUMERIC(12, 2) GENERATED ALWAYS AS (GREATEST(0, total_amount - paid_amount)) STORED,
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_receivables_gym_status
  ON public.client_receivables(gym_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_client_receivables_client
  ON public.client_receivables(gym_id, client_id, status);

CREATE TABLE IF NOT EXISTS public.receivable_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  receivable_id UUID NOT NULL REFERENCES public.client_receivables(id) ON DELETE CASCADE,
  payment_id UUID REFERENCES public.payments(id) ON DELETE SET NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_receivable_payments_rec
  ON public.receivable_payments(receivable_id, paid_at DESC);

ALTER TABLE public.client_receivables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receivable_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "receivables_tenant_all" ON public.client_receivables;
CREATE POLICY "receivables_tenant_all" ON public.client_receivables
  FOR ALL
  TO authenticated
  USING (gym_id = public.get_my_gym_id() OR public.is_superadmin())
  WITH CHECK (gym_id = public.get_my_gym_id() OR public.is_superadmin());

DROP POLICY IF EXISTS "receivable_payments_tenant_all" ON public.receivable_payments;
CREATE POLICY "receivable_payments_tenant_all" ON public.receivable_payments
  FOR ALL
  TO authenticated
  USING (gym_id = public.get_my_gym_id() OR public.is_superadmin())
  WITH CHECK (gym_id = public.get_my_gym_id() OR public.is_superadmin());

-- RPC atómica: Registrar un abono parcial o total e integrarlo automáticamente en Caja
CREATE OR REPLACE FUNCTION public.pay_client_receivable(
  p_receivable_id UUID,
  p_amount NUMERIC,
  p_payment_method_id UUID,
  p_bank_reference TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_reg_id UUID;
  v_receipt TEXT;
  v_payment_id UUID;
  v_new_paid NUMERIC(12, 2);
  v_new_balance NUMERIC(12, 2);
  v_new_status TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para registrar abonos.';
  END IF;

  SELECT * INTO v_rec
  FROM public.client_receivables
  WHERE id = p_receivable_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cuenta por cobrar no encontrada.';
  END IF;

  IF NOT (public.is_superadmin() OR v_rec.gym_id = public.get_my_gym_id()) THEN
    RAISE EXCEPTION 'No tienes permisos sobre esta organización.';
  END IF;

  IF v_rec.status IN ('PAGADO', 'ANULADO') THEN
    RAISE EXCEPTION 'Esta cuenta ya está %.', v_rec.status;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'El monto del abono debe ser mayor a 0.';
  END IF;

  IF p_amount > v_rec.balance THEN
    RAISE EXCEPTION 'El abono ($%) supera el saldo pendiente ($%).', p_amount, v_rec.balance;
  END IF;

  -- Asegurar caja abierta automáticamente
  v_reg_id := public.ensure_open_cash_register(v_rec.gym_id, 0);
  v_receipt := 'ABO-' || LPAD((floor(random() * 900000) + 100000)::INT::TEXT, 6, '0');

  INSERT INTO public.payments (
    gym_id,
    cash_register_id,
    receipt_number,
    client_id,
    membership_id,
    concept,
    amount,
    payment_method_id,
    bank_reference,
    status,
    created_by
  )
  VALUES (
    v_rec.gym_id,
    v_reg_id,
    v_receipt,
    v_rec.client_id,
    v_rec.membership_id,
    'Abono: ' || v_rec.concept,
    p_amount,
    p_payment_method_id,
    NULLIF(btrim(COALESCE(p_bank_reference, '')), ''),
    'COMPLETADO',
    auth.uid()
  )
  RETURNING id INTO v_payment_id;

  INSERT INTO public.invoices (
    gym_id,
    payment_id,
    client_id,
    document_type,
    sequential_number,
    subtotal,
    tax_rate,
    tax_amount,
    total,
    status,
    created_by
  )
  VALUES (
    v_rec.gym_id,
    v_payment_id,
    v_rec.client_id,
    'RECIBO_PAGO',
    v_receipt,
    p_amount,
    0,
    0,
    p_amount,
    'COMPLETADO',
    auth.uid()
  );

  INSERT INTO public.receivable_payments (
    gym_id,
    receivable_id,
    payment_id,
    amount,
    notes,
    created_by
  )
  VALUES (
    v_rec.gym_id,
    v_rec.id,
    v_payment_id,
    p_amount,
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    auth.uid()
  );

  v_new_paid := v_rec.paid_amount + p_amount;
  v_new_balance := GREATEST(0, v_rec.total_amount - v_new_paid);
  v_new_status := CASE WHEN v_new_balance <= 0.009 THEN 'PAGADO' ELSE 'PARCIAL' END;

  UPDATE public.client_receivables
  SET paid_amount = v_new_paid,
      status = v_new_status,
      updated_at = NOW()
  WHERE id = v_rec.id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'receipt_number', v_receipt,
    'payment_id', v_payment_id,
    'new_paid', v_new_paid,
    'new_balance', v_new_balance,
    'status', v_new_status
  );
END;
$$;

-- RPC pública para mostrar alerta de saldo pendiente en la Pantalla de Registro (Kiosco)
CREATE OR REPLACE FUNCTION public.get_client_pending_balance(
  p_gym_id UUID,
  p_client_id UUID
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'pending_balance', COALESCE(SUM(balance), 0),
    'open_count', COUNT(*),
    'overdue_count', COUNT(*) FILTER (WHERE due_date IS NOT NULL AND due_date < CURRENT_DATE)
  )
  FROM public.client_receivables
  WHERE gym_id = p_gym_id
    AND client_id = p_client_id
    AND status IN ('PENDIENTE', 'PARCIAL')
    AND balance > 0;
$$;

GRANT EXECUTE ON FUNCTION public.pay_client_receivable(UUID, NUMERIC, UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_client_pending_balance(UUID, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
