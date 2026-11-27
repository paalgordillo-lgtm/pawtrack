# 🐾 Pawtrack

Sistema web para monitorear perros con un collar ESP32: temperatura, pulso cardíaco,
batería, ubicación GPS y gráficas diarias.

## Ejecutar en tu computadora

1. Instala Node.js 18+ y PostgreSQL.
2. Crea la base de datos `pawtrack`.
3. Copia `.env.example` como `.env` y pon tu contraseña de Postgres.
4. `npm install`
5. `npm start` → abre http://localhost:3000

Las tablas se crean solas al iniciar (archivo `db/schema.sql`).

## Variables de entorno

| Variable | Para qué sirve |
|---|---|
| `DATABASE_URL` | Conexión completa a Postgres (en Railway: `${{Postgres.DATABASE_URL}}`) |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME`, `DB_PASSWORD` | Conexión local si no usas `DATABASE_URL` |
| `DEVICE_API_KEY` | (Opcional) Clave que debe enviar el ESP32 en `X-Device-Key` |
| `PGSSL` | (Opcional) `true` para forzar SSL con la base de datos |
| `INIT_DB` | (Opcional) `false` para no crear las tablas al iniciar |

## Vincular un collar a un perro

Registra primero al perro en la página y luego ejecuta en la base de datos:

```sql
INSERT INTO dispositivos (perro_id, codigo) VALUES (1, 'PT-001');
```

El `codigo` debe ser igual a `codigoCollar` en `ESP32/pawtrack_esp32.ino`.
