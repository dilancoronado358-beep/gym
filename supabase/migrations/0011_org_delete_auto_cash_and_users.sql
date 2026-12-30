-- ============================================================================
-- ENSING Fit — Migración 0011:
-- 1. Prevención de organizaciones duplicadas + Eliminación segura de organizaciones
-- 2. Creación de usuarios de plataforma desde Administración (ADMIN / SUPERADMIN)
-- 3. Vinculación automática de pagos y egresos a la caja diaria activa
-- ============================================================================

-- 1. Actualizar trigger de protección financiera para permitir borrado SOLO
--    durante la eliminación controlada de una organización completa por SUPERADMIN
CREATE OR REPLACE FUNCTION public.prevent_financial_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('app.deleting_org', true) = 'true' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'No está permitido eliminar registros financieros o de auditoría (%). Utilice anulación controlada.', TG_TABLE_NAME;
END;
$$;

-- 2. Actualizar create_organization para impedir nombres duplicados
CREATE OR REPLACE FUNCTION public.create_organization(
  p_commercial_name TEXT,
  p_tax_id TEXT DEFAULT NULL,
  p_phone TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_email TEXT DEFAULT NULL,
  p_saas_plan public.saas_plan DEFAULT 'PROFESIONAL',
  p_currency_code TEXT DEFAULT 'USD'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT := btrim(COALESCE(p_commercial_name, ''));
  v_gym_id UUID;
  v_invite TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para crear una organización.';
  END IF;

  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo el Super Administrador puede crear nuevas organizaciones.';
  END IF;

  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'Ingresa un nombre comercial válido para la organización.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gyms
    WHERE lower(btrim(commercial_name)) = lower(v_name)
  ) THEN
    RAISE EXCEPTION 'Ya existe una organización con el nombre "%". Usa un nombre diferente.', v_name;
  END IF;

  v_invite := public.generate_gym_invite_code();

  INSERT INTO public.gyms (
    commercial_name, tax_id, phone, address, email, saas_plan, currency_code, invite_code, active
  )
  VALUES (
    v_name,
    NULLIF(btrim(COALESCE(p_tax_id, '')), ''),
    NULLIF(btrim(COALESCE(p_phone, '')), ''),
    NULLIF(btrim(COALESCE(p_address, '')), ''),
    NULLIF(btrim(COALESCE(p_email, '')), ''),
    p_saas_plan,
    COALESCE(NULLIF(btrim(p_currency_code), ''), 'USD'),
    v_invite,
    TRUE
  )
  RETURNING id INTO v_gym_id;

  INSERT INTO public.payment_methods (gym_id, code, name, is_cash, requires_reference)
  VALUES
    (v_gym_id, 'EFECTIVO', 'Efectivo', TRUE, FALSE),
    (v_gym_id, 'TRANSFERENCIA', 'Transferencia bancaria', FALSE, TRUE),
    (v_gym_id, 'TARJETA_CREDITO', 'Tarjeta de crédito', FALSE, TRUE),
    (v_gym_id, 'TARJETA_DEBITO', 'Tarjeta de débito', FALSE, TRUE)
  ON CONFLICT (gym_id, code) DO NOTHING;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    v_gym_id, auth.uid(), 'gyms', v_gym_id, 'CREATE_ORGANIZATION',
    jsonb_build_object('commercial_name', v_name, 'invite_code', v_invite)
  );

  RETURN jsonb_build_object('id', v_gym_id, 'commercial_name', v_name, 'invite_code', v_invite);
END;
$$;

-- 3. RPC: Eliminar organización completa de forma segura (solo SUPERADMIN)
CREATE OR REPLACE FUNCTION public.delete_organization_safely(p_gym_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_gym RECORD;
  v_total_gyms INTEGER;
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo el Super Administrador puede eliminar organizaciones.';
  END IF;

  SELECT * INTO v_gym FROM public.gyms WHERE id = p_gym_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organización no encontrada.';
  END IF;

  SELECT COUNT(*) INTO v_total_gyms FROM public.gyms;
  IF v_total_gyms <= 1 THEN
    RAISE EXCEPTION 'No puedes eliminar la única organización del sistema.';
  END IF;

  -- Activar permiso transaccional exclusivo para purgar datos de esta organización
  PERFORM set_config('app.deleting_org', 'true', true);

  -- Desvincular perfiles asignados a esta organización (sin borrar al usuario SuperAdmin)
  UPDATE public.profiles SET gym_id = NULL WHERE gym_id = p_gym_id;

  -- Limpiar tablas dependientes en orden seguro de llaves foráneas
  DELETE FROM public.invoices WHERE gym_id = p_gym_id;
  DELETE FROM public.sales WHERE gym_id = p_gym_id;
  DELETE FROM public.payments WHERE gym_id = p_gym_id;
  DELETE FROM public.expenses WHERE gym_id = p_gym_id;
  DELETE FROM public.cash_registers WHERE gym_id = p_gym_id;
  DELETE FROM public.payment_methods WHERE gym_id = p_gym_id;
  DELETE FROM public.inventory_movements WHERE gym_id = p_gym_id;
  DELETE FROM public.products WHERE gym_id = p_gym_id;
  DELETE FROM public.product_categories WHERE gym_id = p_gym_id;
  DELETE FROM public.suppliers WHERE gym_id = p_gym_id;
  DELETE FROM public.access_logs WHERE gym_id = p_gym_id;
  DELETE FROM public.biometric_credentials WHERE gym_id = p_gym_id;
  DELETE FROM public.biometric_devices WHERE gym_id = p_gym_id;
  DELETE FROM public.membership_history WHERE gym_id = p_gym_id;
  DELETE FROM public.memberships WHERE gym_id = p_gym_id;
  DELETE FROM public.membership_plans WHERE gym_id = p_gym_id;
  DELETE FROM public.body_measurements WHERE gym_id = p_gym_id;
  DELETE FROM public.routines WHERE gym_id = p_gym_id;
  DELETE FROM public.trainer_assignments WHERE gym_id = p_gym_id;
  DELETE FROM public.staff_attendance WHERE gym_id = p_gym_id;
  DELETE FROM public.staff WHERE gym_id = p_gym_id;
  DELETE FROM public.client_documents WHERE gym_id = p_gym_id;
  DELETE FROM public.clients WHERE gym_id = p_gym_id;
  DELETE FROM public.notifications WHERE gym_id = p_gym_id;
  DELETE FROM public.audit_logs WHERE gym_id = p_gym_id;

  DELETE FROM public.gyms WHERE id = p_gym_id;

  RETURN 'Organización "' || v_gym.commercial_name || '" eliminada correctamente.';
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_organization_safely(UUID) TO authenticated;

-- 4. RPC: Permitir a SUPERADMIN y ADMINISTRADOR crear/asignar usuarios de plataforma para su gimnasio
CREATE OR REPLACE FUNCTION public.assign_user_by_email_to_organization(
  p_email TEXT,
  p_full_name TEXT,
  p_gym_id UUID,
  p_role public.user_role
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_is_super BOOLEAN := public.is_superadmin();
  v_final_role public.user_role := p_role;
BEGIN
  IF NOT v_is_super THEN
    IF public.get_my_gym_id() <> p_gym_id OR NOT public.has_any_role(ARRAY['ADMINISTRADOR']::public.user_role[]) THEN
      RAISE EXCEPTION 'Solo administradores pueden crear usuarios de plataforma para esta organización.';
    END IF;
    -- Un Administrador normal no puede crear otro SUPERADMIN
    IF v_final_role = 'SUPERADMIN' THEN
      v_final_role := 'ADMINISTRADOR';
    END IF;
  END IF;

  SELECT id INTO v_user_id
  FROM auth.users
  WHERE lower(email) = lower(btrim(p_email))
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario no encontrado en autenticación (%).', p_email;
  END IF;

  UPDATE auth.users
  SET email_confirmed_at = COALESCE(email_confirmed_at, NOW())
  WHERE id = v_user_id;

  INSERT INTO public.profiles (id, gym_id, full_name, email, role, active)
  VALUES (v_user_id, p_gym_id, btrim(p_full_name), lower(btrim(p_email)), v_final_role, TRUE)
  ON CONFLICT (id) DO UPDATE
  SET gym_id = EXCLUDED.gym_id,
      full_name = CASE WHEN length(EXCLUDED.full_name) > 0 THEN EXCLUDED.full_name ELSE public.profiles.full_name END,
      role = EXCLUDED.role,
      active = TRUE,
      updated_at = NOW();

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    p_gym_id, auth.uid(), 'profiles', v_user_id, 'CREATE_AND_ASSIGN_USER',
    jsonb_build_object('email', lower(btrim(p_email)), 'role', v_final_role)
  );

  RETURN v_user_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_user_by_email_to_organization(TEXT, TEXT, UUID, public.user_role) TO authenticated;

-- 5. CAJA AUTOMÁTICA: Asegurar que siempre exista caja abierta y vincular pagos/egresos automáticamente
CREATE OR REPLACE FUNCTION public.ensure_open_cash_register(
  p_gym_id UUID,
  p_opening_balance NUMERIC DEFAULT 0
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg_id UUID;
  v_last_counted NUMERIC(12, 2);
  v_user_id UUID := auth.uid();
BEGIN
  SELECT id INTO v_reg_id
  FROM public.cash_registers
  WHERE gym_id = p_gym_id AND status = 'ABIERTA'
  ORDER BY opened_at DESC
  LIMIT 1;

  IF v_reg_id IS NOT NULL THEN
    RETURN v_reg_id;
  END IF;

  -- Si no se especifica saldo inicial, sugerir el último efectivo contado del cierre anterior (o 0)
  IF p_opening_balance IS NULL THEN
    SELECT COALESCE(counted_cash, expected_cash, 0) INTO v_last_counted
    FROM public.cash_registers
    WHERE gym_id = p_gym_id AND status = 'CERRADA'
    ORDER BY closed_at DESC
    LIMIT 1;
    p_opening_balance := COALESCE(v_last_counted, 0);
  END IF;

  IF v_user_id IS NULL THEN
    SELECT id INTO v_user_id FROM public.profiles WHERE gym_id = p_gym_id LIMIT 1;
  END IF;

  INSERT INTO public.cash_registers (gym_id, opened_by, opening_balance, opening_notes, status)
  VALUES (p_gym_id, v_user_id, GREATEST(COALESCE(p_opening_balance, 0), 0), 'Apertura automática del turno diario', 'ABIERTA')
  RETURNING id INTO v_reg_id;

  -- Vincular automáticamente cualquier pago o egreso de hoy que haya quedado huérfano sin caja
  UPDATE public.payments
  SET cash_register_id = v_reg_id
  WHERE gym_id = p_gym_id AND cash_register_id IS NULL AND paid_at::DATE = CURRENT_DATE;

  UPDATE public.expenses
  SET cash_register_id = v_reg_id
  WHERE gym_id = p_gym_id AND cash_register_id IS NULL AND expense_at::DATE = CURRENT_DATE;

  RETURN v_reg_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.ensure_open_cash_register(UUID, NUMERIC) TO authenticated;

-- Trigger automático en payments y expenses: si cash_register_id es NULL, asigna o abre caja del día automáticamente
CREATE OR REPLACE FUNCTION public.trg_auto_assign_cash_register()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.cash_register_id IS NULL THEN
    NEW.cash_register_id := public.ensure_open_cash_register(NEW.gym_id, 0);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payments_auto_cash_register ON public.payments;
CREATE TRIGGER trg_payments_auto_cash_register
  BEFORE INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_auto_assign_cash_register();

DROP TRIGGER IF EXISTS trg_expenses_auto_cash_register ON public.expenses;
CREATE TRIGGER trg_expenses_auto_cash_register
  BEFORE INSERT ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.trg_auto_assign_cash_register();

-- 6. RPC (Solo SUPERADMIN): Dejar una organización completamente en 0
-- Borra todos los datos operativos/prueba (clientes, membresías, caja, pagos, egresos,
-- accesos, inventario, ventas, personal, rutinas) conservando la organización, usuarios y métodos de pago.
CREATE OR REPLACE FUNCTION public.reset_organization_to_zero(
  p_gym_id UUID,
  p_keep_config BOOLEAN DEFAULT TRUE
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_gym RECORD;
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo el Super Administrador puede dejar una organización en 0.';
  END IF;

  SELECT * INTO v_gym FROM public.gyms WHERE id = p_gym_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organización no encontrada.';
  END IF;

  PERFORM set_config('app.deleting_org', 'true', true);

  -- Eliminar datos operativos y de prueba en orden seguro
  DELETE FROM public.invoices WHERE gym_id = p_gym_id;
  DELETE FROM public.sales WHERE gym_id = p_gym_id;
  DELETE FROM public.payments WHERE gym_id = p_gym_id;
  DELETE FROM public.expenses WHERE gym_id = p_gym_id;
  DELETE FROM public.cash_registers WHERE gym_id = p_gym_id;
  DELETE FROM public.inventory_movements WHERE gym_id = p_gym_id;
  DELETE FROM public.products WHERE gym_id = p_gym_id;
  DELETE FROM public.product_categories WHERE gym_id = p_gym_id;
  DELETE FROM public.suppliers WHERE gym_id = p_gym_id;
  DELETE FROM public.access_logs WHERE gym_id = p_gym_id;
  DELETE FROM public.biometric_credentials WHERE gym_id = p_gym_id;
  DELETE FROM public.biometric_devices WHERE gym_id = p_gym_id;
  DELETE FROM public.kiosk_enrollment_requests WHERE gym_id = p_gym_id;
  DELETE FROM public.exercise_completions WHERE gym_id = p_gym_id;
  DELETE FROM public.client_portal_sessions WHERE gym_id = p_gym_id;
  DELETE FROM public.client_fitness_profiles WHERE gym_id = p_gym_id;
  DELETE FROM public.membership_history WHERE gym_id = p_gym_id;
  DELETE FROM public.memberships WHERE gym_id = p_gym_id;
  DELETE FROM public.body_measurements WHERE gym_id = p_gym_id;
  DELETE FROM public.routines WHERE gym_id = p_gym_id;
  DELETE FROM public.trainer_assignments WHERE gym_id = p_gym_id;
  DELETE FROM public.staff_attendance WHERE gym_id = p_gym_id;
  DELETE FROM public.staff WHERE gym_id = p_gym_id;
  DELETE FROM public.client_documents WHERE gym_id = p_gym_id;
  DELETE FROM public.clients WHERE gym_id = p_gym_id;
  DELETE FROM public.notifications WHERE gym_id = p_gym_id;

  IF NOT p_keep_config THEN
    DELETE FROM public.membership_plans WHERE gym_id = p_gym_id;
    DELETE FROM public.daily_phrases WHERE gym_id = p_gym_id;
  END IF;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    p_gym_id,
    auth.uid(),
    'gyms',
    p_gym_id,
    'RESET_ORGANIZATION_TO_ZERO',
    jsonb_build_object('commercial_name', v_gym.commercial_name, 'keep_config', p_keep_config)
  );

  RETURN 'Organización "' || v_gym.commercial_name || '" reiniciada en 0 correctamente.';
END;
$$;

GRANT EXECUTE ON FUNCTION public.reset_organization_to_zero(UUID, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
