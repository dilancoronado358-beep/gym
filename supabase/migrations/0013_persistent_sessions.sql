-- ============================================================================
-- MIGRACIÓN 0013: SESIONES PERSISTENTES HASTA CIERRE MANUAL
-- ============================================================================
-- Las sesiones del Portal de Clientes permanecen activas indefinidamente
-- (renovándose automáticamente en cada visita) hasta que el cliente presione
-- "Cerrar sesión".
-- ============================================================================

ALTER TABLE public.client_portal_sessions
  ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '10 years');

UPDATE public.client_portal_sessions
SET expires_at = NOW() + INTERVAL '10 years'
WHERE expires_at < NOW() + INTERVAL '5 years';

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
  WHERE token = p_session_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', FALSE, 'authenticated', FALSE);
  END IF;

  -- Renovar automáticamente la vigencia en cada visita (solo termina al cerrar sesión)
  UPDATE public.client_portal_sessions
  SET expires_at = NOW() + INTERVAL '10 years'
  WHERE token = p_session_token;

  RETURN public._build_client_portal_payload(v_sess.gym_id, v_sess.client_id, v_sess.token);
END;
$$;

GRANT EXECUTE ON FUNCTION public.resume_client_portal_session(TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
