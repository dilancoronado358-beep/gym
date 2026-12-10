import { Database, FileCode2, KeyRound, ShieldCheck } from 'lucide-react'
import { BRANDING } from '@/lib/branding'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'

export function SetupSupabasePage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-3xl space-y-6">
        <div className="flex flex-col items-center space-y-3 text-center">
          <img
            src={BRANDING.mainLogoUrl}
            alt={BRANDING.appName}
            className="h-20 rounded-xl bg-white p-2 shadow-sm object-contain"
          />
          <Badge variant="warning">Configuración inicial requerida</Badge>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Conecta tu base de datos PostgreSQL en Supabase
          </h1>
          <p className="max-w-xl text-sm text-muted-foreground">
            {BRANDING.appName} opera únicamente con datos reales y seguridad RLS en backend. Sigue
            estos 3 pasos para activar tu entorno:
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <Database className="mb-2 h-5 w-5 text-primary" />
              <CardTitle>1. Crear proyecto</CardTitle>
              <CardDescription>En Supabase Dashboard</CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground space-y-1.5">
              <p>Crea un proyecto PostgreSQL en supabase.com y copia tu Project URL y Anon Key.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <FileCode2 className="mb-2 h-5 w-5 text-primary" />
              <CardTitle>2. Ejecutar migraciones</CardTitle>
              <CardDescription>En SQL Editor</CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground space-y-1">
              <p className="font-mono text-[11px] text-foreground">0001_initial_schema.sql</p>
              <p className="font-mono text-[11px] text-foreground">0002_rls_and_functions.sql</p>
              <p className="font-mono text-[11px] text-foreground">0003_storage_and_seed.sql</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <KeyRound className="mb-2 h-5 w-5 text-primary" />
              <CardTitle>3. Configurar .env</CardTitle>
              <CardDescription>En la raíz del proyecto</CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground space-y-1">
              <p>Copia <code className="text-foreground">.env.example</code> a <code className="text-foreground">.env</code>, coloca tus credenciales y reinicia <code className="text-foreground">npm run dev</code>.</p>
            </CardContent>
          </Card>
        </div>

        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="flex items-start gap-3 p-4 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <p>
              Todas las tablas incluyen aislamiento estricto multi-tenant (<code className="text-foreground">gym_id</code>),
              auditoría financiera inmutable y verificación de roles en PostgreSQL.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
