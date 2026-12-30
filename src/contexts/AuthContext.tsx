import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Session, User } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import type { Gym, Profile } from '@/types/database'

interface AuthContextValue {
  isConfigured: boolean
  loading: boolean
  session: Session | null
  user: User | null
  profile: Profile | null
  activeGym: Gym | null
  availableGyms: Gym[]
  setActiveGymId: (gymId: string) => void
  refreshAuth: () => Promise<void>
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signUp: (email: string, password: string, fullName: string) => Promise<{ error: string | null }>
  resetPassword: (email: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  bootstrapGym: (payload: {
    commercialName: string
    taxId?: string
    phone?: string
    address?: string
  }) => Promise<{ error: string | null }>
  joinOrganizationByCode: (inviteCode: string) => Promise<{ error: string | null }>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [availableGyms, setAvailableGyms] = useState<Gym[]>([])
  const [activeGymId, setActiveGymIdState] = useState<string | null>(null)
  const profileRef = useRef<Profile | null>(null)
  profileRef.current = profile

  const loadProfileAndGyms = useCallback(async (currentUser: User | null) => {
    if (!supabase || !currentUser) {
      setProfile(null)
      setAvailableGyms([])
      setActiveGymIdState(null)
      return
    }

    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', currentUser.id)
      .maybeSingle()

    if (profileError) {
      // Si hay un corte momentáneo de red y ya tenemos el perfil del mismo usuario, no cerrar ni limpiar la sesión
      if (profileRef.current?.id === currentUser.id) {
        return
      }
      setProfile(null)
      setAvailableGyms([])
      return
    }

    if (!profileData) {
      setProfile(null)
      setAvailableGyms([])
      return
    }

    const typedProfile = profileData as Profile
    setProfile(typedProfile)

    if (typedProfile.role === 'SUPERADMIN') {
      const { data: gymsData } = await supabase
        .from('gyms')
        .select('*')
        .order('commercial_name', { ascending: true })

      const gymsList = (gymsData ?? []) as Gym[]
      setAvailableGyms(gymsList)
      const storedGymId = window.localStorage.getItem('ensing-fit-active-gym')
      const matched = gymsList.find((g) => g.id === storedGymId)
      setActiveGymIdState(matched?.id ?? typedProfile.gym_id ?? gymsList[0]?.id ?? null)
    } else if (typedProfile.gym_id) {
      const { data: gymData } = await supabase
        .from('gyms')
        .select('*')
        .eq('id', typedProfile.gym_id)
        .maybeSingle()

      if (gymData) {
        const gym = gymData as Gym
        setAvailableGyms([gym])
        setActiveGymIdState(gym.id)
      } else {
        setAvailableGyms([])
        setActiveGymIdState(null)
      }
    } else {
      setAvailableGyms([])
      setActiveGymIdState(null)
    }
  }, [])

  const refreshAuth = useCallback(async () => {
    if (!supabase) {
      setLoading(false)
      return
    }
    setLoading(true)
    const { data } = await supabase.auth.getSession()
    setSession(data.session)
    setUser(data.session?.user ?? null)
    await loadProfileAndGyms(data.session?.user ?? null)
    setLoading(false)
  }, [loadProfileAndGyms])

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }

    let mounted = true
    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return
      setSession(data.session)
      setUser(data.session?.user ?? null)
      await loadProfileAndGyms(data.session?.user ?? null)
      if (mounted) setLoading(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (event === 'TOKEN_REFRESHED' && nextSession?.user) {
        // Renovación silenciosa en segundo plano sin recargar pantalla ni perder estado
        setSession(nextSession)
        setUser(nextSession.user)
        return
      }

      if (nextSession?.user) {
        const isSameUserWithProfile = profileRef.current?.id === nextSession.user.id
        if (!isSameUserWithProfile) setLoading(true)
        setSession(nextSession)
        setUser(nextSession.user)
        await loadProfileAndGyms(nextSession.user)
        setLoading(false)
      } else if (event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') {
        setSession(null)
        setUser(null)
        setProfile(null)
        setAvailableGyms([])
        setActiveGymIdState(null)
        setLoading(false)
      }
    })

    // Mantener la sesión viva indefinidamente hasta que el usuario cierre sesión manualmente:
    // renueva el token proactivamente cada 20 min y al volver a abrir la pestaña o recuperar internet.
    const keepSessionAlive = async () => {
      if (!supabase) return
      try {
        const { data } = await supabase.auth.getSession()
        const current = data.session
        if (!current) return
        const expiresAtMs = (current.expires_at ?? 0) * 1000
        const remainingMs = expiresAtMs - Date.now()
        // Si falta menos de 20 minutos para expirar (o ya expiró al despertar el dispositivo), renovar
        if (remainingMs < 20 * 60 * 1000) {
          const { data: refreshed } = await supabase.auth.refreshSession()
          if (refreshed.session) {
            setSession(refreshed.session)
            setUser(refreshed.session.user)
          }
        }
      } catch {
        // Ignorar errores transitorios de red; se reintentará al recuperar conexión
      }
    }

    const keepAliveTimer = window.setInterval(keepSessionAlive, 20 * 60 * 1000)
    const onVisibilityOrOnline = () => {
      if (document.visibilityState === 'visible') {
        void keepSessionAlive()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityOrOnline)
    window.addEventListener('online', onVisibilityOrOnline)

    return () => {
      mounted = false
      window.clearInterval(keepAliveTimer)
      document.removeEventListener('visibilitychange', onVisibilityOrOnline)
      window.removeEventListener('online', onVisibilityOrOnline)
      listener.subscription.unsubscribe()
    }
  }, [loadProfileAndGyms])

  const setActiveGymId = (gymId: string) => {
    setActiveGymIdState(gymId)
    window.localStorage.setItem('ensing-fit-active-gym', gymId)
    // Limpiar caché completa de consultas para garantizar cero mezcla de datos entre organizaciones
    queryClient.clear()
  }

  const signIn = async (email: string, password: string) => {
    if (!supabase) return { error: 'Supabase no está configurado.' }
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) return { error: error.message }
    if (data.user) {
      await supabase
        .from('profiles')
        .update({ last_login_at: new Date().toISOString() })
        .eq('id', data.user.id)
    }
    return { error: null }
  }

  const signUp = async (email: string, password: string, fullName: string) => {
    if (!supabase) return { error: 'Supabase no está configurado.' }
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName, role: 'ADMINISTRADOR' },
      },
    })
    return { error: error ? error.message : null }
  }

  const resetPassword = async (email: string) => {
    if (!supabase) return { error: 'Supabase no está configurado.' }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login`,
    })
    return { error: error ? error.message : null }
  }

  const signOut = async () => {
    if (!supabase) return
    await supabase.auth.signOut()
    setProfile(null)
    setAvailableGyms([])
    setActiveGymIdState(null)
  }

  const bootstrapGym = async (payload: {
    commercialName: string
    taxId?: string
    phone?: string
    address?: string
  }) => {
    if (!supabase) return { error: 'Supabase no está configurado.' }
    const { error } = await supabase.rpc('bootstrap_new_gym', {
      p_commercial_name: payload.commercialName,
      p_tax_id: payload.taxId || null,
      p_phone: payload.phone || null,
      p_address: payload.address || null,
    })
    if (error) return { error: error.message }
    queryClient.clear()
    await refreshAuth()
    return { error: null }
  }

  const joinOrganizationByCode = async (inviteCode: string) => {
    if (!supabase) return { error: 'Supabase no está configurado.' }
    const { error } = await supabase.rpc('join_organization_by_code', {
      p_invite_code: inviteCode.trim().toUpperCase(),
    })
    if (error) return { error: error.message }
    queryClient.clear()
    await refreshAuth()
    return { error: null }
  }

  const activeGym = availableGyms.find((g) => g.id === activeGymId) ?? availableGyms[0] ?? null

  return (
    <AuthContext.Provider
      value={{
        isConfigured: isSupabaseConfigured,
        loading,
        session,
        user,
        profile,
        activeGym,
        availableGyms,
        setActiveGymId,
        refreshAuth,
        signIn,
        signUp,
        resetPassword,
        signOut,
        bootstrapGym,
        joinOrganizationByCode,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return ctx
}
