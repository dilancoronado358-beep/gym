/**
 * ENSING Fit — Hub Local LAN + Puente Biométrico (Node.js sin dependencias externas)
 *
 * Permite que el gimnasio opere SIN INTERNET dentro de su red Wi-Fi local (LAN):
 *  1. Control remoto en vivo Celular <-> TV (Temporizador) vía SSE/HTTP local (~5ms)
 *  2. Enrolamiento facial remoto PC <-> Tablet sin internet
 *  3. Caché local de clientes, vectores faciales 128D, membresías y frases diarias
 *  4. Cola de sincronización automática al regresar el internet
 *  5. Integración hardware biométrico (ZKTeco, Hikvision, RFID/QR y torniquetes)
 *
 * Ejecutar en la PC de recepción:
 *   node biometric-bridge/server.mjs
 */
import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STATE_FILE = path.join(__dirname, 'hub-state.json')
const DIST_DIR = path.resolve(__dirname, '..', 'dist')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
}

function tryServeStatic(pathname, res) {
  if (!fs.existsSync(DIST_DIR)) return false

  const safePath = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.(\/|\\|$))+/, '')
  let filePath = path.join(DIST_DIR, safePath === '/' || safePath === '\\' ? 'index.html' : safePath)

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html')
  }

  // SPA fallback para rutas de React Router (/temporizador, /pantalla-registro, /mi-rutina, etc.)
  if (!fs.existsSync(filePath)) {
    if (path.extname(safePath)) return false
    filePath = path.join(DIST_DIR, 'index.html')
    if (!fs.existsSync(filePath)) return false
  }

  const ext = path.extname(filePath).toLowerCase()
  const mime = MIME_TYPES[ext] || 'application/octet-stream'
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000',
  })
  fs.createReadStream(filePath).pipe(res)
  return true
}

const PORT = Number(process.env.PORT || 4545)
const SUPABASE_URL = process.env.SUPABASE_URL || ''
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const GYM_ID = process.env.GYM_ID || ''
const BRIDGE_API_KEY = process.env.BRIDGE_API_KEY || ''

// Estado persistente en disco por organización (gymId)
function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8')
      const parsed = JSON.parse(raw)
      return {
        timerConfigs: parsed.timerConfigs || {},
        kioskCaches: parsed.kioskCaches || {},
        offlineQueues: parsed.offlineQueues || {},
        pendingEnrollments: parsed.pendingEnrollments || {},
      }
    }
  } catch {
    // ignore corrupt state file
  }
  return {
    timerConfigs: {},
    kioskCaches: {},
    offlineQueues: {},
    pendingEnrollments: {},
  }
}

const state = loadState()

function saveState() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8')
  } catch {
    // ignore disk write error
  }
}

// Clientes SSE conectados por gymId: Map<string, Set<http.ServerResponse>>
const sseClients = new Map()

function broadcastToGym(gymId, eventName, payload) {
  if (!gymId) return 0
  const set = sseClients.get(gymId)
  if (!set || set.size === 0) return 0
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`
  let sent = 0
  for (const clientRes of set) {
    try {
      clientRes.write(frame)
      sent++
    } catch {
      set.delete(clientRes)
    }
  }
  return sent
}

function getLanIps() {
  const ips = []
  const nets = os.networkInterfaces()
  for (const iface of Object.values(nets)) {
    for (const addr of iface || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push(addr.address)
      }
    }
  }
  return ips
}

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex')
}

async function supabaseFetch(apiPath, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${apiPath}`, {
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(options.headers || {}),
    },
  })
  const text = await res.text()
  return { ok: res.ok, status: res.status, data: text ? JSON.parse(text) : null }
}

function sendJson(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Bridge-Key',
  })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req) {
  let raw = ''
  for await (const chunk of req) raw += chunk
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true })
  }

  const parsedUrl = new URL(req.url || '/', `http://localhost:${PORT}`)
  const pathname = parsedUrl.pathname
  const orgParam = parsedUrl.searchParams.get('org') || ''

  // ==================== HEALTH ====================
  if (req.method === 'GET' && pathname === '/health') {
    let connected = 0
    for (const set of sseClients.values()) connected += set.size
    let queued = 0
    for (const list of Object.values(state.offlineQueues)) queued += (list || []).length

    return sendJson(res, 200, {
      status: 'ok',
      service: 'ensing-fit-local-hub',
      lanIps: getLanIps(),
      port: PORT,
      connectedClients: connected,
      queuedEvents: queued,
      configuredHardwareBridge: Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && GYM_ID),
      timestamp: new Date().toISOString(),
    })
  }

  // ==================== SSE EVENT STREAM (TV + TABLET + PC) ====================
  if (req.method === 'GET' && pathname === '/events') {
    if (!orgParam) {
      return sendJson(res, 400, { error: 'Falta parámetro ?org=<gym_id>' })
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    })
    res.write(`event: connected\ndata: ${JSON.stringify({ gymId: orgParam, ts: Date.now() })}\n\n`)

    if (!sseClients.has(orgParam)) sseClients.set(orgParam, new Set())
    sseClients.get(orgParam).add(res)

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        clearInterval(keepAlive)
      }
    }, 20000)

    req.on('close', () => {
      clearInterval(keepAlive)
      const set = sseClients.get(orgParam)
      if (set) {
        set.delete(res)
        if (set.size === 0) sseClients.delete(orgParam)
      }
    })
    return
  }

  // ==================== TIMER LAN REMOTE & CONFIG ====================
  if (req.method === 'GET' && pathname === '/api/hub/timer/config') {
    const cfg = orgParam ? state.timerConfigs[orgParam] || null : null
    return sendJson(res, 200, { ok: true, config: cfg })
  }

  if (req.method === 'POST' && pathname === '/api/hub/timer/config') {
    const body = await readJsonBody(req)
    const gymId = String(body.gymId || '')
    if (!gymId || !body.config) return sendJson(res, 400, { error: 'gymId y config requeridos' })
    state.timerConfigs[gymId] = { ...body.config, updated_at: new Date().toISOString() }
    saveState()
    const delivered = broadcastToGym(gymId, 'timer_config', state.timerConfigs[gymId])
    return sendJson(res, 200, { ok: true, delivered })
  }

  if (req.method === 'POST' && pathname === '/api/hub/timer/command') {
    const body = await readJsonBody(req)
    const gymId = String(body.gymId || '')
    const command = String(body.command || '').toUpperCase()
    const commandId = Number(body.commandId || Date.now())
    if (!gymId || !command) return sendJson(res, 400, { error: 'gymId y command requeridos' })

    const delivered = broadcastToGym(gymId, 'timer_cmd', { command, commandId })
    return sendJson(res, 200, { ok: true, command, commandId, delivered })
  }

  // ==================== KIOSK OFFLINE CACHE (CLIENTES + ROSTROS + FRASES) ====================
  if (req.method === 'GET' && pathname === '/api/hub/kiosk/cache') {
    const cache = orgParam ? state.kioskCaches[orgParam] || null : null
    return sendJson(res, 200, { ok: true, cache })
  }

  if (req.method === 'POST' && pathname === '/api/hub/kiosk/cache') {
    const body = await readJsonBody(req)
    const gymId = String(body.gymId || '')
    if (!gymId || !body.cache) return sendJson(res, 400, { error: 'gymId y cache requeridos' })
    state.kioskCaches[gymId] = { ...body.cache, cached_at: new Date().toISOString() }
    saveState()
    return sendJson(res, 200, { ok: true })
  }

  // ==================== REMOTE FACIAL ENROLLMENT OVER LAN ====================
  if (req.method === 'POST' && pathname === '/api/hub/kiosk/enroll-request') {
    const body = await readJsonBody(req)
    const gymId = String(body.gymId || '')
    if (!gymId || !body.enrollment) {
      return sendJson(res, 400, { error: 'gymId y enrollment requeridos' })
    }
    state.pendingEnrollments[gymId] = body.enrollment
    saveState()
    const delivered = broadcastToGym(gymId, 'face_enroll_request', body.enrollment)
    return sendJson(res, 200, { ok: true, delivered })
  }

  if (req.method === 'POST' && pathname === '/api/hub/kiosk/enroll-cancel') {
    const body = await readJsonBody(req)
    const gymId = String(body.gymId || '')
    if (gymId) {
      delete state.pendingEnrollments[gymId]
      saveState()
      broadcastToGym(gymId, 'face_enroll_cancel', { gymId })
    }
    return sendJson(res, 200, { ok: true })
  }

  // ==================== OFFLINE QUEUE (ACCESOS + ROSTROS PENDIENTES DE SYNC) ====================
  if (req.method === 'POST' && pathname === '/api/hub/kiosk/offline-log') {
    const body = await readJsonBody(req)
    const gymId = String(body.gymId || '')
    if (!gymId || !body.entry) return sendJson(res, 400, { error: 'gymId y entry requeridos' })
    if (!state.offlineQueues[gymId]) state.offlineQueues[gymId] = []
    const item = {
      id: body.entry.id || crypto.randomUUID(),
      created_at: new Date().toISOString(),
      ...body.entry,
    }
    state.offlineQueues[gymId].push(item)

    // Si es un enrolamiento facial offline, actualizar también el vector en caché local al instante
    if (item.type === 'FACE_ENROLL' && item.client_id && Array.isArray(item.descriptor)) {
      const cache = state.kioskCaches[gymId]
      if (cache && Array.isArray(cache.clients)) {
        const target = cache.clients.find((c) => c.id === item.client_id)
        if (target) target.face_descriptor = item.descriptor
      }
      delete state.pendingEnrollments[gymId]
      broadcastToGym(gymId, 'face_enroll_done', { client_id: item.client_id })
    }

    saveState()
    broadcastToGym(gymId, 'access_event', item)
    return sendJson(res, 200, { ok: true, id: item.id, queueSize: state.offlineQueues[gymId].length })
  }

  if (req.method === 'GET' && pathname === '/api/hub/kiosk/offline-queue') {
    const queue = orgParam ? state.offlineQueues[orgParam] || [] : []
    return sendJson(res, 200, { ok: true, queue })
  }

  if (req.method === 'POST' && pathname === '/api/hub/kiosk/offline-queue/ack') {
    const body = await readJsonBody(req)
    const gymId = String(body.gymId || '')
    const ids = new Set(Array.isArray(body.ids) ? body.ids : [])
    if (gymId && state.offlineQueues[gymId]) {
      state.offlineQueues[gymId] = state.offlineQueues[gymId].filter((it) => !ids.has(it.id))
      saveState()
    }
    return sendJson(res, 200, { ok: true })
  }

  // ==================== HARDWARE BIOMETRIC BRIDGE (EXISTENTE) ====================
  if (req.method === 'POST' && pathname === '/api/v1/verify-access') {
    if (BRIDGE_API_KEY && req.headers['x-bridge-key'] !== BRIDGE_API_KEY) {
      return sendJson(res, 401, { granted: false, reason: 'API Key inválida' })
    }

    const body = await readJsonBody(req)
    const {
      token,
      external_user_id,
      device_id = null,
      direction = 'ENTRADA',
      method = 'HUELLA',
    } = body

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !GYM_ID) {
      return sendJson(res, 500, { granted: false, reason: 'Bridge no configurado (.env)' })
    }

    const filter = external_user_id
      ? `external_device_user_id=eq.${encodeURIComponent(external_user_id)}`
      : `protected_token_hash=eq.${sha256(token || '')}`

    const credRes = await supabaseFetch(
      `biometric_credentials?gym_id=eq.${GYM_ID}&active=eq.true&${filter}&select=client_id`,
    )
    const clientId = credRes.data?.[0]?.client_id ?? null

    if (!clientId) {
      await supabaseFetch('access_logs', {
        method: 'POST',
        body: JSON.stringify({
          gym_id: GYM_ID,
          device_id,
          direction,
          method,
          access_granted: false,
          denial_reason: 'Credencial no registrada',
        }),
      })
      return sendJson(res, 200, { granted: false, open_relay: false, reason: 'No registrado' })
    }

    const today = new Date().toISOString().slice(0, 10)
    const memRes = await supabaseFetch(
      `memberships?gym_id=eq.${GYM_ID}&client_id=eq.${clientId}&status=eq.ACTIVA&end_date=gte.${today}&select=id&limit=1`,
    )
    const membershipId = memRes.data?.[0]?.id ?? null
    const granted = Boolean(membershipId)

    await supabaseFetch('access_logs', {
      method: 'POST',
      body: JSON.stringify({
        gym_id: GYM_ID,
        client_id: clientId,
        device_id,
        membership_id: membershipId,
        direction,
        method,
        access_granted: granted,
        denial_reason: granted ? null : 'Membresía vencida o inactiva',
      }),
    })

    return sendJson(res, 200, {
      granted,
      open_relay: granted,
      client_id: clientId,
      membership_id: membershipId,
      reason: granted ? 'Acceso autorizado' : 'Membresía vencida',
    })
  }

  // ==================== SERVIR APLICACIÓN WEB OFFLINE (dist/) ====================
  if (req.method === 'GET' && !pathname.startsWith('/api/')) {
    if (tryServeStatic(pathname, res)) return
  }

  return sendJson(res, 404, { error: 'Ruta no encontrada' })
})

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLanIps()
  const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'))
  console.log(`\n=============================================================`)
  console.log(`  ENSING Fit — Hub Local Offline Activo (Puerto ${PORT})`)
  console.log(`=============================================================`)
  console.log(`  En esta PC:   http://localhost:${PORT}`)
  for (const ip of ips) {
    console.log(`  En tu Wi-Fi:  http://${ip}:${PORT}`)
    console.log(`    -> TV:      http://${ip}:${PORT}/temporizador`)
    console.log(`    -> Tablet:  http://${ip}:${PORT}/pantalla-registro`)
  }
  console.log(`  App Offline:  ${hasDist ? 'LISTA (dist/ encontrada)' : 'Falta compilar (ejecuta npm run build)'}`)
  console.log(`=============================================================\n`)
})
