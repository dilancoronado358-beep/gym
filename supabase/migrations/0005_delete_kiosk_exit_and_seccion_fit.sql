-- ============================================================================
-- ENSING Fit — Migración 0005:
-- 1. Eliminación segura de clientes y usuarios preservando trazabilidad financiera
-- 2. Generación masiva de códigos faltantes
-- 3. Kiosco con ENTRADA / SALIDA y frase condicional
-- 4. Perfiles físicos para Sección Fit (detección Adulto Mayor vs Alta Intensidad)
-- ============================================================================

-- 1. RPC: Generar códigos faltantes para clientes ya registrados sin código
CREATE OR REPLACE FUNCTION public.generate_missing_client_codes(p_gym_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER := 0;
  v_client RECORD;
BEGIN
  IF NOT public.is_superadmin() AND public.get_my_gym_id() <> p_gym_id THEN
    RAISE EXCEPTION 'Acceso denegado.';
  END IF;

  FOR v_client IN
    SELECT id FROM public.clients
    WHERE gym_id = p_gym_id AND (access_code IS NULL OR btrim(access_code) = '')
  LOOP
    UPDATE public.clients
    SET access_code = public.generate_client_access_code(p_gym_id)
    WHERE id = v_client.id;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_missing_client_codes(UUID) TO authenticated;

-- 2. RPC: Eliminar cliente de forma segura preservando registros financieros
CREATE OR REPLACE FUNCTION public.delete_client_safely(p_client_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client RECORD;
BEGIN
  SELECT * INTO v_client FROM public.clients WHERE id = p_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente no encontrado.';
  END IF;

  IF NOT public.is_superadmin() AND NOT (
    v_client.gym_id = public.get_my_gym_id()
    AND public.has_any_role(ARRAY['ADMINISTRADOR', 'RECEPCIONISTA']::public.user_role[])
  ) THEN
    RAISE EXCEPTION 'No tienes permisos para eliminar clientes.';
  END IF;

  -- Desvincular movimientos financieros y comprobantes (nunca se eliminan registros financieros)
  UPDATE public.payments SET client_id = NULL, membership_id = NULL WHERE client_id = p_client_id;
  UPDATE public.invoices SET client_id = NULL WHERE client_id = p_client_id;
  UPDATE public.sales SET client_id = NULL WHERE client_id = p_client_id;
  UPDATE public.access_logs SET client_id = NULL, membership_id = NULL WHERE client_id = p_client_id;

  -- Eliminar membresías y el cliente (cascada limpia documentos, rutinas, evaluaciones y credenciales)
  DELETE FROM public.memberships WHERE client_id = p_client_id;
  DELETE FROM public.clients WHERE id = p_client_id;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, old_data)
  VALUES (
    v_client.gym_id,
    auth.uid(),
    'clients',
    p_client_id,
    'DELETE_CLIENT',
    jsonb_build_object(
      'document_id', v_client.document_id,
      'full_name', v_client.first_name || ' ' || v_client.last_name,
      'access_code', v_client.access_code
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_client_safely(UUID) TO authenticated;

-- 3. RPC: Eliminar / desvincular usuario del gimnasio de forma segura
CREATE OR REPLACE FUNCTION public.delete_gym_user(p_profile_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target RECORD;
BEGIN
  IF p_profile_id = auth.uid() THEN
    RAISE EXCEPTION 'No puedes eliminar tu propio usuario activo.';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_profile_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuario no encontrado.';
  END IF;

  IF NOT public.is_superadmin() AND NOT (
    v_target.gym_id = public.get_my_gym_id()
    AND public.has_any_role(ARRAY['ADMINISTRADOR']::public.user_role[])
  ) THEN
    RAISE EXCEPTION 'Solo administradores pueden eliminar usuarios.';
  END IF;

  -- Desvincular del gimnasio y desactivar acceso (preserva integridad referencial de caja y auditoría)
  UPDATE public.profiles
  SET gym_id = NULL, active = FALSE, updated_at = NOW()
  WHERE id = p_profile_id;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, old_data)
  VALUES (
    v_target.gym_id,
    auth.uid(),
    'profiles',
    p_profile_id,
    'REMOVE_USER',
    jsonb_build_object('full_name', v_target.full_name, 'email', v_target.email, 'role', v_target.role)
  );

  RETURN 'Usuario eliminado del gimnasio y acceso revocado.';
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_gym_user(UUID) TO authenticated;

-- 4. Actualizar RPC del Kiosco: soporta ENTRADA / SALIDA y devuelve frase SOLO al marcar entrada autorizada o salida
CREATE OR REPLACE FUNCTION public.kiosk_check_in(
  p_gym_id UUID,
  p_access_code TEXT,
  p_direction TEXT DEFAULT 'ENTRADA'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(btrim(COALESCE(p_access_code, '')));
  v_dir public.access_direction := CASE WHEN UPPER(COALESCE(p_direction, 'ENTRADA')) = 'SALIDA' THEN 'SALIDA'::public.access_direction ELSE 'ENTRADA'::public.access_direction END;
  v_today DATE := (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM public.gyms WHERE id = p_gym_id), 'America/Guayaquil'))::DATE;
  v_client RECORD;
  v_membership RECORD;
  v_granted BOOLEAN := FALSE;
  v_denial_reason TEXT := NULL;
  v_days_remaining INTEGER := NULL;
  v_entries_month INTEGER := 0;
  v_phrase_text TEXT := 'Bienvenido. Que tengas un excelente entrenamiento hoy.';
  v_phrase_author TEXT := 'ENSING Fit';
  v_phrase_count INTEGER := 0;
  v_phrase_offset INTEGER := 0;
  v_phrase_rec RECORD;
  v_phrase_payload JSONB := NULL;
BEGIN
  IF p_gym_id IS NULL OR v_code = '' THEN
    RETURN jsonb_build_object(
      'found', FALSE,
      'access_granted', FALSE,
      'direction', v_dir,
      'denial_reason', 'Ingresa un código de acceso válido.'
    );
  END IF;

  -- Buscar cliente por código especial dentro del gimnasio
  SELECT * INTO v_client
  FROM public.clients
  WHERE gym_id = p_gym_id AND UPPER(access_code) = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.access_logs (gym_id, direction, method, access_granted, denial_reason)
    VALUES (p_gym_id, v_dir, 'CODIGO', FALSE, 'Código de acceso no encontrado');

    -- Sin frase porque no se marcó entrada/salida válida
    RETURN jsonb_build_object(
      'found', FALSE,
      'access_granted', FALSE,
      'direction', v_dir,
      'denial_reason', 'Código no encontrado. Verifica tu código con recepción.',
      'daily_phrase', NULL
    );
  END IF;

  -- Buscar membresía más reciente del cliente
  SELECT m.*, mp.name AS plan_name, mp.category AS plan_category
  INTO v_membership
  FROM public.memberships m
  JOIN public.membership_plans mp ON mp.id = m.plan_id
  WHERE m.gym_id = p_gym_id AND m.client_id = v_client.id
  ORDER BY
    CASE WHEN m.status = 'ACTIVA' AND m.end_date >= v_today THEN 0 ELSE 1 END,
    m.end_date DESC
  LIMIT 1;

  IF v_dir = 'SALIDA' THEN
    -- Siempre se permite marcar salida al cliente encontrado
    v_granted := TRUE;
    v_denial_reason := NULL;
  ELSIF v_client.status <> 'ACTIVO' THEN
    v_granted := FALSE;
    v_denial_reason := 'Cliente ' || v_client.status;
  ELSIF NOT FOUND THEN
    v_granted := FALSE;
    v_denial_reason := 'Sin membresía registrada';
  ELSIF v_membership.status = 'CONGELADA' THEN
    v_granted := FALSE;
    v_denial_reason := 'Membresía congelada temporalmente';
  ELSIF v_membership.status IN ('SUSPENDIDA', 'CANCELADA') THEN
    v_granted := FALSE;
    v_denial_reason := 'Membresía ' || lower(v_membership.status::TEXT);
  ELSIF v_membership.end_date < v_today THEN
    v_granted := FALSE;
    v_denial_reason := 'Membresía vencida el ' || to_char(v_membership.end_date, 'DD/MM/YYYY');
  ELSE
    v_granted := TRUE;
    v_denial_reason := NULL;
  END IF;

  IF v_membership.id IS NOT NULL THEN
    v_days_remaining := (v_membership.end_date - v_today);
  END IF;

  -- Registrar evento en access_logs
  INSERT INTO public.access_logs (
    gym_id, client_id, membership_id, direction, method, access_granted, denial_reason
  )
  VALUES (
    p_gym_id, v_client.id, v_membership.id, v_dir, 'CODIGO', v_granted, v_denial_reason
  );

  -- Frase del día SOLO cuando marca entrada autorizada o salida
  IF v_granted THEN
    SELECT phrase, author INTO v_phrase_rec
    FROM public.daily_phrases
    WHERE gym_id = p_gym_id AND active = TRUE AND scheduled_date = v_today
    ORDER BY updated_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_phrase_text := v_phrase_rec.phrase;
      v_phrase_author := v_phrase_rec.author;
    ELSE
      SELECT COUNT(*) INTO v_phrase_count
      FROM public.daily_phrases
      WHERE gym_id = p_gym_id AND active = TRUE AND scheduled_date IS NULL;

      IF v_phrase_count > 0 THEN
        v_phrase_offset := ((v_today - DATE '2025-01-01') % v_phrase_count + v_phrase_count) % v_phrase_count;
        SELECT phrase, author INTO v_phrase_rec
        FROM public.daily_phrases
        WHERE gym_id = p_gym_id AND active = TRUE AND scheduled_date IS NULL
        ORDER BY sort_order ASC, created_at ASC
        OFFSET v_phrase_offset
        LIMIT 1;

        IF FOUND THEN
          v_phrase_text := v_phrase_rec.phrase;
          v_phrase_author := v_phrase_rec.author;
        END IF;
      END IF;
    END IF;

    v_phrase_payload := jsonb_build_object(
      'phrase', v_phrase_text,
      'author', v_phrase_author,
      'date', v_today
    );
  END IF;

  SELECT COUNT(*) INTO v_entries_month
  FROM public.access_logs
  WHERE gym_id = p_gym_id
    AND client_id = v_client.id
    AND access_granted = TRUE
    AND direction = 'ENTRADA'
    AND accessed_at >= date_trunc('month', NOW());

  RETURN jsonb_build_object(
    'found', TRUE,
    'access_granted', v_granted,
    'direction', v_dir,
    'denial_reason', v_denial_reason,
    'checked_in_at', NOW(),
    'entries_this_month', v_entries_month,
    'client', jsonb_build_object(
      'id', v_client.id,
      'access_code', v_client.access_code,
      'document_id', v_client.document_id,
      'first_name', v_client.first_name,
      'last_name', v_client.last_name,
      'phone', v_client.phone,
      'email', v_client.email,
      'status', v_client.status,
      'registered_at', v_client.registered_at
    ),
    'membership', CASE WHEN v_membership.id IS NOT NULL THEN jsonb_build_object(
      'plan_name', v_membership.plan_name,
      'plan_category', v_membership.plan_category,
      'start_date', v_membership.start_date,
      'end_date', v_membership.end_date,
      'status', v_membership.status,
      'days_remaining', v_days_remaining
    ) ELSE NULL END,
    'daily_phrase', v_phrase_payload
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.kiosk_check_in(UUID, TEXT, TEXT) TO anon, authenticated;

-- 5. Tabla de Perfiles Físicos para Sección Fit
CREATE TABLE IF NOT EXISTS public.client_fitness_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  experience_level TEXT NOT NULL DEFAULT 'PRINCIPIANTE' CHECK (experience_level IN ('PRINCIPIANTE', 'INTERMEDIO', 'AVANZADO')),
  detected_category TEXT NOT NULL DEFAULT 'MODERADO' CHECK (detected_category IN ('TERCERA_EDAD', 'BAJO_IMPACTO', 'JUVENIL', 'MODERADO', 'ALTA_INTENSIDAD')),
  has_medical_conditions BOOLEAN NOT NULL DEFAULT FALSE,
  medical_notes TEXT,
  primary_goal TEXT DEFAULT 'ACONDICIONAMIENTO',
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, client_id)
);

ALTER TABLE public.client_fitness_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fitness_profiles_tenant_all" ON public.client_fitness_profiles;
CREATE POLICY "fitness_profiles_tenant_all" ON public.client_fitness_profiles
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

-- Agregar columna de nivel de intensidad a routines para Sección Fit
ALTER TABLE public.routines
  ADD COLUMN IF NOT EXISTS intensity_level TEXT DEFAULT 'MODERADO';
