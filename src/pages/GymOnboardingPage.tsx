import { useState } from 'react'
import { Building2, LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { BRANDING } from '@/lib/branding'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

export function GymOnboardingPage() {
  const { profile, bootstrapGym, signOut } = useAuth()
  const [commercialName, setCommercialName] = useState('')
  const [taxId, setTaxId] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (commercialName.trim().length < 2) {
      toast.error('Ingresa el nombre comercial del gimnasio')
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
      toast.error('No se pudo registrar el gimnasio', { description: error })
    } else {
      toast.success('Gimnasio creado y configurado correctamente')
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-lg">
        <CardHeader className="space-y-3 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
            <img
              src={BRANDING.symbolLogoUrl}
              alt={BRANDING.appName}
              className="h-10 w-10 object-contain"
            />
          </div>
          <CardTitle className="text-xl">Configura tu Gimnasio en {BRANDING.appName}</CardTitle>
          <CardDescription>
            Hola {profile?.full_name}, registra los datos de tu establecimiento para inicializar los
            métodos de pago, planes base y tu cuenta multi-tenant.
          </CardDescription>
        </CardHeader>

        <CardContent>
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
                {submitting ? 'Inicializando...' : 'Crear gimnasio y continuar'}
              </Button>
              <Button type="button" variant="outline" onClick={signOut} className="gap-1.5">
                <LogOut className="h-4 w-4" />
                Salir
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
