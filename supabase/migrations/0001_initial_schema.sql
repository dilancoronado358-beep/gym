-- ============================================================================
-- ENSING Fit — Sistema Integral ERP Multi-tenant para Gimnasios
-- Migración 0001: Esquema Relacional Normalizado (PostgreSQL / Supabase)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================================
-- ENUMS DE DOMINIO
-- ============================================================================

DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM (
    'SUPERADMIN',
    'ADMINISTRADOR',
    'RECEPCIONISTA',
    'CAJERO',
    'ENTRENADOR',
    'CONTADOR'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.saas_plan AS ENUM ('BASICO', 'PROFESIONAL', 'EMPRESARIAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.client_status AS ENUM ('ACTIVO', 'INACTIVO', 'SUSPENDIDO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.plan_category AS ENUM (
    'DIARIO',
    'SEMANAL',
    'QUINCENAL',
    'MENSUAL',
    'TRIMESTRAL',
    'SEMESTRAL',
    'ANUAL',
    'PERSONALIZADO',
    'ESTUDIANTE',
    'VIP'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.membership_status AS ENUM (
    'ACTIVA',
    'PROXIMA_A_VENCER',
    'VENCIDA',
    'SUSPENDIDA',
    'CONGELADA',
    'CANCELADA'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.biometric_device_type AS ENUM (
    'HUELLA',
    'FACIAL',
    'RFID',
    'TARJETA_PROXIMIDAD',
    'QR',
    'TORNIQUETE',
    'CERRADURA_ELECTRONICA',
    'HIBRIDO'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.access_direction AS ENUM ('ENTRADA', 'SALIDA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_status AS ENUM ('COMPLETADO', 'PENDIENTE', 'ANULADO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.expense_category AS ENUM (
    'SERVICIOS_BASICOS',
    'ARRIENDO',
    'SUELDOS',
    'COMPRA_PRODUCTOS',
    'MANTENIMIENTO',
    'PUBLICIDAD',
    'GASTOS_ADMINISTRATIVOS',
    'OTROS'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.cash_register_status AS ENUM ('ABIERTA', 'CERRADA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.invoice_doc_type AS ENUM (
    'RECIBO_PAGO',
    'COMPROBANTE_MENSUALIDAD',
    'COMPROBANTE_INSCRIPCION',
    'COMPROBANTE_VENTA',
    'FACTURA_SRI'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.inventory_movement_type AS ENUM ('ENTRADA', 'SALIDA', 'AJUSTE', 'VENTA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.notification_channel AS ENUM ('SISTEMA', 'EMAIL', 'WHATSAPP');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================================================
-- 1. MULTI-TENANT: GIMNASIOS (TENANTS) Y PERFILES DE USUARIO
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.gyms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commercial_name TEXT NOT NULL,
  legal_name TEXT,
  tax_id TEXT, -- RUC / Identificación tributaria
  logo_url TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  currency_code TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'America/Guayaquil',
  saas_plan public.saas_plan NOT NULL DEFAULT 'PROFESIONAL',
  subscription_active BOOLEAN NOT NULL DEFAULT TRUE,
  subscription_expires_at TIMESTAMPTZ,
  sri_environment TEXT DEFAULT 'PRUEBAS' CHECK (sri_environment IN ('PRUEBAS', 'PRODUCCION')),
  sri_establishment_code TEXT DEFAULT '001',
  sri_emission_point TEXT DEFAULT '001',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  gym_id UUID REFERENCES public.gyms(id) ON DELETE RESTRICT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  avatar_url TEXT,
  role public.user_role NOT NULL DEFAULT 'RECEPCIONISTA',
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_gym_id ON public.profiles(gym_id);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);

-- ============================================================================
-- 2. CLIENTES Y DOCUMENTOS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  document_id TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  address TEXT,
  birth_date DATE,
  photo_url TEXT,
  emergency_contact_name TEXT,
  emergency_contact_phone TEXT,
  notes TEXT,
  status public.client_status NOT NULL DEFAULT 'ACTIVO',
  biometric_consent BOOLEAN NOT NULL DEFAULT FALSE,
  biometric_consent_at TIMESTAMPTZ,
  progress_photo_consent BOOLEAN NOT NULL DEFAULT FALSE,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, document_id)
);

CREATE INDEX IF NOT EXISTS idx_clients_gym_status ON public.clients(gym_id, status);
CREATE INDEX IF NOT EXISTS idx_clients_search ON public.clients(gym_id, document_id, last_name, first_name);

CREATE TABLE IF NOT EXISTS public.client_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_url TEXT NOT NULL,
  mime_type TEXT,
  file_size_bytes BIGINT,
  uploaded_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. MEMBRESÍAS Y MENSUALIDADES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.membership_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  category public.plan_category NOT NULL DEFAULT 'MENSUAL',
  price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  allowed_days INTEGER[] NOT NULL DEFAULT ARRAY[1,2,3,4,5,6,7], -- 1=Lun .. 7=Dom
  allowed_start_time TIME NOT NULL DEFAULT '05:00:00',
  allowed_end_time TIME NOT NULL DEFAULT '23:00:00',
  allowed_areas TEXT[] NOT NULL DEFAULT ARRAY['Musculación', 'Cardio'],
  max_entries INTEGER, -- NULL = ilimitado
  benefits TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plans_gym ON public.membership_plans(gym_id, active);

CREATE TABLE IF NOT EXISTS public.memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  plan_id UUID NOT NULL REFERENCES public.membership_plans(id) ON DELETE RESTRICT,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status public.membership_status NOT NULL DEFAULT 'ACTIVA',
  entries_used INTEGER NOT NULL DEFAULT 0,
  price_charged NUMERIC(12, 2) NOT NULL CHECK (price_charged >= 0),
  discount_applied NUMERIC(12, 2) NOT NULL DEFAULT 0,
  frozen_at DATE,
  frozen_until DATE,
  frozen_days_accumulated INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_memberships_gym_status ON public.memberships(gym_id, status, end_date);
CREATE INDEX IF NOT EXISTS idx_memberships_client ON public.memberships(client_id, end_date DESC);

CREATE TABLE IF NOT EXISTS public.membership_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  membership_id UUID NOT NULL REFERENCES public.memberships(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  action TEXT NOT NULL, -- CREADA, RENOVADA, CAMBIO_PLAN, CONGELADA, REANUDADA, SUSPENDIDA, CANCELADA
  previous_status public.membership_status,
  new_status public.membership_status,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  performed_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. CONTROL BIOMÉTRICO Y ACCESOS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.biometric_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  device_type public.biometric_device_type NOT NULL,
  manufacturer TEXT NOT NULL, -- ZKTeco, Hikvision, Suprema, Generic HTTP/MQTT, QR Scanner
  model TEXT,
  serial_number TEXT,
  ip_address INET,
  port INTEGER,
  bridge_endpoint TEXT,
  api_key_hash TEXT, -- Hash SHA-256 de la API key del puente local
  supports_exit BOOLEAN NOT NULL DEFAULT FALSE,
  location TEXT,
  online BOOLEAN NOT NULL DEFAULT FALSE,
  last_heartbeat_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_biometric_devices_gym ON public.biometric_devices(gym_id, active);

-- IMPORTANTE: Nunca almacenar imágenes de huellas o rostros en texto plano.
-- Solo identificadores externos del hardware y hashes/tokens protegidos.
CREATE TABLE IF NOT EXISTS public.biometric_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.biometric_devices(id) ON DELETE SET NULL,
  credential_type public.biometric_device_type NOT NULL,
  external_device_user_id TEXT, -- ID asignado dentro del hardware biométrico
  protected_token_hash TEXT NOT NULL, -- Hash SHA-256 / referencia cifrada
  active BOOLEAN NOT NULL DEFAULT TRUE,
  enrolled_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, credential_type, protected_token_hash)
);

CREATE TABLE IF NOT EXISTS public.access_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  device_id UUID REFERENCES public.biometric_devices(id) ON DELETE SET NULL,
  membership_id UUID REFERENCES public.memberships(id) ON DELETE SET NULL,
  direction public.access_direction NOT NULL DEFAULT 'ENTRADA',
  method public.biometric_device_type NOT NULL DEFAULT 'HUELLA',
  access_granted BOOLEAN NOT NULL,
  denial_reason TEXT,
  admin_override BOOLEAN NOT NULL DEFAULT FALSE,
  authorized_by UUID REFERENCES public.profiles(id),
  accessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_access_logs_gym_time ON public.access_logs(gym_id, accessed_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_logs_client ON public.access_logs(client_id, accessed_at DESC);

-- ============================================================================
-- 5. CAJA, PAGOS, EGRESOS Y FACTURACIÓN
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.payment_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  code TEXT NOT NULL, -- EFECTIVO, TRANSFERENCIA, TARJETA_CREDITO, TARJETA_DEBITO, etc.
  name TEXT NOT NULL,
  is_cash BOOLEAN NOT NULL DEFAULT FALSE,
  requires_reference BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, code)
);

CREATE TABLE IF NOT EXISTS public.cash_registers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  opened_by UUID NOT NULL REFERENCES public.profiles(id),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  opening_notes TEXT,
  closed_by UUID REFERENCES public.profiles(id),
  closed_at TIMESTAMPTZ,
  total_cash_income NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_transfer_income NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_card_income NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_other_income NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_cash_expenses NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_non_cash_expenses NUMERIC(12, 2) NOT NULL DEFAULT 0,
  expected_cash NUMERIC(12, 2) NOT NULL DEFAULT 0, -- opening_balance + total_cash_income - total_cash_expenses
  counted_cash NUMERIC(12, 2),
  difference NUMERIC(12, 2), -- counted_cash - expected_cash (+ sobrante, - faltante)
  closing_notes TEXT,
  status public.cash_register_status NOT NULL DEFAULT 'ABIERTA',
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_registers_gym_status ON public.cash_registers(gym_id, status, opened_at DESC);

CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  cash_register_id UUID REFERENCES public.cash_registers(id) ON DELETE RESTRICT,
  receipt_number TEXT NOT NULL,
  client_id UUID REFERENCES public.clients(id) ON DELETE RESTRICT,
  membership_id UUID REFERENCES public.memberships(id) ON DELETE SET NULL,
  concept TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method_id UUID NOT NULL REFERENCES public.payment_methods(id) ON DELETE RESTRICT,
  bank_reference TEXT,
  status public.payment_status NOT NULL DEFAULT 'COMPLETADO',
  void_reason TEXT,
  voided_by UUID REFERENCES public.profiles(id),
  voided_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, receipt_number)
);

CREATE INDEX IF NOT EXISTS idx_payments_gym_date ON public.payments(gym_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_register ON public.payments(cash_register_id, status);

CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  cash_register_id UUID REFERENCES public.cash_registers(id) ON DELETE RESTRICT,
  category public.expense_category NOT NULL,
  description TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method_id UUID NOT NULL REFERENCES public.payment_methods(id) ON DELETE RESTRICT,
  paid_in_cash BOOLEAN NOT NULL DEFAULT TRUE,
  responsible_user_id UUID NOT NULL REFERENCES public.profiles(id),
  receipt_url TEXT,
  status public.payment_status NOT NULL DEFAULT 'COMPLETADO',
  void_reason TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  expense_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_gym_date ON public.expenses(gym_id, expense_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_register ON public.expenses(cash_register_id, status);

CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  payment_id UUID REFERENCES public.payments(id) ON DELETE RESTRICT,
  client_id UUID REFERENCES public.clients(id) ON DELETE RESTRICT,
  document_type public.invoice_doc_type NOT NULL DEFAULT 'RECIBO_PAGO',
  sequential_number TEXT NOT NULL,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL,
  status public.payment_status NOT NULL DEFAULT 'COMPLETADO',
  -- Campos preparados para facturación electrónica SRI Ecuador
  sri_access_key TEXT,
  sri_authorization_number TEXT,
  sri_authorized_at TIMESTAMPTZ,
  sri_status TEXT,
  sri_xml_url TEXT,
  void_reason TEXT,
  voided_by UUID REFERENCES public.profiles(id),
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, document_type, sequential_number)
);

-- ============================================================================
-- 6. PERSONAL, ENTRENADORES, RUTINAS Y SEGUIMIENTO FÍSICO
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  document_id TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  job_title TEXT NOT NULL, -- Entrenador, Recepcionista, Administrador, Limpieza, Gerente
  phone TEXT,
  email TEXT,
  photo_url TEXT,
  work_schedule JSONB NOT NULL DEFAULT '{}'::jsonb,
  base_salary NUMERIC(12, 2) NOT NULL DEFAULT 0,
  commission_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
  hired_at DATE DEFAULT CURRENT_DATE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, document_id)
);

CREATE TABLE IF NOT EXISTS public.staff_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  check_in TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  check_out TIMESTAMPTZ,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.trainer_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  trainer_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  schedule_notes TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gym_id, trainer_id, client_id)
);

CREATE TABLE IF NOT EXISTS public.routines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  trainer_id UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  goal TEXT,
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.routine_exercises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_id UUID NOT NULL REFERENCES public.routines(id) ON DELETE CASCADE,
  day_of_week TEXT NOT NULL DEFAULT 'Lunes',
  exercise_name TEXT NOT NULL,
  sets INTEGER NOT NULL DEFAULT 3,
  reps TEXT NOT NULL DEFAULT '12',
  weight_kg NUMERIC(6, 2),
  rest_seconds INTEGER DEFAULT 60,
  order_index INTEGER NOT NULL DEFAULT 0,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.body_measurements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  evaluated_by UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  measured_at DATE NOT NULL DEFAULT CURRENT_DATE,
  weight_kg NUMERIC(5, 2),
  height_cm NUMERIC(5, 2),
  body_fat_percent NUMERIC(5, 2),
  chest_cm NUMERIC(5, 2),
  waist_cm NUMERIC(5, 2),
  hips_cm NUMERIC(5, 2),
  arms_cm NUMERIC(5, 2),
  legs_cm NUMERIC(5, 2),
  progress_photo_url TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 7. INVENTARIO Y VENTAS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.product_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT,
  UNIQUE (gym_id, name)
);

CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  tax_id TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  category_id UUID REFERENCES public.product_categories(id) ON DELETE SET NULL,
  supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  barcode TEXT,
  name TEXT NOT NULL,
  description TEXT,
  cost_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  sale_price NUMERIC(12, 2) NOT NULL CHECK (sale_price >= 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  min_stock INTEGER NOT NULL DEFAULT 5 CHECK (min_stock >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_gym_stock ON public.products(gym_id, active, stock);

CREATE TABLE IF NOT EXISTS public.sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES public.payments(id) ON DELETE RESTRICT,
  subtotal NUMERIC(12, 2) NOT NULL,
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL,
  status public.payment_status NOT NULL DEFAULT 'COMPLETADO',
  sold_by UUID NOT NULL REFERENCES public.profiles(id),
  sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  subtotal NUMERIC(12, 2) NOT NULL CHECK (subtotal >= 0)
);

CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  movement_type public.inventory_movement_type NOT NULL,
  quantity INTEGER NOT NULL,
  previous_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  reference_id UUID,
  notes TEXT,
  performed_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 8. NOTIFICACIONES Y AUDITORÍA INMUTABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE RESTRICT,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
  channel public.notification_channel NOT NULL DEFAULT 'SISTEMA',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'error', 'success')),
  read BOOLEAN NOT NULL DEFAULT FALSE,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_gym_unread ON public.notifications(gym_id, read, created_at DESC);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id UUID REFERENCES public.gyms(id) ON DELETE SET NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  table_name TEXT NOT NULL,
  record_id UUID,
  action TEXT NOT NULL, -- INSERT, UPDATE, DELETE, LOGIN, OVERRIDE, CASH_CLOSE
  old_data JSONB,
  new_data JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_gym_time ON public.audit_logs(gym_id, created_at DESC);
