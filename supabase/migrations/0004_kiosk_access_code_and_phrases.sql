-- ============================================================================
-- ENSING Fit — Migración 0004: Código de Acceso por Cliente, Frases Diarias
-- y Pantalla de Registro (Kiosco)
-- ============================================================================

-- 1. Agregar tipo 'CODIGO' al enum de métodos de acceso
DO $$ BEGIN
  ALTER TYPE public.biometric_device_type ADD VALUE IF NOT EXISTS 'CODIGO';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Agregar columna access_code a clients
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS access_code TEXT;

-- Función generadora de código único de 6 dígitos por gimnasio
CREATE OR REPLACE FUNCTION public.generate_client_access_code(p_gym_id UUID)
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
    v_code := LPAD((floor(random() * 900000) + 100000)::INT::TEXT, 6, '0');
    SELECT EXISTS (
      SELECT 1 FROM public.clients
      WHERE gym_id = p_gym_id AND access_code = v_code
    ) INTO v_exists;
    EXIT WHEN NOT v_exists;
  END LOOP;
  RETURN v_code;
END;
$$;

-- Trigger para asignar automáticamente código único al crear cliente
CREATE OR REPLACE FUNCTION public.trg_assign_client_access_code()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.access_code IS NULL OR btrim(NEW.access_code) = '' THEN
    NEW.access_code := public.generate_client_access_code(NEW.gym_id);
  ELSE
    NEW.access_code := UPPER(btrim(NEW.access_code));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clients_access_code ON public.clients;
CREATE TRIGGER trg_clients_access_code
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.trg_assign_client_access_code();

-- Asignar código a clientes existentes que aún no tengan uno
UPDATE public.clients
SET access_code = public.generate_client_access_code(gym_id)
WHERE access_code IS NULL OR btrim(access_code) = '';

ALTER TABLE public.clients
  ALTER COLUMN access_code SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_gym_access_code
  ON public.clients(gym_id, access_code);

-- 3. Tabla de Frases Diarias configurables por el dueño del gimnasio
CREATE TABLE IF NOT EXISTS public.daily_phrases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  phrase TEXT NOT NULL,
  author TEXT,
  scheduled_date DATE, -- Opcional: si se define, tiene prioridad ese día exacto
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_daily_phrases_gym_active
  ON public.daily_phrases(gym_id, active, sort_order);

ALTER TABLE public.daily_phrases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_phrases_tenant_select" ON public.daily_phrases;
CREATE POLICY "daily_phrases_tenant_select" ON public.daily_phrases
  FOR SELECT USING (gym_id = public.get_my_gym_id() OR public.is_superadmin());

DROP POLICY IF EXISTS "daily_phrases_tenant_write" ON public.daily_phrases;
CREATE POLICY "daily_phrases_tenant_write" ON public.daily_phrases
  FOR ALL USING (
    (gym_id = public.get_my_gym_id() AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR']::public.user_role[]))
    OR public.is_superadmin()
  );

-- Sembrar 14 frases iniciales para cada gimnasio existente (si aún no tiene frases)
INSERT INTO public.daily_phrases (gym_id, phrase, author, sort_order)
SELECT g.id, seed.phrase, seed.author, seed.ord
FROM public.gyms g
CROSS JOIN (
  VALUES
    (1, 'La disciplina de hoy construye los resultados de mañana.', 'ENSING Fit'),
    (2, 'Cada repetición cuenta. Mantén el enfoque y supera tu marca.', 'ENSING Fit'),
    (3, 'La constancia vence al talento cuando el talento no es constante.', 'ENSING Fit'),
    (4, 'Tu única competencia real eres tú mismo ayer.', 'ENSING Fit'),
    (5, 'El esfuerzo que haces hoy será tu fuerza mañana.', 'ENSING Fit'),
    (6, 'No busques excusas, busca progreso en cada entrenamiento.', 'ENSING Fit'),
    (7, 'Pequeños avances diarios generan grandes transformaciones.', 'ENSING Fit'),
    (8, 'Entrena con propósito, constancia y mentalidad ganadora.', 'ENSING Fit'),
    (9, 'El cuerpo logra lo que la mente decide sostener.', 'ENSING Fit'),
    (10, 'Haz que esta sesión valga cada minuto invertido.', 'ENSING Fit'),
    (11, 'La energía y la salud son tu mejor inversión diaria.', 'ENSING Fit'),
    (12, 'Respira profundo, enfócate y da tu mejor versión hoy.', 'ENSING Fit'),
    (13, 'El éxito físico es la suma de decisiones firmes todos los días.', 'ENSING Fit'),
    (14, 'Hoy es un gran día para volverte más fuerte que ayer.', 'ENSING Fit')
) AS seed(ord, phrase, author)
WHERE NOT EXISTS (
  SELECT 1 FROM public.daily_phrases dp WHERE dp.gym_id = g.id
);

-- 4. RPC pública para listar gimnasios activos en la Pantalla de Registro (Kiosco)
CREATE OR REPLACE FUNCTION public.get_kiosk_gyms()
RETURNS TABLE (
  id UUID,
  commercial_name TEXT,
  logo_url TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT g.id, g.commercial_name, g.logo_url
  FROM public.gyms g
  WHERE g.active = TRUE
  ORDER BY g.commercial_name ASC;
$$;

GRANT EXECUTE ON FUNCTION public.get_kiosk_gyms() TO anon, authenticated;

-- 5. RPC de Check-in por código especial en Pantalla de Registro
-- Garantiza frase diferente cada día y devuelve los datos completos del cliente
CREATE OR REPLACE FUNCTION public.kiosk_check_in(
  p_gym_id UUID,
  p_access_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(btrim(COALESCE(p_access_code, '')));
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
BEGIN
  IF p_gym_id IS NULL OR v_code = '' THEN
    RETURN jsonb_build_object(
      'found', FALSE,
      'access_granted', FALSE,
      'denial_reason', 'Ingresa un código de acceso válido.'
    );
  END IF;

  -- Seleccionar la frase del día (prioridad fecha programada; si no, rotación diaria determinística)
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
      -- Índice distinto cada día calendario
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

  -- Buscar cliente por código especial dentro del gimnasio
  SELECT * INTO v_client
  FROM public.clients
  WHERE gym_id = p_gym_id AND UPPER(access_code) = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.access_logs (gym_id, direction, method, access_granted, denial_reason)
    VALUES (p_gym_id, 'ENTRADA', 'CODIGO', FALSE, 'Código de acceso no encontrado');

    RETURN jsonb_build_object(
      'found', FALSE,
      'access_granted', FALSE,
      'denial_reason', 'Código no encontrado. Verifica tu código con recepción.',
      'daily_phrase', jsonb_build_object('phrase', v_phrase_text, 'author', v_phrase_author, 'date', v_today)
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

  IF v_client.status <> 'ACTIVO' THEN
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
    p_gym_id, v_client.id, v_membership.id, 'ENTRADA', 'CODIGO', v_granted, v_denial_reason
  );

  -- Contar asistencias del mes actual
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
    'daily_phrase', jsonb_build_object(
      'phrase', v_phrase_text,
      'author', v_phrase_author,
      'date', v_today
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.kiosk_check_in(UUID, TEXT) TO anon, authenticated;
