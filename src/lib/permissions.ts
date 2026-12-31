import type { UserRole } from '@/types/database'

export type ModuleKey =
  | 'dashboard'
  | 'clients'
  | 'memberships'
  | 'access'
  | 'cash_register'
  | 'receivables'
  | 'invoices'
  | 'staff'
  | 'routines'
  | 'seccion_fit'
  | 'inventory'
  | 'attendance'
  | 'notifications'
  | 'reports'
  | 'tenants'
  | 'settings'

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPERADMIN: 'Super Administrador',
  ADMINISTRADOR: 'Administrador',
  RECEPCIONISTA: 'Recepcionista',
  CAJERO: 'Cajero',
  ENTRENADOR: 'Entrenador',
  CONTADOR: 'Contador',
}

export const ROLE_MODULE_ACCESS: Record<UserRole, ModuleKey[]> = {
  SUPERADMIN: [
    'dashboard',
    'clients',
    'memberships',
    'access',
    'cash_register',
    'receivables',
    'invoices',
    'staff',
    'routines',
    'seccion_fit',
    'inventory',
    'attendance',
    'notifications',
    'reports',
    'tenants',
    'settings',
  ],
  ADMINISTRADOR: [
    'dashboard',
    'clients',
    'memberships',
    'access',
    'cash_register',
    'receivables',
    'invoices',
    'staff',
    'routines',
    'seccion_fit',
    'inventory',
    'attendance',
    'notifications',
    'reports',
    'settings',
  ],
  RECEPCIONISTA: [
    'dashboard',
    'clients',
    'memberships',
    'access',
    'receivables',
    'invoices',
    'attendance',
    'notifications',
  ],
  CAJERO: [
    'dashboard',
    'clients',
    'memberships',
    'cash_register',
    'receivables',
    'invoices',
    'inventory',
    'reports',
  ],
  ENTRENADOR: ['dashboard', 'clients', 'routines', 'seccion_fit', 'attendance'],
  CONTADOR: ['dashboard', 'cash_register', 'receivables', 'invoices', 'reports'],
}

export function canAccessModule(role: UserRole | undefined, moduleKey: ModuleKey): boolean {
  if (!role) return false
  return ROLE_MODULE_ACCESS[role].includes(moduleKey)
}
