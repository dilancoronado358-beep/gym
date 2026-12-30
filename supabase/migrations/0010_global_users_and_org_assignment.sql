-- ============================================================================
-- ENSING Fit — Migración 0010: Gestión Global de Usuarios y Asignación a
-- Distintas Organizaciones con Roles (SUPERADMIN)
-- ============================================================================

-- 1. RPC: Listar todos los usuarios de todas las organizaciones (solo SUPERADMIN)
CREATE OR REPLACE FUNCTION public.get_all_system_users()
RETURNS TABLE (
  id UUID,
  full_name TEXT,
  email TEXT,
  phone TEXT,
  role public.user_role,
  gym_id UUID,
  gym_name TEXT,
  active BOOLEAN,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo el Super Administrador puede consultar usuarios globales.';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.full_name,
    p.email,
    p.phone,
    p.role,
    p.gym_id,
    g.commercial_name AS gym_name,
    p.active,
    p.last_login_at,
    p.created_at
  FROM public.profiles p
  LEFT JOIN public.gyms g ON g.id = p.gym_id
  ORDER BY p.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_all_system_users() TO authenticated;

-- 2. RPC: Asignar o mover un usuario existente a cualquier organización y rol
CREATE OR REPLACE FUNCTION public.assign_user_to_organization(
  p_profile_id UUID,
  p_gym_id UUID,
  p_role public.user_role,
  p_active BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo el Super Administrador puede asignar usuarios entre organizaciones.';
  END IF;

  UPDATE public.profiles
  SET gym_id = p_gym_id,
      role = p_role,
      active = p_active,
      updated_at = NOW()
  WHERE id = p_profile_id;

  -- Confirmar correo automáticamente para que el usuario creado por el SuperAdmin pueda ingresar de inmediato
  UPDATE auth.users
  SET email_confirmed_at = COALESCE(email_confirmed_at, NOW())
  WHERE id = p_profile_id;

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    p_gym_id,
    auth.uid(),
    'profiles',
    p_profile_id,
    'ASSIGN_USER_ORG',
    jsonb_build_object('gym_id', p_gym_id, 'role', p_role, 'active', p_active)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_user_to_organization(UUID, UUID, public.user_role, BOOLEAN) TO authenticated;

-- 3. RPC: Vincular usuario recién creado (por email) a una organización y rol específico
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
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Solo el Super Administrador puede asignar usuarios a organizaciones.';
  END IF;

  SELECT id INTO v_user_id
  FROM auth.users
  WHERE lower(email) = lower(btrim(p_email))
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario no encontrado en autenticación (%).', p_email;
  END IF;

  -- Confirmar correo para acceso inmediato
  UPDATE auth.users
  SET email_confirmed_at = COALESCE(email_confirmed_at, NOW())
  WHERE id = v_user_id;

  -- Asegurar que exista el perfil y asignarlo a la organización + rol elegidos
  INSERT INTO public.profiles (id, gym_id, full_name, email, role, active)
  VALUES (v_user_id, p_gym_id, btrim(p_full_name), lower(btrim(p_email)), p_role, TRUE)
  ON CONFLICT (id) DO UPDATE
  SET gym_id = EXCLUDED.gym_id,
      full_name = CASE WHEN length(EXCLUDED.full_name) > 0 THEN EXCLUDED.full_name ELSE public.profiles.full_name END,
      role = EXCLUDED.role,
      active = TRUE,
      updated_at = NOW();

  INSERT INTO public.audit_logs (gym_id, user_id, table_name, record_id, action, new_data)
  VALUES (
    p_gym_id,
    auth.uid(),
    'profiles',
    v_user_id,
    'CREATE_AND_ASSIGN_USER',
    jsonb_build_object('email', lower(btrim(p_email)), 'role', p_role)
  );

  RETURN v_user_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_user_by_email_to_organization(TEXT, TEXT, UUID, public.user_role) TO authenticated;
