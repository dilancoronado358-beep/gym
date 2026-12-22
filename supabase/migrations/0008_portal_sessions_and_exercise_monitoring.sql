-- ============================================================================
-- ENSING Fit — Migración 0008: Sesiones Persistentes del Portal de Clientes
-- y Monitoreo Real de Ejercicios Completados
-- ============================================================================

-- 1. Tabla de sesiones persistentes del Portal de Clientes (no se cierra al recargar)
CREATE TABLE IF NOT EXISTS public.client_portal_sessions (
  token TEXT PRIMARY KEY,
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_portal_sessions_client
  ON public.client_portal_sessions(client_id, expires_at);

ALTER TABLE public.client_portal_sessions ENABLE ROW LEVEL SECURITY;

-- 2. Tabla de monitoreo de ejercicios completados por cliente y fecha
CREATE TABLE IF NOT EXISTS public.exercise_completions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  routine_id UUID NOT NULL REFERENCES public.routines(id) ON DELETE CASCADE,
  routine_exercise_id UUID NOT NULL REFERENCES public.routine_exercises(id) ON DELETE CASCADE,
  completed_date DATE NOT NULL DEFAULT CURRENT_DATE,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, routine_exercise_id, completed_date)
);

CREATE INDEX IF NOT EXISTS idx_exercise_completions_gym_client_date
  ON public.exercise_completions(gym_id, client_id, completed_date DESC);

ALTER TABLE public.exercise_completions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "exercise_completions_tenant_all" ON public.exercise_completions;
CREATE POLICY "exercise_completions_tenant_all" ON public.exercise_completions
  FOR ALL USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

-- 3. Actualizar payload del Portal para incluir ejercicios completados hoy y el token de sesión
CREATE OR REPLACE FUNCTION public._build_client_portal_payload(
  p_gym_id UUID,
  p_client_id UUID,
  p_session_token TEXT DEFAULT NULL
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
  v_completed_today JSONB := '[]'::jsonb;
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

  SELECT m.*, mp.name AS plan_name
  INTO v_membership
  FROM public.memberships m
  JOIN public.membership_plans mp ON mp.id = m.plan_id
  WHERE m.gym_id = p_gym_id AND m.client_id = v_client.id
  ORDER BY
    CASE WHEN m.status = 'ACTIVA' AND m.end_date >= v_today THEN 0 ELSE 1 END,
    m.end_date DESC
  LIMIT 1;

  SELECT * INTO v_profile
  FROM public.client_fitness_profiles
  WHERE gym_id = p_gym_id AND client_id = v_client.id
  LIMIT 1;

  SELECT * INTO v_measurement
  FROM public.body_measurements
  WHERE gym_id = p_gym_id AND client_id = v_client.id
  ORDER BY measured_at DESC, created_at DESC
  LIMIT 1;

  SELECT COUNT(*) INTO v_entries_month
  FROM public.access_logs
  WHERE gym_id = p_gym_id
    AND client_id = v_client.id
    AND access_granted = TRUE
    AND direction = 'ENTRADA'
    AND accessed_at >= date_trunc('month', NOW());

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
              'routine_id', r.id,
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

  -- Ejercicios marcados como completados hoy en PostgreSQL
  SELECT COALESCE(jsonb_agg(ec.routine_exercise_id), '[]'::jsonb)
  INTO v_completed_today
  FROM public.exercise_completions ec
  WHERE ec.gym_id = p_gym_id
    AND ec.client_id = v_client.id
    AND ec.completed_date = v_today;

  -- Frase motivadora del día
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
    'session_token', p_session_token,
    'gym_id', p_gym_id,
    'today', v_today,
    'entries_this_month', v_entries_month,
    'completed_exercise_ids_today', v_completed_today,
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

-- 4. Actualizar set_client_portal_password para emitir session_token persistente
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
  v_token TEXT;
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

  v_token := encode(sha256(convert_to(gen_random_uuid()::TEXT || clock_timestamp()::TEXT, 'UTF8')), 'hex');
  INSERT INTO public.client_portal_sessions (token, gym_id, client_id)
  VALUES (v_token, p_gym_id, v_client.id);

  RETURN public._build_client_portal_payload(p_gym_id, v_client.id, v_token);
END;
$$;

-- 5. Actualizar login_client_portal para emitir session_token persistente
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
  v_token TEXT;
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

  v_token := encode(sha256(convert_to(gen_random_uuid()::TEXT || clock_timestamp()::TEXT, 'UTF8')), 'hex');
  INSERT INTO public.client_portal_sessions (token, gym_id, client_id)
  VALUES (v_token, p_gym_id, v_client.id);

  RETURN public._build_client_portal_payload(p_gym_id, v_client.id, v_token);
END;
$$;

-- 6. RPC: Reanudar sesión del Portal al recargar la página (sin cerrar sesión)
CREATE OR REPLACE FUNCTION public.resume_client_portal_session(p_session_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess RECORD;
BEGIN
  IF p_session_token IS NULL OR btrim(p_session_token) = '' THEN
    RETURN jsonb_build_object('found', FALSE, 'authenticated', FALSE);
  END IF;

  SELECT * INTO v_sess
  FROM public.client_portal_sessions
  WHERE token = p_session_token AND expires_at > NOW()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE, 'authenticated', FALSE);
  END IF;

  RETURN public._build_client_portal_payload(v_sess.gym_id, v_sess.client_id, v_sess.token);
END;
$$;

GRANT EXECUTE ON FUNCTION public.resume_client_portal_session(TEXT) TO anon, authenticated;

-- 7. RPC: Cerrar sesión explícita del Portal
CREATE OR REPLACE FUNCTION public.logout_client_portal(p_session_token TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.client_portal_sessions WHERE token = p_session_token;
END;
$$;

GRANT EXECUTE ON FUNCTION public.logout_client_portal(TEXT) TO anon, authenticated;

-- 8. RPC: Marcar / desmarcar ejercicio completado (sincronizado con PostgreSQL para monitoreo)
CREATE OR REPLACE FUNCTION public.toggle_client_exercise_completion(
  p_session_token TEXT,
  p_routine_id UUID,
  p_routine_exercise_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess RECORD;
  v_today DATE;
  v_exists BOOLEAN;
BEGIN
  SELECT * INTO v_sess
  FROM public.client_portal_sessions
  WHERE token = p_session_token AND expires_at > NOW()
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesión expirada. Vuelve a iniciar sesión.';
  END IF;

  v_today := (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM public.gyms WHERE id = v_sess.gym_id), 'America/Guayaquil'))::DATE;

  SELECT EXISTS (
    SELECT 1 FROM public.exercise_completions
    WHERE client_id = v_sess.client_id
      AND routine_exercise_id = p_routine_exercise_id
      AND completed_date = v_today
  ) INTO v_exists;

  IF v_exists THEN
    DELETE FROM public.exercise_completions
    WHERE client_id = v_sess.client_id
      AND routine_exercise_id = p_routine_exercise_id
      AND completed_date = v_today;
    RETURN jsonb_build_object('completed', FALSE);
  ELSE
    INSERT INTO public.exercise_completions (gym_id, client_id, routine_id, routine_exercise_id, completed_date)
    VALUES (v_sess.gym_id, v_sess.client_id, p_routine_id, p_routine_exercise_id, v_today)
    ON CONFLICT (client_id, routine_exercise_id, completed_date) DO NOTHING;
    RETURN jsonb_build_object('completed', TRUE);
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.toggle_client_exercise_completion(TEXT, UUID, UUID) TO anon, authenticated;
