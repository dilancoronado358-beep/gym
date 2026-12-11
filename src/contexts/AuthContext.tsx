import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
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
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [availableGyms, setAvailableGyms] = useState<Gym[]>([])
  const [activeGymId, setActiveGymIdState] = useState<string | null>(null)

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

    if (profileError || !profileData) {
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

    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (nextSession?.user) {
        setLoading(true)
        setSession(nextSession)
        setUser(nextSession.user)
        await loadProfileAndGyms(nextSession.user)
        setLoading(false)
      } else {
        setSession(null)
        setUser(null)
        setProfile(null)
        setAvailableGyms([])
        setActiveGymIdState(null)
        setLoading(false)
      }
    })

    return () => {
      mounted = false
      listener.subscription.unsubscribe()
    }
  }, [loadProfileAndGyms])

  const setActiveGymId = (gymId: string) => {
    setActiveGymIdState(gymId)
    window.localStorage.setItem('ensing-fit-active-gym', gymId)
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
