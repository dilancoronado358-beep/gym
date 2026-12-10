/**
 * ENSING Fit — Servicio Puente Local Biométrico (Node.js)
 * Arquitectura real de integración mediante HTTP/Webhook para hardware biométrico
 * (ZKTeco ADMS/Push, Hikvision ISAPI, lectores RFID/QR y relés de torniquetes).
 *
 * Variables de entorno requeridas:
 *   PORT=4545
 *   SUPABASE_URL=https://tu-proyecto.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY=tu-service-role-key
 *   GYM_ID=uuid-del-gimnasio
 *   BRIDGE_API_KEY=clave-compartida-local
 */
import http from 'node:http'
import crypto from 'node:crypto'

const PORT = Number(process.env.PORT || 4545)
const SUPABASE_URL = process.env.SUPABASE_URL || ''
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const GYM_ID = process.env.GYM_ID || ''
const BRIDGE_API_KEY = process.env.BRIDGE_API_KEY || ''

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex')
}

async function supabaseFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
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
    'Access-Control-Allow-Headers': 'Content-Type, X-Bridge-Key',
  })
  res.end(JSON.stringify(body))
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true })
  }

  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(res, 200, {
      status: 'ok',
      service: 'ensing-fit-biometric-bridge',
      configured: Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && GYM_ID),
      timestamp: new Date().toISOString(),
    })
  }

  if (req.method === 'POST' && req.url === '/api/v1/verify-access') {
    if (BRIDGE_API_KEY && req.headers['x-bridge-key'] !== BRIDGE_API_KEY) {
      return sendJson(res, 401, { granted: false, reason: 'API Key inválida' })
    }

    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw || '{}')
    const { token, external_user_id, device_id = null, direction = 'ENTRADA', method = 'HUELLA' } = body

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
      reason: granted ? 'OK' : 'Membresía vencida o inactiva',
    })
  }

  return sendJson(res, 404, { error: 'Ruta no encontrada' })
})

server.listen(PORT, () => {
  console.log(`[ENSING Fit Biometric Bridge] Escuchando en http://localhost:${PORT}`)
})
