import { useState } from 'react'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { toast } from 'sonner'
import { Dumbbell, Eye, EyeOff, KeyRound, Lock, Mail, ScanLine, Timer, User } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { BRANDING } from '@/lib/branding'

type AuthMode = 'login' | 'register' | 'recovery'

const loginSchema = z.object({
  email: z.string().email('Ingresa un correo electrónico válido'),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres'),
})

const registerSchema = loginSchema.extend({
  fullName: z.string().min(3, 'Ingresa tu nombre completo'),
})

export function LoginPage() {
  const { signIn, signUp, resetPassword } = useAuth()
  const [mode, setMode] = useState<AuthMode>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)

    try {
      if (mode === 'login') {
        const parsed = loginSchema.safeParse({ email, password })
        if (!parsed.success) {
          toast.error(parsed.error.issues[0].message)
          return
        }
        const { error } = await signIn(email.trim(), password)
        if (error) {
          toast.error('Error al iniciar sesión', { description: error })
        } else {
          toast.success(`Bienvenido a ${BRANDING.appName}`)
        }
      } else if (mode === 'register') {
        const parsed = registerSchema.safeParse({ fullName, email, password })
        if (!parsed.success) {
          toast.error(parsed.error.issues[0].message)
          return
        }
        const { error } = await signUp(email.trim(), password, fullName.trim())
        if (error) {
          toast.error('No se pudo crear la cuenta', { description: error })
        } else {
          toast.success('Cuenta creada', {
            description: 'Ahora inicia sesión para configurar tu gimnasio.',
          })
          setMode('login')
        }
      } else {
        const emailCheck = z.string().email('Ingresa un correo válido').safeParse(email)
        if (!emailCheck.success) {
          toast.error(emailCheck.error.issues[0].message)
          return
        }
        const { error } = await resetPassword(email.trim())
        if (error) {
          toast.error('No se pudo enviar el enlace', { description: error })
        } else {
          toast.success('Correo de recuperación enviado', {
            description: 'Revisa tu bandeja de entrada para restablecer tu contraseña.',
          })
          setMode('login')
        }
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#09090b] px-4 py-10 text-zinc-100">
      <div
        className="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat grayscale contrast-125"
        style={{ backgroundImage: "url('/images/login-bg.jpg?v=2')" }}
      />
      <div className="pointer-events-none absolute inset-0 bg-black/72" />

      <div className="relative z-10 w-full max-w-[400px]">
        <div className="rounded-md border border-zinc-800 bg-[#09090b]/95 p-8 shadow-2xl sm:p-10">
          <div className="mb-8 flex flex-col items-center text-center">
            <img
              src={BRANDING.mainLogoUrl}
              alt={BRANDING.appName}
              className="mb-5 h-14 w-auto max-w-[220px] object-contain"
            />
            <h1 className="text-lg font-semibold tracking-tight text-white">
              {mode === 'login' && 'Iniciar sesión'}
              {mode === 'register' && 'Crear cuenta'}
              {mode === 'recovery' && 'Recuperar contraseña'}
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              {mode === 'login' && 'Acceso administrativo al sistema ERP'}
              {mode === 'register' && 'Registra tu cuenta para configurar tu gimnasio'}
              {mode === 'recovery' && 'Te enviaremos un enlace seguro a tu correo'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-300">Nombre completo</label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                  <input
                    type="text"
                    placeholder="Carlos Mendoza"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    className="login-input h-9 w-full rounded border border-zinc-800 bg-[#18181b] pl-9 pr-3 text-sm text-white placeholder:text-zinc-500 focus:border-white focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">Correo electrónico</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  type="email"
                  placeholder="admin@tugimnasio.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                  className="login-input h-9 w-full rounded border border-zinc-800 bg-[#18181b] pl-9 pr-3 text-sm text-white placeholder:text-zinc-500 focus:border-white focus:outline-none"
                />
              </div>
            </div>

            {mode !== 'recovery' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-zinc-300">Contraseña</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setMode('recovery')}
                      className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                    >
                      ¿Olvidaste tu contraseña?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                    className="login-input h-9 w-full rounded border border-zinc-800 bg-[#18181b] pl-9 pr-9 text-sm text-white placeholder:text-zinc-500 focus:border-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-2.5 top-2 text-zinc-500 hover:text-white cursor-pointer"
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 h-10 w-full rounded bg-white text-xs font-semibold uppercase tracking-[0.14em] text-[#09090b] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? 'Procesando...'
                : mode === 'login'
                  ? 'Iniciar sesión'
                  : mode === 'register'
                    ? 'Crear cuenta'
                    : 'Enviar enlace'}
            </button>
          </form>

          <div className="mt-6 space-y-3 border-t border-zinc-800 pt-5 text-center text-xs text-zinc-400">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Link
                to="/pantalla-registro"
                className="flex h-10 w-full items-center justify-center gap-1.5 rounded border border-zinc-700 bg-zinc-900/90 text-[11px] font-semibold uppercase tracking-[0.1em] text-white transition-colors hover:border-white hover:bg-zinc-800"
              >
                <ScanLine className="h-3.5 w-3.5" />
                Pantalla Registro
              </Link>
              <Link
                to="/mi-rutina"
                className="flex h-10 w-full items-center justify-center gap-1.5 rounded border border-zinc-700 bg-zinc-900/90 text-[11px] font-semibold uppercase tracking-[0.1em] text-white transition-colors hover:border-white hover:bg-zinc-800"
              >
                <Dumbbell className="h-3.5 w-3.5" />
                Portal Clientes
              </Link>
              <Link
                to="/temporizador"
                className="flex h-10 w-full items-center justify-center gap-1.5 rounded border border-zinc-700 bg-zinc-900/90 text-[11px] font-semibold uppercase tracking-[0.1em] text-white transition-colors hover:border-white hover:bg-zinc-800 sm:col-span-2"
              >
                <Timer className="h-3.5 w-3.5" />
                Temporizador
              </Link>
            </div>

            {mode === 'login' ? (
              <p>
                ¿No tienes cuenta?{' '}
                <button
                  type="button"
                  onClick={() => setMode('register')}
                  className="font-medium text-white underline-offset-4 hover:underline cursor-pointer"
                >
                  Crear cuenta
                </button>
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setMode('login')}
                className="inline-flex items-center gap-1.5 font-medium text-white underline-offset-4 hover:underline cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5" />
                Volver al inicio de sesión
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
