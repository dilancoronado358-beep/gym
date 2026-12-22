-- ============================================================================
-- ENSING Fit — Migración 0007: Portal Exclusivo de Clientes con Contraseña
-- Propia, Rutina del Día y Frase Motivadora Diaria
-- ============================================================================

-- 1. Columnas de contraseña protegida (hash SHA-256 con salt único por cliente)
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS portal_password_salt TEXT,
  ADD COLUMN IF NOT EXISTS portal_password_hash TEXT;

-- Función interna auxiliar para construir el payload del Portal de Clientes
CREATE OR REPLACE FUNCTION public._build_client_portal_payload(
  p_gym_id UUID,
  p_client_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM public.gyms WHERE id = p_gym_id), 'America/Guayaquil'))::DATE;
  v_client RECORD;
  v_membership RECORD;
  v_profile RECORD;
  v_measurement RECORD;
  v_entries_month INTEGER := 0;
  v_routines JSONB := '[]'::jsonb;
  v_phrase_text TEXT := 'Cada entrenamiento te acerca a tu mejor versión.';
  v_phrase_author TEXT := 'ENSING Fit';
  v_phrase_count INTEGER := 0;
  v_phrase_offset INTEGER := 0;
  v_phrase_rec RECORD;
BEGIN
  SELECT * INTO v_client FROM public.clients WHERE id = p_client_id AND gym_id = p_gym_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE, 'authenticated', FALSE, 'error', 'Cliente no encontrado.');
  END IF;

  -- Última membresía
  SELECT m.*, mp.name AS plan_name
  INTO v_membership
  FROM public.memberships m
  JOIN public.membership_plans mp ON mp.id = m.plan_id
  WHERE m.gym_id = p_gym_id AND m.client_id = v_client.id
  ORDER BY
    CASE WHEN m.status = 'ACTIVA' AND m.end_date >= v_today THEN 0 ELSE 1 END,
    m.end_date DESC
  LIMIT 1;

  -- Perfil Fit
  SELECT * INTO v_profile
  FROM public.client_fitness_profiles
  WHERE gym_id = p_gym_id AND client_id = v_client.id
  LIMIT 1;

  -- Última evaluación física
  SELECT * INTO v_measurement
  FROM public.body_measurements
  WHERE gym_id = p_gym_id AND client_id = v_client.id
  ORDER BY measured_at DESC, created_at DESC
  LIMIT 1;

  -- Visitas del mes
  SELECT COUNT(*) INTO v_entries_month
  FROM public.access_logs
  WHERE gym_id = p_gym_id
    AND client_id = v_client.id
    AND access_granted = TRUE
    AND direction = 'ENTRADA'
    AND accessed_at >= date_trunc('month', NOW());

  -- Rutinas activas con ejercicios ordenados
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'goal', r.goal,
        'intensity_level', r.intensity_level,
        'notes', r.notes,
        'trainer_name', CASE WHEN s.id IS NOT NULL THEN s.first_name || ' ' || s.last_name ELSE NULL END,
        'exercises', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', re.id,
              'day_of_week', re.day_of_week,
              'exercise_name', re.exercise_name,
              'sets', re.sets,
              'reps', re.reps,
              'weight_kg', re.weight_kg,
              'rest_seconds', re.rest_seconds,
              'notes', re.notes
            ) ORDER BY re.order_index ASC, re.id ASC
          )
          FROM public.routine_exercises re
          WHERE re.routine_id = r.id
        ), '[]'::jsonb)
      ) ORDER BY r.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_routines
  FROM public.routines r
  LEFT JOIN public.staff s ON s.id = r.trainer_id
  WHERE r.gym_id = p_gym_id AND r.client_id = v_client.id AND r.active = TRUE;

  -- Frase motivadora del día (cambia automáticamente cada día)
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

  RETURN jsonb_build_object(
    'found', TRUE,
    'authenticated', TRUE,
    'today', v_today,
    'entries_this_month', v_entries_month,
    'client', jsonb_build_object(
      'id', v_client.id,
      'access_code', v_client.access_code,
      'document_id', v_client.document_id,
      'first_name', v_client.first_name,
      'last_name', v_client.last_name,
      'status', v_client.status
    ),
    'membership', CASE WHEN v_membership.id IS NOT NULL THEN jsonb_build_object(
      'plan_name', v_membership.plan_name,
      'start_date', v_membership.start_date,
      'end_date', v_membership.end_date,
      'status', v_membership.status,
      'days_remaining', (v_membership.end_date - v_today)
    ) ELSE NULL END,
    'fitness_profile', CASE WHEN v_profile.id IS NOT NULL THEN jsonb_build_object(
      'detected_category', v_profile.detected_category,
      'experience_level', v_profile.experience_level,
      'primary_goal', v_profile.primary_goal,
      'has_medical_conditions', v_profile.has_medical_conditions,
      'medical_notes', v_profile.medical_notes
    ) ELSE NULL END,
    'latest_measurement', CASE WHEN v_measurement.id IS NOT NULL THEN jsonb_build_object(
      'measured_at', v_measurement.measured_at,
      'weight_kg', v_measurement.weight_kg,
      'height_cm', v_measurement.height_cm,
      'body_fat_percent', v_measurement.body_fat_percent,
      'waist_cm', v_measurement.waist_cm
    ) ELSE NULL END,
    'routines', v_routines,
    'daily_phrase', jsonb_build_object(
      'phrase', v_phrase_text,
      'author', v_phrase_author,
      'date', v_today
    )
  );
END;
$$;

-- 2. Paso 1 del Login Cliente: Verificar si existe y si ya creó contraseña
CREATE OR REPLACE FUNCTION public.check_client_portal_status(
  p_gym_id UUID,
  p_identifier TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id TEXT := UPPER(btrim(COALESCE(p_identifier, '')));
  v_client RECORD;
BEGIN
  IF p_gym_id IS NULL OR v_id = '' THEN
    RETURN jsonb_build_object('found', FALSE, 'error', 'Ingresa tu cédula o código especial.');
  END IF;

  SELECT id, first_name, last_name, portal_password_hash
  INTO v_client
  FROM public.clients
  WHERE gym_id = p_gym_id
    AND (UPPER(access_code) = v_id OR UPPER(document_id) = v_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE, 'error', 'No encontramos un cliente con esa cédula o código.');
  END IF;

  RETURN jsonb_build_object(
    'found', TRUE,
    'has_password', (v_client.portal_password_hash IS NOT NULL AND v_client.portal_password_hash <> ''),
    'client_name', v_client.first_name || ' ' || v_client.last_name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_client_portal_status(UUID, TEXT) TO anon, authenticated;

-- 3. Primera vez: El cliente crea su contraseña personal (solo si aún no tiene una)
CREATE OR REPLACE FUNCTION public.set_client_portal_password(
  p_gym_id UUID,
  p_identifier TEXT,
  p_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id TEXT := UPPER(btrim(COALESCE(p_identifier, '')));
  v_client RECORD;
  v_salt TEXT;
  v_hash TEXT;
BEGIN
  IF p_password IS NULL OR length(p_password) < 6 THEN
    RETURN jsonb_build_object('found', TRUE, 'authenticated', FALSE, 'error', 'La contraseña debe tener al menos 6 caracteres.');
  END IF;

  SELECT * INTO v_client
  FROM public.clients
  WHERE gym_id = p_gym_id
    AND (UPPER(access_code) = v_id OR UPPER(document_id) = v_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE, 'authenticated', FALSE, 'error', 'Cliente no encontrado.');
  END IF;

  IF v_client.portal_password_hash IS NOT NULL AND v_client.portal_password_hash <> '' THEN
    RETURN jsonb_build_object('found', TRUE, 'authenticated', FALSE, 'error', 'Este cliente ya tiene contraseña. Inicia sesión con ella.');
  END IF;

  v_salt := gen_random_uuid()::TEXT;
  v_hash := encode(sha256(convert_to(v_salt || ':' || p_password, 'UTF8')), 'hex');

  UPDATE public.clients
  SET portal_password_salt = v_salt,
      portal_password_hash = v_hash,
      updated_at = NOW()
  WHERE id = v_client.id;

  RETURN public._build_client_portal_payload(p_gym_id, v_client.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_client_portal_password(UUID, TEXT, TEXT) TO anon, authenticated;

-- 4. Inicio de sesión recurrente: Usuario (cédula o código) + Contraseña
CREATE OR REPLACE FUNCTION public.login_client_portal(
  p_gym_id UUID,
  p_identifier TEXT,
  p_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id TEXT := UPPER(btrim(COALESCE(p_identifier, '')));
  v_client RECORD;
  v_expected_hash TEXT;
BEGIN
  SELECT * INTO v_client
  FROM public.clients
  WHERE gym_id = p_gym_id
    AND (UPPER(access_code) = v_id OR UPPER(document_id) = v_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE, 'authenticated', FALSE, 'error', 'Cliente no encontrado.');
  END IF;

  IF v_client.portal_password_hash IS NULL OR v_client.portal_password_hash = '' THEN
    RETURN jsonb_build_object('found', TRUE, 'authenticated', FALSE, 'needs_password', TRUE, 'error', 'Debes crear tu contraseña primero.');
  END IF;

  v_expected_hash := encode(
    sha256(convert_to(COALESCE(v_client.portal_password_salt, '') || ':' || COALESCE(p_password, ''), 'UTF8')),
    'hex'
  );

  IF v_expected_hash <> v_client.portal_password_hash THEN
    RETURN jsonb_build_object('found', TRUE, 'authenticated', FALSE, 'error', 'Contraseña incorrecta.');
  END IF;

  RETURN public._build_client_portal_payload(p_gym_id, v_client.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.login_client_portal(UUID, TEXT, TEXT) TO anon, authenticated;

-- 5. RPC para que el Administrador/Recepcionista pueda restablecer la contraseña de un cliente si la olvida
CREATE OR REPLACE FUNCTION public.reset_client_portal_password(p_client_id UUID)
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
    RAISE EXCEPTION 'Sin permisos para restablecer contraseña de cliente.';
  END IF;

  UPDATE public.clients
  SET portal_password_salt = NULL,
      portal_password_hash = NULL,
      updated_at = NOW()
  WHERE id = p_client_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.reset_client_portal_password(UUID) TO authenticated;
