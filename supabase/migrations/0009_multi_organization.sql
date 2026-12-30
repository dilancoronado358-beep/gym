
+-- ============================================================================
-- ENSING Fit — Migración 0009: Multi-Cuenta / Multi-Organización Aislada
-- Cada organización creada empieza desde 0 con aislamiento estricto por gym_id
--CREACION DE NUEVOS USUARIOS EN LA APLICACION ENCESARIA EMPRESARIAL 
-- ============================================================================

-- 1. Código único de invitación por organización (para crear cuentas independientes ligadas a una sola organización)
ALTER TABLE public.gyms
  ADD COLUMN IF NOT EXISTS invite_code TEXT;

CREATE OR REPLACE FUNCTION public.generate_gym_invite_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT;
  v_exists BOOLEAN;
BEGIN
  LOOP
    v_code := 'ORG-' || LPAD((floor(random() * 900000) + 100000)::INT::TEXT, 6, '0');
    SELECT EXISTS (SELECT 1 FROM public.gyms WHERE invite_code = v_code) INTO v_exists;
    EXIT WHEN NOT v_exists;
  END LOOP;
  RETURN v_code;
END;
$$;

-- Asignar código de invitación a organizaciones existentes
UPDATE public.gyms
SET invite_code = public.generate_gym_invite_code()
WHERE invite_code IS NULL OR btrim(invite_code) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_gyms_invite_code ON public.gyms(invite_code);

-- 2. RPC: Crear nueva organización empezando 100% desde 0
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
  v_gym_id UUID;
  v_invite TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para crear una organización.';
  END IF;

  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo el Super Administrador puede crear nuevas organizaciones.';
  END IF;

  IF p_commercial_name IS NULL OR length(btrim(p_commercial_name)) < 2 THEN
    RAISE EXCEPTION 'Ingresa un nombre comercial válido para la organización.';
  END IF;

  v_invite := public.generate_gym_invite_code();

  INSERT INTO public.gyms (
    commercial_name,
    tax_id,
    phone,
    address,
    email,
    saas_plan,
    currency_code,
    invite_code,
    active
  )
  VALUES (
    btrim(p_commercial_name),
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

  -- Sembrar únicamente los 4 métodos de pago base para que Caja opere desde $0.00
  -- (0 clientes, 0 membresías, 0 pagos, 0 egresos, 0 inventario, 0 personal, 0 rutinas)
  INSERT INTO public.payment_methods (gym_id, code, name, is_cash, requires_reference)
  VALUES
    (v_gym_id, 'EFECTIVO', 'Efectivo', TRUE, FALSE),
    (v_gym_id, 'TRANSFERENCIA', 'Transferencia bancaria', FALSE, TRUE),
    (v_gym_id, 'TARJETA_CREDITO', 'Tarjeta de crédito', FALSE, TRUE),
    (v_gym_id, 'TARJETA_DEBITO', 'Tarjeta de débito', FALSE, TRUE)
  ON CONFLICT (gym_id, code) DO NOTHING;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    v_gym_id,
    auth.uid(),
    'gyms',
    v_gym_id,
    'CREATE_ORGANIZATION',
    jsonb_build_object('commercial_name', btrim(p_commercial_name), 'invite_code', v_invite)
  );

  RETURN jsonb_build_object(
    'id', v_gym_id,
    'commercial_name', btrim(p_commercial_name),
    'invite_code', v_invite
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_organization(TEXT, TEXT, TEXT, TEXT, TEXT, public.saas_plan, TEXT) TO authenticated;

-- 3. RPC: Unir una cuenta nueva a una organización específica mediante su código de invitación
-- Esa cuenta queda aislada exclusivamente a esa organización por RLS
CREATE OR REPLACE FUNCTION public.join_organization_by_code(
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(btrim(COALESCE(p_invite_code, '')));
  v_gym RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión primero.';
  END IF;

  SELECT * INTO v_gym
  FROM public.gyms
  WHERE UPPER(invite_code) = v_code AND active = TRUE
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Código de organización no válido o cuenta suspendida.';
  END IF;

  UPDATE public.profiles
  SET gym_id = v_gym.id,
      role = 'ADMINISTRADOR',
      active = TRUE,
      updated_at = NOW()
  WHERE id = auth.uid();

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    v_gym.id,
    auth.uid(),
    'profiles',
    auth.uid(),
    'JOIN_ORGANIZATION',
    jsonb_build_object('invite_code', v_code, 'commercial_name', v_gym.commercial_name)
  );

  RETURN jsonb_build_object('gym_id', v_gym.id, 'commercial_name', v_gym.commercial_name);
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_organization_by_code(TEXT) TO authenticated;

-- 4. RPC: Resumen aislado de todas las organizaciones (solo SUPERADMIN)
CREATE OR REPLACE FUNCTION public.get_organizations_overview()
RETURNS TABLE (
  id UUID,
  commercial_name TEXT,
  tax_id TEXT,
  phone TEXT,
  address TEXT,
  email TEXT,
  saas_plan public.saas_plan,
  currency_code TEXT,
  invite_code TEXT,
  active BOOLEAN,
  created_at TIMESTAMPTZ,
  clients_count BIGINT,
  active_memberships_count BIGINT,
  users_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Acceso restringido al Super Administrador.';
  END IF;

  RETURN QUERY
  SELECT
    g.id,
    g.commercial_name,
    g.tax_id,
    g.phone,
    g.address,
    g.email,
    g.saas_plan,
    g.currency_code,
    g.invite_code,
    g.active,
    g.created_at,
    (SELECT COUNT(*) FROM public.clients c WHERE c.gym_id = g.id) AS clients_count,
    (SELECT COUNT(*) FROM public.memberships m WHERE m.gym_id = g.id AND m.status = 'ACTIVA' AND m.end_date >= CURRENT_DATE) AS active_memberships_count,
    (SELECT COUNT(*) FROM public.profiles p WHERE p.gym_id = g.id AND p.active = TRUE) AS users_count
  FROM public.gyms g
  ORDER BY g.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_organizations_overview() TO authenticated;
