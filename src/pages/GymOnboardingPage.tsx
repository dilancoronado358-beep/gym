import { useState } from 'react'
import { Building2, KeyRound, LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { BRANDING } from '@/lib/branding'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

export function GymOnboardingPage() {
  const { profile, bootstrapGym, joinOrganizationByCode, signOut } = useAuth()
  const [mode, setMode] = useState<'create' | 'join'>('create')
  const [commercialName, setCommercialName] = useState('')
  const [taxId, setTaxId] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (commercialName.trim().length < 2) {
      toast.error('Ingresa el nombre comercial de la organización')
      return
    }
    setSubmitting(true)
    const { error } = await bootstrapGym({
      commercialName: commercialName.trim(),
      taxId: taxId.trim(),
      phone: phone.trim(),
      address: address.trim(),
    })
    setSubmitting(false)

    if (error) {
      toast.error('No se pudo crear la organización', { description: error })
    } else {
      toast.success('Organización creada desde 0 correctamente')
    }
  }

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!inviteCode.trim()) {
      toast.error('Ingresa el código de invitación de la organización')
      return
    }
    setSubmitting(true)
    const { error } = await joinOrganizationByCode(inviteCode.trim())
    setSubmitting(false)

    if (error) {
      toast.error('No se pudo unir a la organización', { description: error })
    } else {
      toast.success('Cuenta vinculada a la organización correctamente')
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-lg">
        <CardHeader className="space-y-3 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl border border-border bg-secondary">
            <img
              src={BRANDING.symbolLogoUrl}
              alt={BRANDING.appName}
              className="h-9 w-9 object-contain"
            />
          </div>
          <CardTitle className="text-xl">Configura tu Organización en {BRANDING.appName}</CardTitle>
          <CardDescription>
            Hola {profile?.full_name}, crea una nueva organización desde 0 o vincula tu cuenta a una
            organización existente mediante su código.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Switcher: Create new org vs Join existing org */}
          <div className="grid grid-cols-2 gap-1 rounded border border-border bg-secondary p-1 text-xs">
            <button
              type="button"
              onClick={() => setMode('create')}
              className={`rounded py-2 font-medium transition-colors cursor-pointer ${
                mode === 'create'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Crear Organización
            </button>
            <button
              type="button"
              onClick={() => setMode('join')}
              className={`rounded py-2 font-medium transition-colors cursor-pointer ${
                mode === 'join'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Unirme con Código
            </button>
          </div>

          {mode === 'create' ? (
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Nombre comercial *</label>
                <Input
                  placeholder="Ej. ENSING Fit Center Norte"
                  value={commercialName}
                  onChange={(e) => setCommercialName(e.target.value)}
                  required
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">RUC / Identificación tributaria</label>
                  <Input
                    placeholder="1790012345001"
                    value={taxId}
                    onChange={(e) => setTaxId(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">Teléfono</label>
                  <Input
                    placeholder="0991234567"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium">Dirección</label>
                <Input
                  placeholder="Av. Principal y Calle Secundaria"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                <Button type="submit" className="flex-1 gap-2" disabled={submitting}>
                  <Building2 className="h-4 w-4" />
                  {submitting ? 'Inicializando...' : 'Crear organización y continuar'}
                </Button>
                <Button type="button" variant="outline" onClick={signOut} className="gap-1.5">
                  <LogOut className="h-4 w-4" />
                  Salir
                </Button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleJoin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Código de invitación de la organización *</label>
                <Input
                  placeholder="ORG-123456"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  className="font-mono text-center text-base tracking-widest"
                  required
                />
                <p className="text-[11px] text-muted-foreground">
                  Tu cuenta quedará aislada exclusivamente a los datos de esta organización.
                </p>
              </div>

              <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                <Button type="submit" className="flex-1 gap-2" disabled={submitting}>
                  <KeyRound className="h-4 w-4" />
                  {submitting ? 'Vinculando...' : 'Unirme a la organización'}
                </Button>
                <Button type="button" variant="outline" onClick={signOut} className="gap-1.5">
                  <LogOut className="h-4 w-4" />
                  Salir
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
