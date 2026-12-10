-- ============================================================================
-- ENSING Fit — Migración 0002: Seguridad RLS Multi-Tenant, Triggers y RPCs
-- ============================================================================

-- ============================================================================
-- 1. FUNCIONES AUXILIARES DE SEGURIDAD (SECURITY DEFINER)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_my_gym_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT gym_id FROM public.profiles WHERE id = auth.uid() AND active = TRUE;
$$;

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND active = TRUE;
$$;

CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT role = 'SUPERADMIN' FROM public.profiles WHERE id = auth.uid() AND active = TRUE), FALSE);
$$;

CREATE OR REPLACE FUNCTION public.has_any_role(p_roles public.user_role[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT role = ANY(p_roles) FROM public.profiles WHERE id = auth.uid() AND active = TRUE), FALSE);
$$;

-- ============================================================================
-- 2. TRIGGERS DE AUDITORÍA, INTEGRIDAD FINANCIERA Y TIMESTAMPS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_financial_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'No está permitido eliminar registros financieros o de auditoría (%). Utilice anulación controlada.', TG_TABLE_NAME;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_closed_cash_register_edit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.user_role;
BEGIN
  IF OLD.locked = TRUE OR OLD.status = 'CERRADA' THEN
    v_role := public.get_my_role();
    IF v_role NOT IN ('SUPERADMIN', 'ADMINISTRADOR') THEN
      RAISE EXCEPTION 'Un cierre de caja finalizado no puede modificarse sin autorización administrativa.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_financial_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, old_data, new_data)
  VALUES (
    COALESCE(NEW.gym_id, OLD.gym_id),
    auth.uid(),
    TG_TABLE_NAME,
    COALESCE(NEW.id, OLD.id),
    TG_OP,
    CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) ELSE NULL END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

-- Aplicar triggers de integridad financiera
DROP TRIGGER IF EXISTS trg_no_delete_payments ON public.payments;
CREATE TRIGGER trg_no_delete_payments BEFORE DELETE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_delete();

DROP TRIGGER IF EXISTS trg_no_delete_expenses ON public.expenses;
CREATE TRIGGER trg_no_delete_expenses BEFORE DELETE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_delete();

DROP TRIGGER IF EXISTS trg_no_delete_cash_registers ON public.cash_registers;
CREATE TRIGGER trg_no_delete_cash_registers BEFORE DELETE ON public.cash_registers FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_delete();

DROP TRIGGER IF EXISTS trg_no_delete_invoices ON public.invoices;
CREATE TRIGGER trg_no_delete_invoices BEFORE DELETE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_delete();

DROP TRIGGER IF EXISTS trg_no_delete_audit_logs ON public.audit_logs;
CREATE TRIGGER trg_no_delete_audit_logs BEFORE DELETE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_delete();

DROP TRIGGER IF EXISTS trg_protect_closed_cash_register ON public.cash_registers;
CREATE TRIGGER trg_protect_closed_cash_register BEFORE UPDATE ON public.cash_registers FOR EACH ROW EXECUTE FUNCTION public.prevent_closed_cash_register_edit();

-- Aplicar triggers de auditoría
DROP TRIGGER IF EXISTS trg_audit_payments ON public.payments;
CREATE TRIGGER trg_audit_payments AFTER INSERT OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.audit_financial_changes();

DROP TRIGGER IF EXISTS trg_audit_expenses ON public.expenses;
CREATE TRIGGER trg_audit_expenses AFTER INSERT OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.audit_financial_changes();

DROP TRIGGER IF EXISTS trg_audit_cash_registers ON public.cash_registers;
CREATE TRIGGER trg_audit_cash_registers AFTER INSERT OR UPDATE ON public.cash_registers FOR EACH ROW EXECUTE FUNCTION public.audit_financial_changes();

DROP TRIGGER IF EXISTS trg_audit_invoices ON public.invoices;
CREATE TRIGGER trg_audit_invoices AFTER INSERT OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.audit_financial_changes();

-- Trigger automático al registrar un nuevo usuario en Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.email,
    COALESCE((NEW.raw_user_meta_data->>'role')::public.user_role, 'ADMINISTRADOR')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- 3. ROW LEVEL SECURITY (RLS) ESTRICTO MULTI-TENANT Y POR ROLES
-- ============================================================================

ALTER TABLE public.gyms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.biometric_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.biometric_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.access_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_registers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trainer_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routine_exercises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.body_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- GYMS
CREATE POLICY "gyms_select_own_or_superadmin" ON public.gyms
  FOR SELECT USING (id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "gyms_update_admin_or_superadmin" ON public.gyms
  FOR UPDATE USING (
    public.is_superadmin() OR (id = public.get_my_gym_id() AND public.has_any_role(ARRAY['ADMINISTRADOR']::public.user_role[]))
  );

CREATE POLICY "gyms_insert_superadmin" ON public.gyms
  FOR INSERT WITH CHECK (public.is_superadmin());

-- PROFILES
CREATE POLICY "profiles_select_same_gym" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "profiles_update_self_or_admin" ON public.profiles
  FOR UPDATE USING (
    id = auth.uid()
    OR public.is_superadmin()
    OR (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['ADMINISTRADOR']::public.user_role[]))
  );

-- CLIENTS
CREATE POLICY "clients_tenant_select" ON public.clients
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "clients_tenant_write" ON public.clients
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'RECEPCIONISTA', 'CAJERO']::public.user_role[]))
    OR public.is_superadmin()
  );

-- CLIENT DOCUMENTS
CREATE POLICY "client_docs_tenant_all" ON public.client_documents
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

-- MEMBERSHIP PLANS
CREATE POLICY "plans_tenant_select" ON public.membership_plans
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "plans_tenant_write" ON public.membership_plans
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

-- MEMBERSHIPS & HISTORY
CREATE POLICY "memberships_tenant_select" ON public.memberships
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "memberships_tenant_write" ON public.memberships
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'RECEPCIONISTA', 'CAJERO']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "membership_history_tenant_all" ON public.membership_history
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

-- BIOMETRIC DEVICES, CREDENTIALS & ACCESS LOGS
CREATE POLICY "biometric_devices_tenant_select" ON public.biometric_devices
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "biometric_devices_tenant_write" ON public.biometric_devices
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "biometric_credentials_tenant_all" ON public.biometric_credentials
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'RECEPCIONISTA']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "access_logs_tenant_select" ON public.access_logs
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "access_logs_tenant_insert" ON public.access_logs
  FOR INSERT WITH CHECK (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'RECEPCIONISTA']::public.user_role[]))
    OR public.is_superadmin()
  );

-- PAYMENT METHODS, CASH REGISTERS, PAYMENTS, EXPENSES, INVOICES
CREATE POLICY "payment_methods_tenant_select" ON public.payment_methods
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "payment_methods_tenant_write" ON public.payment_methods
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "cash_registers_tenant_select" ON public.cash_registers
  FOR SELECT USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CAJERO', 'RECEPCIONISTA', 'CONTADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "cash_registers_tenant_write" ON public.cash_registers
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CAJERO']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "payments_tenant_select" ON public.payments
  FOR SELECT USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CAJERO', 'RECEPCIONISTA', 'CONTADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "payments_tenant_write" ON public.payments
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CAJERO', 'RECEPCIONISTA']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "expenses_tenant_select" ON public.expenses
  FOR SELECT USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CAJERO', 'CONTADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "expenses_tenant_write" ON public.expenses
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CAJERO']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "invoices_tenant_select" ON public.invoices
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "invoices_tenant_write" ON public.invoices
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CAJERO', 'RECEPCIONISTA']::public.user_role[]))
    OR public.is_superadmin()
  );

-- STAFF, TRAINERS, ROUTINES & MEASUREMENTS
CREATE POLICY "staff_tenant_select" ON public.staff
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "staff_tenant_write" ON public.staff
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "staff_attendance_tenant_all" ON public.staff_attendance
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "trainer_assignments_tenant_all" ON public.trainer_assignments
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "routines_tenant_all" ON public.routines
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "routine_exercises_tenant_all" ON public.routine_exercises
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.routines r
      WHERE r.id = routine_id AND (r.gym_id = public.get_my_gym_id() OR public.is_superadmin())
    )
  );

CREATE POLICY "body_measurements_tenant_all" ON public.body_measurements
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

-- INVENTORY & SALES
CREATE POLICY "product_categories_tenant_all" ON public.product_categories
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "suppliers_tenant_all" ON public.suppliers
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "products_tenant_all" ON public.products
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "sales_tenant_all" ON public.sales
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "sale_items_tenant_all" ON public.sale_items
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.sales s
      WHERE s.id = sale_id AND (s.gym_id = public.get_my_gym_id() OR public.is_superadmin())
    )
  );

CREATE POLICY "inventory_movements_tenant_all" ON public.inventory_movements
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

-- NOTIFICATIONS & AUDIT LOGS
CREATE POLICY "notifications_tenant_all" ON public.notifications
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

CREATE POLICY "audit_logs_tenant_select" ON public.audit_logs
  FOR SELECT USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'CONTADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

CREATE POLICY "audit_logs_insert_authenticated" ON public.audit_logs
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- ============================================================================
-- 4. RPC DE ONBOARDING MULTI-TENANT (CREAR GIMNASIO INICIAL)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.bootstrap_new_gym(
  p_commercial_name TEXT,
  p_tax_id TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_gym_id UUID;
  v_gym_count INTEGER;
  v_assigned_role public.user_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debe iniciar sesión para crear un gimnasio.';
  END IF;

  SELECT COUNT(*) INTO v_gym_count FROM public.gyms;
  v_assigned_role := CASE WHEN v_gym_count = 0 THEN 'SUPERADMIN'::public.user_role ELSE 'ADMINISTRADOR'::public.user_role END;

  INSERT INTO public.gyms (commercial_name, tax_id, phone, address, saas_plan)
  VALUES (p_commercial_name, p_tax_id, p_phone, p_address, 'EMPRESARIAL')
  RETURNING id INTO v_gym_id;

  UPDATE public.profiles
  SET gym_id = v_gym_id, role = v_assigned_role, updated_at = NOW()
  WHERE id = auth.uid();

  -- Sembrar métodos de pago predeterminados
  INSERT INTO public.payment_methods (gym_id, code, name, is_cash, requires_reference)
  VALUES
    (v_gym_id, 'EFECTIVO', 'Efectivo', TRUE, FALSE),
    (v_gym_id, 'TRANSFERENCIA', 'Transferencia bancaria', FALSE, TRUE),
    (v_gym_id, 'TARJETA_CREDITO', 'Tarjeta de crédito', FALSE, TRUE),
    (v_gym_id, 'TARJETA_DEBITO', 'Tarjeta de débito', FALSE, TRUE)
  ON CONFLICT (gym_id, code) DO NOTHING;

  -- Sembrar planes iniciales configurables
  INSERT INTO public.membership_plans (gym_id, name, category, price, duration_days, benefits)
  VALUES
    (v_gym_id, 'Pase Diario', 'DIARIO', 5.00, 1, ARRAY['Acceso completo por 1 día']),
    (v_gym_id, 'Plan Semanal', 'SEMANAL', 15.00, 7, ARRAY['Acceso 7 días', 'Área de musculación y cardio']),
    (v_gym_id, 'Plan Quincenal', 'QUINCENAL', 25.00, 15, ARRAY['Acceso 15 días', 'Evaluación básica']),
    (v_gym_id, 'Plan Mensual', 'MENSUAL', 40.00, 30, ARRAY['Acceso ilimitado 30 días', 'Rutina inicial']),
    (v_gym_id, 'Plan Estudiante', 'ESTUDIANTE', 30.00, 30, ARRAY['Tarifa preferencial con carnet']),
    (v_gym_id, 'Plan Trimestral', 'TRIMESTRAL', 105.00, 90, ARRAY['Acceso 90 días', 'Seguimiento físico mensual']),
    (v_gym_id, 'Plan Semestral', 'SEMESTRAL', 195.00, 180, ARRAY['Acceso 180 días', '1 congelamiento incluido']),
    (v_gym_id, 'Plan Anual VIP', 'VIP', 360.00, 365, ARRAY['Acceso ilimitado 365 días', 'Entrenamiento guiado', 'Todas las áreas'])
  ;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (v_gym_id, auth.uid(), 'gyms', v_gym_id, 'BOOTSTRAP_GYM', jsonb_build_object('commercial_name', p_commercial_name, 'role', v_assigned_role));

  RETURN v_gym_id;
END;
$$;

-- ============================================================================
-- 5. RPC DEL DASHBOARD PRINCIPAL (CONSULTAS REALES MULTI-TENANT)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_dashboard_metrics(
  p_gym_id UUID,
  p_days INTEGER DEFAULT 14
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_gym UUID;
  v_today DATE := CURRENT_DATE;
  v_month_start DATE := date_trunc('month', CURRENT_DATE)::DATE;
  v_result JSONB;
  v_active_register RECORD;
  v_cash_income NUMERIC(12,2) := 0;
  v_transfer_income NUMERIC(12,2) := 0;
  v_card_income NUMERIC(12,2) := 0;
  v_other_income NUMERIC(12,2) := 0;
  v_cash_expenses NUMERIC(12,2) := 0;
  v_non_cash_expenses NUMERIC(12,2) := 0;
  v_cash_summary JSONB := NULL;
BEGIN
  v_user_gym := public.get_my_gym_id();
  IF NOT public.is_superadmin() AND (v_user_gym IS NULL OR v_user_gym <> p_gym_id) THEN
    RAISE EXCEPTION 'Acceso denegado a métricas de otro gimnasio.';
  END IF;

  -- Buscar caja abierta actual
  SELECT cr.*, p.full_name AS opened_by_name
  INTO v_active_register
  FROM public.cash_registers cr
  LEFT JOIN public.profiles p ON p.id = cr.opened_by
  WHERE cr.gym_id = p_gym_id AND cr.status = 'ABIERTA'
  ORDER BY cr.opened_at DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT
      COALESCE(SUM(CASE WHEN pm.is_cash THEN pay.amount ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN pm.code = 'TRANSFERENCIA' THEN pay.amount ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN pm.code IN ('TARJETA_CREDITO', 'TARJETA_DEBITO') THEN pay.amount ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN NOT pm.is_cash AND pm.code NOT IN ('TRANSFERENCIA', 'TARJETA_CREDITO', 'TARJETA_DEBITO') THEN pay.amount ELSE 0 END), 0)
    INTO v_cash_income, v_transfer_income, v_card_income, v_other_income
    FROM public.payments pay
    JOIN public.payment_methods pm ON pm.id = pay.payment_method_id
    WHERE pay.cash_register_id = v_active_register.id
      AND pay.status = 'COMPLETADO';

    SELECT
      COALESCE(SUM(CASE WHEN e.paid_in_cash THEN e.amount ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN NOT e.paid_in_cash THEN e.amount ELSE 0 END), 0)
    INTO v_cash_expenses, v_non_cash_expenses
    FROM public.expenses e
    WHERE e.cash_register_id = v_active_register.id
      AND e.status = 'COMPLETADO';

    v_cash_summary := jsonb_build_object(
      'id', v_active_register.id,
      'opened_at', v_active_register.opened_at,
      'opened_by_name', v_active_register.opened_by_name,
      'opening_balance', v_active_register.opening_balance,
      'cash_income', v_cash_income,
      'transfer_income', v_transfer_income,
      'card_income', v_card_income,
      'other_income', v_other_income,
      'cash_expenses', v_cash_expenses,
      'non_cash_expenses', v_non_cash_expenses,
      -- Fórmula estricta: Efectivo esperado = Saldo inicial + ingresos en efectivo - egresos pagados en efectivo
      'expected_cash', v_active_register.opening_balance + v_cash_income - v_cash_expenses,
      'total_electronic_income', v_transfer_income + v_card_income + v_other_income
    );
  END IF;

  SELECT jsonb_build_object(
    'kpis', jsonb_build_object(
      'total_clients', (SELECT COUNT(*) FROM public.clients WHERE gym_id = p_gym_id),
      'active_clients', (SELECT COUNT(*) FROM public.clients WHERE gym_id = p_gym_id AND status = 'ACTIVO'),
      'inactive_clients', (SELECT COUNT(*) FROM public.clients WHERE gym_id = p_gym_id AND status <> 'ACTIVO'),
      'expiring_memberships', (
        SELECT COUNT(*) FROM public.memberships
        WHERE gym_id = p_gym_id
          AND status IN ('ACTIVA', 'PROXIMA_A_VENCER')
          AND end_date BETWEEN v_today AND (v_today + INTERVAL '7 days')::DATE
      ),
      'expired_memberships', (
        SELECT COUNT(*) FROM public.memberships
        WHERE gym_id = p_gym_id
          AND (status = 'VENCIDA' OR (status = 'ACTIVA' AND end_date < v_today))
      ),
      'today_income', (
        SELECT COALESCE(SUM(amount), 0) FROM public.payments
        WHERE gym_id = p_gym_id AND status = 'COMPLETADO' AND paid_at::DATE = v_today
      ),
      'month_income', (
        SELECT COALESCE(SUM(amount), 0) FROM public.payments
        WHERE gym_id = p_gym_id AND status = 'COMPLETADO' AND paid_at::DATE >= v_month_start
      ),
      'today_expenses', (
        SELECT COALESCE(SUM(amount), 0) FROM public.expenses
        WHERE gym_id = p_gym_id AND status = 'COMPLETADO' AND expense_at::DATE = v_today
      ),
      'month_expenses', (
        SELECT COALESCE(SUM(amount), 0) FROM public.expenses
        WHERE gym_id = p_gym_id AND status = 'COMPLETADO' AND expense_at::DATE >= v_month_start
      ),
      'pending_payments_total', (
        SELECT COALESCE(SUM(amount), 0) FROM public.payments
        WHERE gym_id = p_gym_id AND status = 'PENDIENTE'
      ),
      'pending_payments_count', (
        SELECT COUNT(*) FROM public.payments
        WHERE gym_id = p_gym_id AND status = 'PENDIENTE'
      ),
      'entries_today', (
        SELECT COUNT(*) FROM public.access_logs
        WHERE gym_id = p_gym_id
          AND access_granted = TRUE
          AND direction = 'ENTRADA'
          AND accessed_at::DATE = v_today
      ),
      'currently_inside', (
        SELECT COUNT(*) FROM (
          SELECT DISTINCT ON (client_id) client_id, direction
          FROM public.access_logs
          WHERE gym_id = p_gym_id
            AND client_id IS NOT NULL
            AND access_granted = TRUE
            AND accessed_at::DATE = v_today
          ORDER BY client_id, accessed_at DESC
        ) latest
        WHERE latest.direction = 'ENTRADA'
      )
    ),
    'cash_register', v_cash_summary,
    'cashflow_series', (
      SELECT COALESCE(jsonb_agg(row_to_json(series) ORDER BY series.day), '[]'::jsonb)
      FROM (
        SELECT
          d::DATE AS day,
          COALESCE((
            SELECT SUM(amount) FROM public.payments
            WHERE gym_id = p_gym_id AND status = 'COMPLETADO' AND paid_at::DATE = d::DATE
          ), 0) AS income,
          COALESCE((
            SELECT SUM(amount) FROM public.expenses
            WHERE gym_id = p_gym_id AND status = 'COMPLETADO' AND expense_at::DATE = d::DATE
          ), 0) AS expenses
        FROM generate_series(v_today - (GREATEST(p_days, 7) - 1), v_today, INTERVAL '1 day') d
      ) series
    ),
    'payment_methods', (
      SELECT COALESCE(jsonb_agg(row_to_json(pm_stats)), '[]'::jsonb)
      FROM (
        SELECT
          pm.name AS method,
          pm.is_cash,
          COUNT(pay.id) AS count,
          COALESCE(SUM(pay.amount), 0) AS total
        FROM public.payment_methods pm
        LEFT JOIN public.payments pay
          ON pay.payment_method_id = pm.id
          AND pay.status = 'COMPLETADO'
          AND pay.paid_at::DATE >= v_month_start
        WHERE pm.gym_id = p_gym_id AND pm.active = TRUE
        GROUP BY pm.id, pm.name, pm.is_cash
        ORDER BY total DESC
      ) pm_stats
    ),
    'alerts', jsonb_build_object(
      'cash_register_closed', v_cash_summary IS NULL,
      'low_stock_products', (
        SELECT COUNT(*) FROM public.products
        WHERE gym_id = p_gym_id AND active = TRUE AND stock <= min_stock
      ),
      'offline_devices', (
        SELECT COUNT(*) FROM public.biometric_devices
        WHERE gym_id = p_gym_id AND active = TRUE AND online = FALSE
      ),
      'denied_access_today', (
        SELECT COUNT(*) FROM public.access_logs
        WHERE gym_id = p_gym_id AND access_granted = FALSE AND accessed_at::DATE = v_today
      )
    ),
    'recent_access', (
      SELECT COALESCE(jsonb_agg(row_to_json(ra)), '[]'::jsonb)
      FROM (
        SELECT
          al.id,
          al.accessed_at,
          al.direction,
          al.method,
          al.access_granted,
          al.denial_reason,
          COALESCE(c.first_name || ' ' || c.last_name, 'Desconocido') AS client_name,
          c.document_id
        FROM public.access_logs al
        LEFT JOIN public.clients c ON c.id = al.client_id
        WHERE al.gym_id = p_gym_id
        ORDER BY al.accessed_at DESC
        LIMIT 8
      ) ra
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;
