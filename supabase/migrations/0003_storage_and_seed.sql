-- ============================================================================
-- ENSING Fit — Migración 0003: Supabase Storage Buckets y Políticas RLS
-- ============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('gym-assets', 'gym-assets', TRUE),
  ('client-photos', 'client-photos', FALSE),
  ('client-documents', 'client-documents', FALSE),
  ('expense-receipts', 'expense-receipts', FALSE),
  ('progress-photos', 'progress-photos', FALSE)
ON CONFLICT (id) DO NOTHING;

-- Convención de ruta multi-tenant en Storage: {gym_id}/{entity_id}/{filename}
CREATE POLICY "storage_tenant_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'gym-assets'
    OR (storage.foldername(name))[1] = public.get_my_gym_id()::TEXT
    OR public.is_superadmin()
  );

CREATE POLICY "storage_tenant_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    (storage.foldername(name))[1] = public.get_my_gym_id()::TEXT
    OR public.is_superadmin()
  );

CREATE POLICY "storage_tenant_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    (storage.foldername(name))[1] = public.get_my_gym_id()::TEXT
    OR public.is_superadmin()
  );

CREATE POLICY "storage_tenant_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    (storage.foldername(name))[1] = public.get_my_gym_id()::TEXT
    AND public.has_any_role(ARRAY['SUPERADMIN', 'ADMINISTRADOR']::public.user_role[])
  );
