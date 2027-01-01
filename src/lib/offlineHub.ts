import { supabase } from '@/lib/supabase'

const HUB_URL_KEY = 'ensing-local-hub-url'
const TIMER_CACHE_PREFIX = 'ensing-timer-cache-'
const KIOSK_CACHE_PREFIX = 'ensing-kiosk-snapshot-'
const OFFLINE_QUEUE_PREFIX = 'ensing-offline-queue-'

export interface OfflineKioskClient {
  id: string
  access_code: string
  document_id: string
  first_name: string
  last_name: string
  phone: string | null
  email: string | null
  status: string
  registered_at: string
  face_descriptor: number[] | null
  membership: {
    id: string
    plan_name: string
    plan_category: string
    start_date: string
    end_date: string
    status: string
  } | null
}

export interface OfflineDailyPhrase {
  phrase: string
  author: string | null
  scheduled_date: string | null
  sort_order: number
}

export interface KioskOfflineSnapshot {
  ok?: boolean
  gym_id: string
  gym_name: string
  logo_url: string | null
  synced_at: string
  clients: OfflineKioskClient[]
  phrases: OfflineDailyPhrase[]
}

export interface OfflineQueueItem {
  id: string
  gym_id: string
  type: 'CODE_CHECKIN' | 'FACE_CHECKIN' | 'FACE_ENROLL'
  created_at: string
  access_code?: string
  direction?: 'ENTRADA' | 'SALIDA'
  descriptor?: number[]
  client_id?: string
  request_id?: string
}

export interface LocalHubHealth {
  status: string
  service: string
  lanIps: string[]
  port: number
  connectedClients: number
  queuedEvents: number
  timestamp: string
}

export function normalizeHubUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `http://${trimmed}`
}

export function getLocalHubUrl(): string {
  if (typeof window === 'undefined') return ''
  const params = new URLSearchParams(window.location.search)
  const fromQuery = params.get('hub')
  if (fromQuery) {
    const normalized = normalizeHubUrl(fromQuery)
    if (normalized) {
      window.localStorage.setItem(HUB_URL_KEY, normalized)
      return normalized
    }
  }
  // Si la app se abrió directamente desde el Hub Local (puerto 4545), auto-detectar el origen sin configuración manual
  if (window.location.port === '4545') {
    return window.location.origin
  }
  return window.localStorage.getItem(HUB_URL_KEY) || ''
}

export function setLocalHubUrl(url: string) {
  if (typeof window === 'undefined') return
  const normalized = normalizeHubUrl(url)
  if (!normalized) {
    window.localStorage.removeItem(HUB_URL_KEY)
  } else {
    window.localStorage.setItem(HUB_URL_KEY, normalized)
  }
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 2500) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

export async function testLocalHub(url?: string): Promise<LocalHubHealth | null> {
  const target = normalizeHubUrl(url ?? getLocalHubUrl())
  if (!target) return null
  try {
    const res = await fetchWithTimeout(`${target}/health`, { method: 'GET' }, 2500)
    if (!res.ok) return null
    return (await res.json()) as LocalHubHealth
  } catch {
    return null
  }
}

// ==================== SSE EVENT STREAM (LAN REALTIME) ====================
export interface LocalHubEventHandlers {
  onConnected?: () => void
  onError?: () => void
  onTimerCommand?: (payload: { command: string; commandId: number }) => void
  onTimerConfig?: (config: any) => void
  onFaceEnrollRequest?: (enrollment: any) => void
  onFaceEnrollCancel?: () => void
  onFaceEnrollDone?: (payload: { client_id: string }) => void
}

export function subscribeLocalHubEvents(
  gymId: string,
  handlers: LocalHubEventHandlers,
): () => void {
  const hubUrl = getLocalHubUrl()
  if (!hubUrl || !gymId || typeof EventSource === 'undefined') {
    return () => {}
  }

  let es: EventSource | null = null
  try {
    es = new EventSource(`${hubUrl}/events?org=${encodeURIComponent(gymId)}`)
    es.addEventListener('connected', () => handlers.onConnected?.())
    es.addEventListener('timer_cmd', (ev) => {
      try {
        handlers.onTimerCommand?.(JSON.parse((ev as MessageEvent).data))
      } catch {
        // ignore malformed event
      }
    })
    es.addEventListener('timer_config', (ev) => {
      try {
        handlers.onTimerConfig?.(JSON.parse((ev as MessageEvent).data))
      } catch {
        // ignore
      }
    })
    es.addEventListener('face_enroll_request', (ev) => {
      try {
        handlers.onFaceEnrollRequest?.(JSON.parse((ev as MessageEvent).data))
      } catch {
        // ignore
      }
    })
    es.addEventListener('face_enroll_cancel', () => handlers.onFaceEnrollCancel?.())
    es.addEventListener('face_enroll_done', (ev) => {
      try {
        handlers.onFaceEnrollDone?.(JSON.parse((ev as MessageEvent).data))
      } catch {
        // ignore
      }
    })
    es.onerror = () => handlers.onError?.()
  } catch {
    handlers.onError?.()
  }

  return () => {
    es?.close()
  }
}

// ==================== TIMER CACHE & LAN COMMANDS ====================
export function saveLocalTimerConfig(gymId: string, config: any) {
  if (!gymId || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(`${TIMER_CACHE_PREFIX}${gymId}`, JSON.stringify(config))
  } catch {
    // ignore quota error
  }
}

export function loadLocalTimerConfig(gymId: string): any | null {
  if (!gymId || typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(`${TIMER_CACHE_PREFIX}${gymId}`)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export async function pushHubTimerConfig(gymId: string, config: any): Promise<boolean> {
  saveLocalTimerConfig(gymId, config)
  const hubUrl = getLocalHubUrl()
  if (!hubUrl || !gymId) return false
  try {
    const res = await fetchWithTimeout(`${hubUrl}/api/hub/timer/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId, config }),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function fetchHubTimerConfig(gymId: string): Promise<any | null> {
  const hubUrl = getLocalHubUrl()
  if (hubUrl && gymId) {
    try {
      const res = await fetchWithTimeout(
        `${hubUrl}/api/hub/timer/config?org=${encodeURIComponent(gymId)}`,
      )
      if (res.ok) {
        const json = await res.json()
        if (json?.config) {
          saveLocalTimerConfig(gymId, json.config)
          return json.config
        }
      }
    } catch {
      // fall back to localStorage
    }
  }
  return loadLocalTimerConfig(gymId)
}

export async function sendHubTimerCommand(
  gymId: string,
  command: string,
  commandId: number,
): Promise<boolean> {
  const hubUrl = getLocalHubUrl()
  if (!hubUrl || !gymId) return false
  try {
    const res = await fetchWithTimeout(`${hubUrl}/api/hub/timer/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId, command, commandId }),
    })
    return res.ok
  } catch {
    return false
  }
}

// ==================== KIOSK SNAPSHOT & OFFLINE VALIDATION ====================
export function saveKioskSnapshot(gymId: string, snapshot: KioskOfflineSnapshot) {
  if (!gymId || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(`${KIOSK_CACHE_PREFIX}${gymId}`, JSON.stringify(snapshot))
  } catch {
    // ignore quota error
  }
  const hubUrl = getLocalHubUrl()
  if (hubUrl) {
    fetchWithTimeout(`${hubUrl}/api/hub/kiosk/cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId, cache: snapshot }),
    }).catch(() => {})
  }
}

export async function loadKioskSnapshot(gymId: string): Promise<KioskOfflineSnapshot | null> {
  const hubUrl = getLocalHubUrl()
  if (hubUrl && gymId) {
    try {
      const res = await fetchWithTimeout(
        `${hubUrl}/api/hub/kiosk/cache?org=${encodeURIComponent(gymId)}`,
      )
      if (res.ok) {
        const json = await res.json()
        if (json?.cache) {
          try {
            window.localStorage.setItem(`${KIOSK_CACHE_PREFIX}${gymId}`, JSON.stringify(json.cache))
          } catch {
            // ignore
          }
          return json.cache as KioskOfflineSnapshot
        }
      }
    } catch {
      // fall back to localStorage
    }
  }
  if (typeof window === 'undefined' || !gymId) return null
  try {
    const raw = window.localStorage.getItem(`${KIOSK_CACHE_PREFIX}${gymId}`)
    return raw ? (JSON.parse(raw) as KioskOfflineSnapshot) : null
  } catch {
    return null
  }
}

export async function refreshKioskSnapshotFromCloud(
  gymId: string,
): Promise<KioskOfflineSnapshot | null> {
  if (!supabase || !gymId) return null
  try {
    const { data, error } = await supabase.rpc('get_kiosk_offline_snapshot', {
      p_gym_id: gymId,
    })
    if (error || !data?.ok) return null
    const snapshot = data as KioskOfflineSnapshot
    saveKioskSnapshot(gymId, snapshot)
    return snapshot
  } catch {
    return null
  }
}

export async function sendHubFaceEnrollRequest(gymId: string, enrollment: any): Promise<boolean> {
  const hubUrl = getLocalHubUrl()
  if (!hubUrl || !gymId) return false
  try {
    const res = await fetchWithTimeout(`${hubUrl}/api/hub/kiosk/enroll-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId, enrollment }),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function sendHubFaceEnrollCancel(gymId: string): Promise<boolean> {
  const hubUrl = getLocalHubUrl()
  if (!hubUrl || !gymId) return false
  try {
    const res = await fetchWithTimeout(`${hubUrl}/api/hub/kiosk/enroll-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId }),
    })
    return res.ok
  } catch {
    return false
  }
}

function pickDailyPhrase(phrases: OfflineDailyPhrase[]) {
  const today = new Date().toISOString().slice(0, 10)
  const scheduled = phrases.find((p) => p.scheduled_date === today)
  if (scheduled) return { phrase: scheduled.phrase, author: scheduled.author, date: today }
  const rotating = phrases.filter((p) => !p.scheduled_date)
  if (rotating.length === 0) return null
  const days = Math.floor(
    (new Date(`${today}T00:00:00Z`).getTime() - new Date('2025-01-01T00:00:00Z').getTime()) /
      86_400_000,
  )
  const picked = rotating[((days % rotating.length) + rotating.length) % rotating.length]
  return picked ? { phrase: picked.phrase, author: picked.author, date: today } : null
}

function buildOfflineCheckInResult(
  client: OfflineKioskClient,
  phrases: OfflineDailyPhrase[],
  direction: 'ENTRADA' | 'SALIDA',
  method: string,
  confidence?: number,
) {
  const today = new Date().toISOString().slice(0, 10)
  const mem = client.membership
  let daysRemaining = 0
  let accessGranted = false
  let denialReason: string | null = null

  if (client.status !== 'ACTIVO') {
    denialReason = `Cliente en estado ${client.status}`
  } else if (!mem) {
    denialReason = 'Sin membresía registrada'
  } else {
    const endMs = new Date(`${mem.end_date}T23:59:59`).getTime()
    const nowMs = Date.now()
    daysRemaining = Math.ceil((endMs - nowMs) / 86_400_000)
    if (mem.status === 'ACTIVA' && mem.end_date >= today) {
      accessGranted = true
    } else {
      denialReason = `Membresía ${mem.status === 'ACTIVA' ? 'VENCIDA' : mem.status}`
    }
  }

  return {
    found: true,
    access_granted: accessGranted,
    direction,
    method: `${method} (OFFLINE)`,
    match_confidence: confidence,
    denial_reason: denialReason,
    checked_in_at: new Date().toISOString(),
    client: {
      id: client.id,
      access_code: client.access_code,
      document_id: client.document_id,
      first_name: client.first_name,
      last_name: client.last_name,
      phone: client.phone,
      email: client.email,
      status: client.status,
      registered_at: client.registered_at,
    },
    membership: mem
      ? {
          plan_name: mem.plan_name,
          plan_category: mem.plan_category,
          start_date: mem.start_date,
          end_date: mem.end_date,
          status: mem.status,
          days_remaining: Math.max(0, daysRemaining),
        }
      : null,
    daily_phrase: accessGranted ? pickDailyPhrase(phrases) : null,
  }
}

export function evaluateOfflineCodeCheckIn(
  snapshot: KioskOfflineSnapshot,
  rawCode: string,
  direction: 'ENTRADA' | 'SALIDA',
) {
  const clean = rawCode.trim().toUpperCase()
  const client = snapshot.clients.find(
    (c) =>
      String(c.access_code || '').toUpperCase() === clean ||
      String(c.document_id || '').toUpperCase() === clean,
  )
  if (!client) {
    return {
      found: false,
      access_granted: false,
      direction,
      denial_reason: 'Código no encontrado en la caché offline',
    }
  }
  return buildOfflineCheckInResult(client, snapshot.phrases, direction, 'CODIGO')
}

export function euclideanDistance(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length)
  let sum = 0
  for (let i = 0; i < len; i++) {
    const d = a[i] - b[i]
    sum += d * d
  }
  return Math.sqrt(sum)
}

export function evaluateOfflineFaceCheckIn(
  snapshot: KioskOfflineSnapshot,
  descriptor: number[],
  direction: 'ENTRADA' | 'SALIDA',
  threshold = 0.56,
) {
  let bestClient: OfflineKioskClient | null = null
  let bestDist = Number.POSITIVE_INFINITY

  for (const client of snapshot.clients) {
    if (!Array.isArray(client.face_descriptor) || client.face_descriptor.length !== 128) continue
    const dist = euclideanDistance(descriptor, client.face_descriptor)
    if (dist < bestDist) {
      bestDist = dist
      bestClient = client
    }
  }

  if (!bestClient || bestDist > threshold) {
    return {
      found: false,
      access_granted: false,
      direction,
      denial_reason: 'Rostro no reconocido en la caché offline',
    }
  }

  const confidence = Math.max(0, Math.min(100, Math.round((1 - bestDist) * 100)))
  return buildOfflineCheckInResult(bestClient, snapshot.phrases, direction, 'FACIAL', confidence)
}

// ==================== OFFLINE QUEUE & AUTO-SYNC TO SUPABASE ====================
function readBrowserQueue(gymId: string): OfflineQueueItem[] {
  if (typeof window === 'undefined' || !gymId) return []
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_QUEUE_PREFIX}${gymId}`)
    return raw ? (JSON.parse(raw) as OfflineQueueItem[]) : []
  } catch {
    return []
  }
}

function writeBrowserQueue(gymId: string, list: OfflineQueueItem[]) {
  if (typeof window === 'undefined' || !gymId) return
  try {
    window.localStorage.setItem(`${OFFLINE_QUEUE_PREFIX}${gymId}`, JSON.stringify(list))
  } catch {
    // ignore
  }
}

export function getOfflineQueueCount(gymId: string): number {
  return readBrowserQueue(gymId).length
}

export async function enqueueOfflineKioskEvent(
  gymId: string,
  entry: Omit<OfflineQueueItem, 'id' | 'gym_id' | 'created_at'>,
) {
  const item: OfflineQueueItem = {
    id:
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    gym_id: gymId,
    created_at: new Date().toISOString(),
    ...entry,
  }

  const current = readBrowserQueue(gymId)
  current.push(item)
  writeBrowserQueue(gymId, current)

  // Si es enrolamiento facial offline, actualizar también el snapshot local de inmediato
  if (item.type === 'FACE_ENROLL' && item.client_id && Array.isArray(item.descriptor)) {
    const snap = await loadKioskSnapshot(gymId)
    if (snap) {
      const target = snap.clients.find((c) => c.id === item.client_id)
      if (target) {
        target.face_descriptor = item.descriptor
        saveKioskSnapshot(gymId, snap)
      }
    }
  }

  const hubUrl = getLocalHubUrl()
  if (hubUrl) {
    fetchWithTimeout(`${hubUrl}/api/hub/kiosk/offline-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gymId, entry: item }),
    }).catch(() => {})
  }
}

export async function syncOfflineQueueToSupabase(gymId: string): Promise<{ synced: number }> {
  if (!supabase || !gymId || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synced: 0 }
  }

  const browserQueue = readBrowserQueue(gymId)
  const hubUrl = getLocalHubUrl()
  let hubQueue: OfflineQueueItem[] = []

  if (hubUrl) {
    try {
      const res = await fetchWithTimeout(
        `${hubUrl}/api/hub/kiosk/offline-queue?org=${encodeURIComponent(gymId)}`,
      )
      if (res.ok) {
        const json = await res.json()
        if (Array.isArray(json?.queue)) hubQueue = json.queue
      }
    } catch {
      // Hub unreachable
    }
  }

  // Deduplicar por id
  const combinedMap = new Map<string, OfflineQueueItem>()
  for (const item of [...browserQueue, ...hubQueue]) {
    combinedMap.set(item.id, item)
  }
  const combined = Array.from(combinedMap.values())
  if (combined.length === 0) return { synced: 0 }

  const ackedIds: string[] = []
  for (const item of combined) {
    try {
      if (item.type === 'CODE_CHECKIN' && item.access_code) {
        const { error } = await supabase.rpc('kiosk_check_in', {
          p_gym_id: gymId,
          p_access_code: item.access_code,
          p_direction: item.direction || 'ENTRADA',
        })
        if (!error) ackedIds.push(item.id)
      } else if (item.type === 'FACE_CHECKIN' && Array.isArray(item.descriptor)) {
        const { error } = await supabase.rpc('kiosk_face_check_in', {
          p_gym_id: gymId,
          p_descriptor: item.descriptor,
          p_direction: item.direction || 'ENTRADA',
        })
        if (!error) ackedIds.push(item.id)
      } else if (item.type === 'FACE_ENROLL' && item.request_id && Array.isArray(item.descriptor)) {
        const { error } = await supabase.rpc('complete_kiosk_face_enrollment', {
          p_request_id: item.request_id,
          p_descriptor: item.descriptor,
        })
        if (!error) ackedIds.push(item.id)
      }
    } catch {
      // Reintentar en la próxima sincronización
    }
  }

  if (ackedIds.length > 0) {
    const ackSet = new Set(ackedIds)
    writeBrowserQueue(
      gymId,
      browserQueue.filter((it) => !ackSet.has(it.id)),
    )
    if (hubUrl) {
      fetchWithTimeout(`${hubUrl}/api/hub/kiosk/offline-queue/ack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gymId, ids: ackedIds }),
      }).catch(() => {})
    }
  }

  return { synced: ackedIds.length }
}
