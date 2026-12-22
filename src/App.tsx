import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { canAccessModule, type ModuleKey } from '@/lib/permissions'
import { AppLayout } from '@/components/layout/AppLayout'
import { AccessControlPage } from '@/pages/AccessControlPage'
import { AttendancePage } from '@/pages/AttendancePage'
import { CashRegisterPage } from '@/pages/CashRegisterPage'
import { ClientsPage } from '@/pages/ClientsPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { GymOnboardingPage } from '@/pages/GymOnboardingPage'
import { InventoryPage } from '@/pages/InventoryPage'
import { InvoicesPage } from '@/pages/InvoicesPage'
import { KioskCheckInPage } from '@/pages/KioskCheckInPage'
import { LoginPage } from '@/pages/LoginPage'
import { MembershipsPage } from '@/pages/MembershipsPage'
import { NotificationsPage } from '@/pages/NotificationsPage'
import { ReportsPage } from '@/pages/ReportsPage'
import { RoutinesPage } from '@/pages/RoutinesPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { SetupSupabasePage } from '@/pages/SetupSupabasePage'
import { StaffPage } from '@/pages/StaffPage'
import { TenantsPage } from '@/pages/TenantsPage'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
})

function RoleRoute({ moduleKey, children }: { moduleKey: ModuleKey; children: ReactNode }) {
  const { profile } = useAuth()
  if (!canAccessModule(profile?.role, moduleKey)) {
    return <Navigate to="/" replace />
  }
  return <>{children}</>
}

function AppRouter() {
  const { isConfigured, loading, user, activeGym } = useAuth()

  if (!isConfigured) {
    return <SetupSupabasePage />
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-foreground border-t-transparent" />
          <div className="text-center">
            <p className="text-sm font-medium text-foreground">
              {user ? 'Ingresando al sistema...' : 'Cargando ENSING Fit...'}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Verificando credenciales y permisos
            </p>
          </div>
        </div>
      </div>
    )
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/pantalla-registro" element={<KioskCheckInPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }

  if (!activeGym) {
    return (
      <Routes>
        <Route path="/pantalla-registro" element={<KioskCheckInPage />} />
        <Route path="*" element={<GymOnboardingPage />} />
      </Routes>
    )
  }

  return (
    <Routes>
      <Route path="/pantalla-registro" element={<KioskCheckInPage />} />
      <Route element={<AppLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/clientes" element={<RoleRoute moduleKey="clients"><ClientsPage /></RoleRoute>} />
        <Route path="/membresias" element={<RoleRoute moduleKey="memberships"><MembershipsPage /></RoleRoute>} />
        <Route path="/caja" element={<RoleRoute moduleKey="cash_register"><CashRegisterPage /></RoleRoute>} />
        <Route path="/accesos" element={<RoleRoute moduleKey="access"><AccessControlPage /></RoleRoute>} />
        <Route path="/asistencia" element={<RoleRoute moduleKey="attendance"><AttendancePage /></RoleRoute>} />
        <Route path="/personal" element={<RoleRoute moduleKey="staff"><StaffPage /></RoleRoute>} />
        <Route path="/rutinas" element={<RoleRoute moduleKey="routines"><RoutinesPage /></RoleRoute>} />
        <Route path="/inventario" element={<RoleRoute moduleKey="inventory"><InventoryPage /></RoleRoute>} />
        <Route path="/facturacion" element={<RoleRoute moduleKey="invoices"><InvoicesPage /></RoleRoute>} />
        <Route path="/reportes" element={<RoleRoute moduleKey="reports"><ReportsPage /></RoleRoute>} />
        <Route path="/notificaciones" element={<RoleRoute moduleKey="notifications"><NotificationsPage /></RoleRoute>} />
        <Route path="/gimnasios" element={<RoleRoute moduleKey="tenants"><TenantsPage /></RoleRoute>} />
        <Route path="/configuracion" element={<RoleRoute moduleKey="settings"><SettingsPage /></RoleRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppRouter />
            <Toaster position="top-right" />
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

export default App
