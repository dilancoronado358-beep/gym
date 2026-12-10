import { Layers } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

interface PhaseRoadmapPageProps {
  title: string
  phase: number
  description: string
  deliverables: string[]
}

export function PhaseRoadmapPage({
  title,
  phase,
  description,
  deliverables,
}: PhaseRoadmapPageProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <Badge variant="default">Programado · Fase {phase}</Badge>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-primary" />
            <CardTitle>Esquema PostgreSQL y RLS ya preparados</CardTitle>
          </div>
          <CardDescription>
            Las tablas, relaciones y políticas de seguridad de este módulo ya fueron desplegadas en
            la migración inicial. La interfaz operativa CRUD se habilitará en la Fase {phase}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
            {deliverables.map((item) => (
              <li key={item} className="flex items-center gap-2 rounded-lg bg-secondary/60 px-3 py-2">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span className="text-foreground">{item}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
