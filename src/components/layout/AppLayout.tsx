import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import {
  BarChart3,
  Bell,
  Building2,
  CalendarCheck,
  ChevronDown,
  CreditCard,
  Dumbbell,
  FileText,
  Fingerprint,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Settings,
  Sun,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import { BRANDING } from '@/lib/branding'
import { canAccessModule, ROLE_LABELS, type ModuleKey } from '@/lib/permissions'
import { supabase } from '@/lib/supabase'
import { cn, formatDateTime } from '@/lib/utils'
import type { NotificationItem } from '@/types/database'

interface NavItem {
  key: ModuleKey
  label: string
  path: string
  icon: typeof LayoutDashboard
}

interface NavDropdown {
  id: string
  label: string
  items: NavItem[]
}

const PRIMARY_NAV: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', path: '/', icon: LayoutDashboard },
  { key: 'clients', label: 'Clientes', path: '/clientes', icon: Users },
  { key: 'memberships', label: 'Membresías', path: '/membresias', icon: CreditCard },
  { key: 'seccion_fit', label: 'Sección Fit', path: '/seccion-fit', icon: Dumbbell },
  { key: 'cash_register', label: 'Caja', path: '/caja', icon: Wallet },
  { key: 'access', label: 'Accesos', path: '/accesos', icon: Fingerprint },
  { key: 'inventory', label: 'Inventario', path: '/inventario', icon: Package },
]

const DROPDOWN_NAV: NavDropdown[] = [
  {
    id: 'training',
    label: 'Equipo y Entrenamiento',
    items: [
      { key: 'staff', label: 'Personal y Entrenadores', path: '/personal', icon: UserCog },
      { key: 'routines', label: 'Rutinas y Progreso', path: '/rutinas', icon: Dumbbell },
      { key: 'attendance', label: 'Asistencia', path: '/asistencia', icon: CalendarCheck },
    ],
  },
  {
    id: 'finance',
    label: 'Finanzas',
    items: [
      { key: 'invoices', label: 'Facturación', path: '/facturacion', icon: FileText },
      { key: 'reports', label: 'Reportes', path: '/reportes', icon: BarChart3 },
    ],
  },
  {
    id: 'admin',
    label: 'Administración',
    items: [
      { key: 'notifications', label: 'Notificaciones', path: '/notificaciones', icon: Bell },
      { key: 'tenants', label: 'Multi-Gimnasio', path: '/gimnasios', icon: Building2 },
      { key: 'settings', label: 'Configuración', path: '/configuracion', icon: Settings },
    ],
  },
]

export function AppLayout() {
  const { profile, activeGym, availableGyms, setActiveGymId, signOut } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()

  const [mobileOpen, setMobileOpen] = useState(false)
  const [openDropdown, setOpenDropdown] = useState<string | null>(null)
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const navRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setMobileOpen(false)
    setOpenDropdown(null)
    setNotifOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenDropdown(null)
        setNotifOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!supabase || !activeGym?.id) return

    const fetchNotifications = async () => {
      const { data } = await supabase!
        .from('notifications')
        .select('id, gym_id, title, message, severity, read, created_at')
        .eq('gym_id', activeGym.id)
        .order('created_at', { ascending: false })
        .limit(15)
      if (data) setNotifications(data as NotificationItem[])
    }

    fetchNotifications()

    const channel = supabase
      .channel(`notifications-${activeGym.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `gym_id=eq.${activeGym.id}`,
        },
        (payload) => {
          const item = payload.new as NotificationItem
          setNotifications((prev) => [item, ...prev].slice(0, 15))
          toast.info(item.title, { description: item.message })
        },
      )
      .subscribe()

    return () => {
      supabase?.removeChannel(channel)
    }
  }, [activeGym?.id])

  const unreadCount = notifications.filter((n) => !n.read).length

  const markAllRead = async () => {
    if (!supabase || !activeGym?.id || unreadCount === 0) return
    await supabase
      .from('notifications')
      .update({ read: true })
      .eq('gym_id', activeGym.id)
      .eq('read', false)
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
  }

  const handleSignOut = async () => {
    await signOut()
    toast.success('Sesión cerrada')
  }

  const isActivePath = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path)

  const visiblePrimary = PRIMARY_NAV.filter((item) => canAccessModule(profile?.role, item.key))
  const visibleDropdowns = DROPDOWN_NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => canAccessModule(profile?.role, item.key)),
  })).filter((g) => g.items.length > 0)

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Sticky Top Navigation Container */}
      <div ref={navRef} className="sticky top-0 z-40">
        {/* Row 1: Crisp White Executive Bar */}
        <header className="border-b border-border bg-card text-foreground">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 lg:px-7">
            {/* Left: Brand & Gym Context */}
            <div className="flex items-center gap-4">
              <Link to="/" className="flex items-center gap-2.5">
                <img
                  src={BRANDING.mainLogoUrl}
                  alt={BRANDING.appName}
                  className="h-8 w-auto max-w-[140px] object-contain"
                />
              </Link>

              <span className="hidden h-4 w-px bg-border sm:block" />

              {availableGyms.length > 1 ? (
                <select
                  value={activeGym?.id ?? ''}
                  onChange={(e) => setActiveGymId(e.target.value)}
                  className="hidden h-8 rounded border border-border bg-background px-2.5 text-xs font-medium text-foreground focus:border-foreground focus:outline-none sm:block"
                  aria-label="Seleccionar gimnasio"
                >
                  {availableGyms.map((gym) => (
                    <option key={gym.id} value={gym.id}>
                      {gym.commercial_name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="hidden text-xs font-semibold text-foreground sm:inline">
                  {activeGym?.commercial_name}
                </span>
              )}
            </div>

            {/* Right: Controls & Profile */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground cursor-pointer"
                aria-label="Cambiar tema"
                title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {/* Notifications */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((o) => !o)
                    setOpenDropdown(null)
                  }}
                  className="relative inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground cursor-pointer"
                  aria-label="Notificaciones"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-foreground" />
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-xl">
                    <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
                      <span className="text-xs font-semibold">Notificaciones</span>
                      {unreadCount > 0 && (
                        <button
                          onClick={markAllRead}
                          className="text-[11px] font-medium underline cursor-pointer"
                        >
                          Marcar leídas
                        </button>
                      )}
                    </div>
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <p className="py-6 text-center text-xs text-muted-foreground">
                          Sin notificaciones pendientes.
                        </p>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            className={cn(
                              'rounded border border-border p-2.5 text-xs',
                              !n.read && 'bg-secondary',
                            )}
                          >
                            <p className="font-semibold">{n.title}</p>
                            <p className="mt-0.5 text-muted-foreground">{n.message}</p>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              {formatDateTime(n.created_at)}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <span className="mx-1.5 hidden h-4 w-px bg-border sm:block" />

              {/* User Identity */}
              <div className="hidden items-center gap-2.5 pr-1 sm:flex">
                <div className="flex h-7 w-7 items-center justify-center rounded border border-border bg-secondary text-[11px] font-semibold text-foreground">
                  {profile?.full_name
                    ?.split(' ')
                    .slice(0, 2)
                    .map((w) => w[0])
                    .join('')
                    .toUpperCase() || 'US'}
                </div>
                <div className="leading-tight">
                  <p className="text-xs font-semibold text-foreground">{profile?.full_name}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {profile?.role ? ROLE_LABELS[profile.role] : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex h-8 items-center gap-1.5 rounded border border-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Salir</span>
              </button>

              {/* Mobile Menu Button */}
              <button
                type="button"
                onClick={() => setMobileOpen((o) => !o)}
                className="inline-flex h-8 w-8 items-center justify-center rounded text-foreground hover:bg-secondary lg:hidden cursor-pointer"
                aria-label="Menú"
              >
                {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        {/* Row 2: Crisp Horizontal Sub-Navigation Bar (Desktop) */}
        <nav className="hidden border-b border-border bg-card lg:block">
          <div className="mx-auto flex h-11 max-w-[1440px] items-center gap-1 px-7">
            {visiblePrimary.map((item) => {
              const active = isActivePath(item.path)
              return (
                <Link
                  key={item.key}
                  to={item.path}
                  className={cn(
                    'relative flex h-full items-center px-3 text-xs transition-colors',
                    active
                      ? 'font-semibold text-foreground'
                      : 'font-normal text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-2 bottom-0 h-[2px] bg-foreground" />
                  )}
                </Link>
              )
            })}

            {visibleDropdowns.map((group) => {
              const groupActive = group.items.some((i) => isActivePath(i.path))
              const isOpen = openDropdown === group.id
              return (
                <div key={group.id} className="relative h-full">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenDropdown(isOpen ? null : group.id)
                      setNotifOpen(false)
                    }}
                    className={cn(
                      'relative flex h-full items-center gap-1 px-3 text-xs transition-colors cursor-pointer',
                      groupActive || isOpen
                        ? 'font-semibold text-foreground'
                        : 'font-normal text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {group.label}
                    <ChevronDown
                      className={cn('h-3.5 w-3.5 transition-transform', isOpen && 'rotate-180')}
                    />
                    {groupActive && (
                      <span className="absolute inset-x-2 bottom-0 h-[2px] bg-foreground" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="absolute left-0 top-full mt-1 w-56 rounded-md border border-border bg-popover py-1.5 shadow-lg">
                      {group.items.map((item) => {
                        const Icon = item.icon
                        const active = isActivePath(item.path)
                        return (
                          <Link
                            key={item.key}
                            to={item.path}
                            className={cn(
                              'flex items-center gap-2.5 px-3.5 py-2 text-xs transition-colors',
                              active
                                ? 'bg-secondary font-semibold text-foreground'
                                : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground',
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{item.label}</span>
                          </Link>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </nav>

        {/* Mobile Navigation Drawer */}
        {mobileOpen && (
          <div className="border-b border-border bg-card px-4 py-4 shadow-lg lg:hidden">
            <div className="grid gap-1 sm:grid-cols-2">
              {[...visiblePrimary, ...visibleDropdowns.flatMap((g) => g.items)].map((item) => {
                const Icon = item.icon
                const active = isActivePath(item.path)
                return (
                  <Link
                    key={item.key}
                    to={item.path}
                    className={cn(
                      'flex items-center gap-2.5 rounded px-3 py-2 text-xs',
                      active
                        ? 'bg-primary font-semibold text-primary-foreground'
                        : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </Link>
                )
              })}
            </div>
            {availableGyms.length > 1 && (
              <div className="mt-3 border-t border-border pt-3">
                <select
                  value={activeGym?.id ?? ''}
                  onChange={(e) => setActiveGymId(e.target.value)}
                  className="h-9 w-full rounded border border-border bg-background px-3 text-xs focus:outline-none"
                >
                  {availableGyms.map((gym) => (
                    <option key={gym.id} value={gym.id}>
                      {gym.commercial_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Full-Width Centered Main Workspace */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 lg:px-7">
        <Outlet />
      </main>
    </div>
  )
}
