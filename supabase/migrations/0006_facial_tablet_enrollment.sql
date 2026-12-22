-- ============================================================================
-- ENSING Fit — Migración 0006: Reconocimiento Facial Real en Tablet (128D)
-- Enrolamiento remoto desde Control Principal + Verificación en Servidor
-- ============================================================================

-- 1. Almacenar descriptor matemático 128D (vector numérico, nunca imagen en texto plano)
ALTER TABLE public.biometric_credentials
  ADD COLUMN IF NOT EXISTS face_descriptor DOUBLE PRECISION[];

-- 2. Tabla de solicitudes remotas de enrolamiento facial (Control Principal -> Tablet)
CREATE TABLE IF NOT EXISTS public.kiosk_enrollment_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'COMPLETADO', 'CANCELADO')),
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_kiosk_enroll_gym_status
  ON public.kiosk_enrollment_requests(gym_id, status, created_at DESC);

ALTER TABLE public.kiosk_enrollment_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "kiosk_enroll_tenant_all" ON public.kiosk_enrollment_requests;
CREATE POLICY "kiosk_enroll_tenant_all" ON public.kiosk_enrollment_requests
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR', 'RECEPCIONISTA']::public.user_role[]))
    OR public.is_superadmin()
  );

-- Activar Realtime en kiosk_enrollment_requests para que la tablet abra la cámara al instante
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.kiosk_enrollment_requests;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Función auxiliar: Distancia Euclidiana entre dos vectores 128D
CREATE OR REPLACE FUNCTION public.euclidean_distance_128(
  v1 DOUBLE PRECISION[],
  v2 DOUBLE PRECISION[]
)
RETURNS DOUBLE PRECISION
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT sqrt(SUM(power(a - b, 2)))
  FROM unnest(v1, v2) AS t(a, b);
$$;

-- 4. RPC (Control Principal): Enviar orden de enrolamiento facial a la Tablet
CREATE OR REPLACE FUNCTION public.request_tablet_face_enrollment(p_client_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client RECORD;
  v_req_id UUID;
BEGIN
  SELECT * INTO v_client FROM public.clients WHERE id = p_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente no encontrado.';
  END IF;

  IF NOT public.is_superadmin() AND NOT (
    v_client.gym_id = public.get_my_gym_id()
    AND public.has_any_role(ARRAY['ADMINISTRADOR', 'RECEPCIONISTA']::public.user_role[])
  ) THEN
    RAISE EXCEPTION 'No tienes permisos para iniciar registro facial.';
  END IF;

  -- Cancelar solicitudes pendientes previas del mismo gimnasio
  UPDATE public.kiosk_enrollment_requests
  SET status = 'CANCELADO'
  WHERE gym_id = v_client.gym_id AND status = 'PENDIENTE';

  INSERT INTO public.kiosk_enrollment_requests (gym_id, client_id, status, requested_by)
  VALUES (v_client.gym_id, v_client.id, 'PENDIENTE', auth.uid())
  RETURNING id INTO v_req_id;

  RETURN v_req_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.request_tablet_face_enrollment(UUID) TO authenticated;

-- 5. RPC (Tablet): Consultar si hay una solicitud pendiente de enrolamiento facial
CREATE OR REPLACE FUNCTION public.get_pending_kiosk_enrollment(p_gym_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req RECORD;
BEGIN
  SELECT
    r.id AS request_id,
    r.client_id,
    r.created_at,
    c.first_name,
    c.last_name,
    c.document_id,
    c.access_code
  INTO v_req
  FROM public.kiosk_enrollment_requests r
  JOIN public.clients c ON c.id = r.client_id
  WHERE r.gym_id = p_gym_id
    AND r.status = 'PENDIENTE'
    AND r.created_at >= NOW() - INTERVAL '10 minutes'
  ORDER BY r.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'request_id', v_req.request_id,
    'client_id', v_req.client_id,
    'client_name', v_req.first_name || ' ' || v_req.last_name,
    'document_id', v_req.document_id,
    'access_code', v_req.access_code,
    'created_at', v_req.created_at
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_pending_kiosk_enrollment(UUID) TO anon, authenticated;

-- 6. RPC (Tablet / Control): Cancelar solicitud pendiente
CREATE OR REPLACE FUNCTION public.cancel_kiosk_enrollment(p_request_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.kiosk_enrollment_requests
  SET status = 'CANCELADO'
  WHERE id = p_request_id AND status = 'PENDIENTE';
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_kiosk_enrollment(UUID) TO anon, authenticated;

-- 7. RPC (Tablet): Completar enrolamiento facial guardando vector 128D protegido
CREATE OR REPLACE FUNCTION public.complete_kiosk_face_enrollment(
  p_request_id UUID,
  p_descriptor DOUBLE PRECISION[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req RECORD;
  v_client_name TEXT;
  v_hash TEXT;
BEGIN
  IF p_descriptor IS NULL OR array_length(p_descriptor, 1) <> 128 THEN
    RAISE EXCEPTION 'Descriptor facial inválido (se requieren 128 dimensiones).';
  END IF;

  SELECT r.*, c.first_name || ' ' || c.last_name AS full_name
  INTO v_req
  FROM public.kiosk_enrollment_requests r
  JOIN public.clients c ON c.id = r.client_id
  WHERE r.id = p_request_id AND r.status = 'PENDIENTE';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La solicitud de registro facial ya expiró o fue cancelada.';
  END IF;

  v_client_name := v_req.full_name;
  v_hash := encode(
    sha256(convert_to(v_req.client_id::TEXT || '-' || extract(epoch from NOW())::TEXT, 'UTF8')),
    'hex'
  );

  -- Desactivar credenciales faciales anteriores del cliente
  UPDATE public.biometric_credentials
  SET active = FALSE, updated_at = NOW()
  WHERE gym_id = v_req.gym_id
    AND client_id = v_req.client_id
    AND credential_type = 'FACIAL';

  -- Insertar nueva credencial facial matemática
  INSERT INTO public.biometric_credentials (
    gym_id, client_id, credential_type, protected_token_hash, face_descriptor, active, enrolled_by
  )
  VALUES (
    v_req.gym_id, v_req.client_id, 'FACIAL', v_hash, p_descriptor, TRUE, v_req.requested_by
  );

  -- Marcar consentimiento biométrico en el cliente
  UPDATE public.clients
  SET biometric_consent = TRUE,
      biometric_consent_at = COALESCE(biometric_consent_at, NOW())
  WHERE id = v_req.client_id;

  -- Completar solicitud
  UPDATE public.kiosk_enrollment_requests
  SET status = 'COMPLETADO', completed_at = NOW()
  WHERE id = p_request_id;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    v_req.gym_id,
    v_req.requested_by,
    'biometric_credentials',
    v_req.client_id,
    'FACE_ENROLLED',
    jsonb_build_object('client_name', v_client_name, 'method', 'FACIAL_TABLET')
  );

  RETURN jsonb_build_object('success', TRUE, 'client_name', v_client_name);
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_kiosk_face_enrollment(UUID, DOUBLE PRECISION[]) TO anon, authenticated;

-- 8. RPC (Tablet): Marcar ENTRADA o SALIDA con Reconocimiento Facial Real (matching en servidor)
CREATE OR REPLACE FUNCTION public.kiosk_face_check_in(
  p_gym_id UUID,
  p_descriptor DOUBLE PRECISION[],
  p_direction TEXT DEFAULT 'ENTRADA'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dir public.access_direction := CASE WHEN UPPER(COALESCE(p_direction, 'ENTRADA')) = 'SALIDA' THEN 'SALIDA'::public.access_direction ELSE 'ENTRADA'::public.access_direction END;
  v_today DATE := (NOW() AT TIME ZONE COALESCE((SELECT timezone FROM public.gyms WHERE id = p_gym_id), 'America/Guayaquil'))::DATE;
  v_match RECORD;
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
  IF p_gym_id IS NULL OR p_descriptor IS NULL OR array_length(p_descriptor, 1) <> 128 THEN
    RETURN jsonb_build_object(
      'found', FALSE,
      'access_granted', FALSE,
      'direction', v_dir,
      'denial_reason', 'Lectura facial inválida. Acércate a la cámara e intenta nuevamente.',
      'daily_phrase', NULL
    );
  END IF;

  -- Buscar coincidencia facial más cercana (umbral estricto < 0.50)
  SELECT
    bc.client_id,
    public.euclidean_distance_128(bc.face_descriptor, p_descriptor) AS dist
  INTO v_match
  FROM public.biometric_credentials bc
  WHERE bc.gym_id = p_gym_id
    AND bc.credential_type = 'FACIAL'
    AND bc.active = TRUE
    AND bc.face_descriptor IS NOT NULL
    AND array_length(bc.face_descriptor, 1) = 128
  ORDER BY dist ASC
  LIMIT 1;

  IF NOT FOUND OR v_match.dist >= 0.50 THEN
    INSERT INTO public.access_logs (gym_id, direction, method, access_granted, denial_reason)
    VALUES (p_gym_id, v_dir, 'FACIAL', FALSE, 'Rostro no reconocido');

    RETURN jsonb_build_object(
      'found', FALSE,
      'access_granted', FALSE,
      'direction', v_dir,
      'denial_reason', 'Rostro no reconocido. Intenta nuevamente o utiliza tu código.',
      'daily_phrase', NULL
    );
  END IF;

  SELECT * INTO v_client FROM public.clients WHERE id = v_match.client_id;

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

  INSERT INTO public.access_logs (
    gym_id, client_id, membership_id, direction, method, access_granted, denial_reason
  )
  VALUES (
    p_gym_id, v_client.id, v_membership.id, v_dir, 'FACIAL', v_granted, v_denial_reason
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
    'method', 'FACIAL',
    'match_confidence', ROUND(((1 - LEAST(v_match.dist, 1.0)) * 100)::NUMERIC, 1),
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

GRANT EXECUTE ON FUNCTION public.kiosk_face_check_in(UUID, DOUBLE PRECISION[], TEXT) TO anon, authenticated;
