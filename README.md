# ENSING Fit — Sistema Integral ERP Multi-Tenant para Gimnasios

Plataforma empresarial centralizada para la administración de gimnasios, centros deportivos y establecimientos fitness. Construida con **React + TypeScript + Vite + Tailwind CSS + Supabase (PostgreSQL, Auth, Storage, Realtime y Row Level Security)**.

## Estado Actual: Fase 1 Completada

- **Arquitectura multi-tenant SaaS** (`gym_id` en todas las entidades y aislamiento estricto con RLS).
- **Base de datos relacional normalizada** para los 8 módulos del ERP (`supabase/migrations/0001_initial_schema.sql`).
- **Seguridad y auditoría en backend** (`supabase/migrations/0002_rls_and_functions.sql`):
  - Roles: `SUPERADMIN`, `ADMINISTRADOR`, `RECEPCIONISTA`, `CAJERO`, `ENTRENADOR`, `CONTADOR`.
  - Triggers que impiden eliminar registros financieros o modificar cierres de caja bloqueados sin autorización administrativa.
  - Auditoría automática en `audit_logs`.
- **Storage multi-tenant** (`supabase/migrations/0003_storage_and_seed.sql`).
- **Autenticación real con Supabase Auth**: inicio de sesión, registro, recuperación de contraseña y onboarding automático de gimnasio (`bootstrap_new_gym`).
- **Dashboard Principal en tiempo real**: conectado a `get_dashboard_metrics` y Supabase Realtime, con métricas de clientes, membresías, ingresos/egresos, ganancia neta, resumen de caja separando efectivo físico de pagos electrónicos, gráficos Recharts, alertas administrativas y accesos recientes.
- **Modo claro y oscuro** y diseño responsive optimizado para escritorio, tablet y móvil.

## Puesta en Marcha

1. **Instalar dependencias:**
   ```bash
   npm install
   ```
2. **Crear proyecto en Supabase y ejecutar las migraciones** en el *SQL Editor* en orden:
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_rls_and_functions.sql`
   - `supabase/migrations/0003_storage_and_seed.sql`
3. **Configurar variables de entorno:**
   Copia `.env.example` a `.env` y asigna tus credenciales:
   ```env
   VITE_SUPABASE_URL=https://tu-proyecto.supabase.co
   VITE_SUPABASE_ANON_KEY=tu-anon-key
   ```
4. **Iniciar en desarrollo:**
   ```bash
   npm run dev
   ```

## Hoja de Ruta de Fases

- [x] **Fase 1:** Arquitectura, base de datos, autenticación, RBAC y Dashboard principal.
- [ ] **Fase 2:** Clientes, membresías y mensualidades.
- [ ] **Fase 3:** Caja, pagos, egresos y cuadre diario.
- [ ] **Fase 4:** Integración biométrica (puente local) y control de acceso.
- [ ] **Fase 5:** Entrenadores, personal, rutinas y asistencia.
- [ ] **Fase 6:** Inventario y punto de venta.
- [ ] **Fase 7:** Reportes PDF/Excel, notificaciones y facturación (arquitectura SRI Ecuador).
- [ ] **Fase 8:** Panel Multi-Gimnasio (SUPERADMIN), pruebas de seguridad y despliegue.
