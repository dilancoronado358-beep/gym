# ENSING Fit — Puente Local Biométrico

Servicio local en Node.js (sin dependencias externas) para conectar lectores de huella, reconocimiento facial, RFID, QR y torniquetes (ZKTeco ADMS/Push, Hikvision ISAPI, lectores serial/HTTP) directamente contra Supabase PostgreSQL.

## Ejecución
```bash
SUPABASE_URL=https://tu-proyecto.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=tu-service-role-key \
GYM_ID=uuid-del-gimnasio \
BRIDGE_API_KEY=mi-clave-local \
node server.mjs
```

## Endpoints
- `GET /health` — Verifica estado del puente local desde el ERP.
- `POST /api/v1/verify-access` — Recibe `{ token | external_user_id, device_id, direction, method }`, valida la membresía activa en PostgreSQL, registra el evento en `access_logs` y responde `{ granted, open_relay }`.
