require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(cors());

// --- CONFIGURACIÓN DE ARCHIVOS ESTÁTICOS Y RUTA RAÍZ ---
app.use(express.static(path.join(__dirname, 'HTML')));
app.use('/CSS', express.static(path.join(__dirname, 'CSS')));
app.use('/JAVASCRIPT', express.static(path.join(__dirname, 'JAVASCRIPT')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'HTML', 'index.html'));
});

// --- CONFIGURACIÓN DE POSTGRESQL ---
// En Railway se usa DATABASE_URL (referencia a la base de datos Postgres del proyecto).
// En tu computadora se usan las variables DB_* del archivo .env (ver .env.example).
// SSL solo se activa si lo pides (PGSSL=true) o si la URL trae sslmode=require.
const usarSSL = process.env.PGSSL === 'true' ||
    /sslmode=require/.test(process.env.DATABASE_URL || '');

const pool = process.env.DATABASE_URL
    ? new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: usarSSL ? { rejectUnauthorized: false } : false
    })
    : new Pool({
        user: process.env.DB_USER || 'postgres',
        host: process.env.DB_HOST || 'localhost',
        database: process.env.DB_NAME || 'pawtrack',
        password: process.env.DB_PASSWORD,
        port: parseInt(process.env.DB_PORT, 10) || 5432,
        ssl: usarSSL ? { rejectUnauthorized: false } : false
    });

// Crea las tablas si todavía no existen (db/schema.sql es seguro de ejecutar muchas veces).
// Para desactivarlo define INIT_DB=false.
async function inicializarBaseDeDatos() {
    if (process.env.INIT_DB === 'false') return;
    try {
        const sql = fs.readFileSync(path.join(__dirname, 'db', 'schema.sql'), 'utf8');
        await pool.query(sql);
        console.log('✅ Base de datos lista (tablas verificadas)');
    } catch (error) {
        console.error('❌ No se pudo preparar la base de datos:', error.message);
    }
}

// Clave opcional para que SOLO tu ESP32 pueda enviar telemetría.
// Si defines DEVICE_API_KEY, el ESP32 debe mandarla en el encabezado X-Device-Key.
function validarClaveDispositivo(req, res, next) {
    const clave = process.env.DEVICE_API_KEY;
    if (!clave) return next();
    if (req.get('X-Device-Key') !== clave) {
        return res.status(401).json({ success: false, message: 'Clave de dispositivo inválida' });
    }
    next();
}

// Ruta de salud (Railway la puede usar para saber si el servicio está vivo)
app.get('/health', (req, res) => res.json({ ok: true }));

// Segundos sin recibir datos para considerar el dispositivo como DESCONECTADO.
// El ESP32 envía cada 30 s, por eso se tolera hasta 90 s (3 envíos perdidos).
const SEGUNDOS_TIMEOUT_DISPOSITIVO = 90;

// --- AUTENTICACIÓN: REGISTRO ---
app.post('/api/registro', async (req, res) => {
    const { nombre, correo, contraseña } = req.body;
    try {
        const hashedPass = await bcrypt.hash(contraseña, 10);
        const query = `INSERT INTO usuarios (nombre, correo, contrasena, fecha_registro) VALUES ($1, $2, $3, NOW()) RETURNING id, nombre, correo;`;
        const nuevoUsuario = await pool.query(query, [nombre, correo, hashedPass]);
        res.json({ success: true, usuario: nuevoUsuario.rows[0] });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// --- AUTENTICACIÓN: LOGIN ---
app.post('/api/login', async (req, res) => {
    const { correo, contraseña } = req.body;
    try {
        const result = await pool.query('SELECT * FROM usuarios WHERE correo = $1', [correo]);
        if (result.rows.length === 0) {
            return res.status(401).json({ success: false, message: 'Usuario no encontrado' });
        }

        const usuario = result.rows[0];
        const match = await bcrypt.compare(contraseña, usuario.contrasena);
        if (!match) {
            return res.status(401).json({ success: false, message: 'Contraseña incorrecta' });
        }

        res.json({
            success: true,
            usuario: { id: usuario.id, nombre: usuario.nombre, correo: usuario.correo }
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// --- GESTIÓN DE PERROS ---
// Devuelve cada perro junto con los datos de SU dispositivo (código, batería y conexión),
// para que la tabla muestre la batería correspondiente a cada collar.
app.get('/api/perros/:usuario_id', async (req, res) => {
    try {
        const { usuario_id } = req.params;
        const perros = await pool.query(
            `SELECT p.*,
                    d.id AS dispositivo_id,
                    d.codigo AS dispositivo_codigo,
                    d.bateria AS dispositivo_bateria,
                    CASE
                        WHEN d.ultima_conexion IS NULL THEN false
                        ELSE EXTRACT(EPOCH FROM (NOW() - d.ultima_conexion::timestamptz)) <= $2
                    END AS dispositivo_conectado
             FROM perros p
             LEFT JOIN LATERAL (
                SELECT * FROM dispositivos WHERE perro_id = p.id ORDER BY id ASC LIMIT 1
             ) d ON true
             WHERE p.usuario_id = $1
             ORDER BY p.id ASC`,
            [usuario_id, SEGUNDOS_TIMEOUT_DISPOSITIVO]
        );
        res.json(perros.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Registra al perro y crea AUTOMÁTICAMENTE su collar (dispositivo), para que no quede "Sin collar".
// El código del collar es único por perro, basado en su ID: PAW-001, PAW-002, PAW-003...
// Todo ocurre en una transacción: si falla el collar, tampoco se guarda el perro.
app.post('/api/perros', async (req, res) => {
    const { usuario_id, nombre, raza, edad, peso } = req.body;

    if (!usuario_id || !nombre) {
        return res.status(400).json({ success: false, error: 'Faltan datos: usuario_id y nombre son obligatorios' });
    }

    let cliente;
    try {
        cliente = await pool.connect();
        await cliente.query('BEGIN');

        const nuevoPerro = await cliente.query(
            `INSERT INTO perros (usuario_id, nombre, raza, edad, peso, fecha_registro) VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING *;`,
            [usuario_id, nombre, raza, edad, peso]
        );
        const perro = nuevoPerro.rows[0];

        // Crear el collar en automático (batería inicial 100%; el ESP32 la actualiza al conectarse)
        const codigo = `PAW-${String(perro.id).padStart(3, '0')}`;
        const nuevoCollar = await cliente.query(
            `INSERT INTO dispositivos (perro_id, codigo, bateria) VALUES ($1, $2, 100) RETURNING id, codigo, bateria;`,
            [perro.id, codigo]
        );

        await cliente.query('COMMIT');
        res.json({ success: true, perro, dispositivo: nuevoCollar.rows[0] });
    } catch (error) {
        if (cliente) {
            try { await cliente.query('ROLLBACK'); } catch (e) { /* sin transacción activa */ }
        }
        console.error('Error al registrar perro:', error);
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (cliente) cliente.release();
    }
});

// --- EDITAR PERRO ---
app.put('/api/perros/:id', async (req, res) => {
    const { nombre, raza, edad, peso } = req.body;
    try {
        const result = await pool.query(
            'UPDATE perros SET nombre=$1, raza=$2, edad=$3, peso=$4 WHERE id=$5 RETURNING *',
            [nombre, raza, edad, peso, req.params.id]
        );
        if (result.rows.length === 0) return res.status(404).json({ success: false });
        res.json({ success: true, perro: result.rows[0] });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// --- ELIMINAR PERRO + TODO LO SUYO ---
app.delete('/api/perros/:id', async (req, res) => {
    const perroId = req.params.id;
    let cliente;
    try {
        cliente = await pool.connect();
        await cliente.query('BEGIN');
        // Borra primero alertas, mediciones y ubicaciones de sus collares
        await cliente.query(`DELETE FROM alertas WHERE perro_id = $1`, [perroId]);
        await cliente.query(`DELETE FROM ubicaciones WHERE dispositivo_id IN (SELECT id FROM dispositivos WHERE perro_id = $1)`, [perroId]);
        await cliente.query(`DELETE FROM mediciones WHERE dispositivo_id IN (SELECT id FROM dispositivos WHERE perro_id = $1)`, [perroId]);
        await cliente.query(`DELETE FROM dispositivos WHERE perro_id = $1`, [perroId]);
        await cliente.query(`DELETE FROM perros WHERE id = $1`, [perroId]);
        await cliente.query('COMMIT');
        res.json({ success: true });
    } catch (error) {
        if (cliente) { try { await cliente.query('ROLLBACK'); } catch(e){} }
        console.error(error);
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (cliente) cliente.release();
    }
});
// --- DISPOSITIVOS, HISTORIAL Y UBICACIONES ---

// Dispositivo del perro + estado de conexión calculado por el servidor
app.get('/api/dispositivo/:perro_id', async (req, res) => {
    try {
        const { perro_id } = req.params;
        const disp = await pool.query(
            `SELECT d.*,
                    CASE
                        WHEN d.ultima_conexion IS NULL THEN NULL
                        ELSE EXTRACT(EPOCH FROM (NOW() - d.ultima_conexion::timestamptz))
                    END AS segundos_sin_conexion
             FROM dispositivos d
             WHERE d.perro_id = $1
             ORDER BY d.id ASC
             LIMIT 1`,
            [perro_id]
        );

        if (disp.rows.length === 0) return res.json({});

        const fila = disp.rows[0];
        const segundos = fila.segundos_sin_conexion === null ? null : parseFloat(fila.segundos_sin_conexion);
        fila.segundos_sin_conexion = segundos;
        fila.conectado = segundos !== null && segundos <= SEGUNDOS_TIMEOUT_DISPOSITIVO;
        res.json(fila);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Últimas 15 mediciones (tabla de registros)
app.get('/api/historial-mediciones/:dispositivo_id', async (req, res) => {
    try {
        const { dispositivo_id } = req.params;
        const meds = await pool.query('SELECT * FROM mediciones WHERE dispositivo_id = $1 ORDER BY fecha_hora DESC LIMIT 15', [dispositivo_id]);
        res.json(meds.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Mediciones de UN DÍA (para las gráficas de temperatura y pulso).
// El navegador manda el inicio y el fin del día en su hora local (ISO),
// así cada día se corta correctamente según la zona horaria del usuario.
app.get('/api/mediciones-dia/:dispositivo_id', async (req, res) => {
    try {
        const { dispositivo_id } = req.params;
        const { inicio, fin } = req.query;

        const dInicio = new Date(inicio);
        const dFin = new Date(fin);
        if (isNaN(dInicio.getTime()) || isNaN(dFin.getTime())) {
            return res.status(400).json({ error: 'Parámetros inicio y fin inválidos (formato ISO)' });
        }

        const meds = await pool.query(
            `SELECT temperatura, pulso, actividad, fecha_hora
             FROM mediciones
             WHERE dispositivo_id = $1
               AND fecha_hora::timestamptz >= $2::timestamptz
               AND fecha_hora::timestamptz <  $3::timestamptz
             ORDER BY fecha_hora ASC
             LIMIT 5000`,
            [dispositivo_id, dInicio.toISOString(), dFin.toISOString()]
        );
        res.json(meds.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
    }
});

// Resumen por día (promedio, mínimo y máximo) de los últimos N días.
// offset = minutos de diferencia con UTC del navegador (new Date().getTimezoneOffset()).
// Los pulsos en 0 (sensor sin lectura) no se toman en cuenta.
app.get('/api/resumen-diario/:dispositivo_id', async (req, res) => {
    try {
        const { dispositivo_id } = req.params;
        const dias = Math.min(Math.max(parseInt(req.query.dias, 10) || 7, 1), 60);
        const offset = parseInt(req.query.offset, 10) || 0;

        const resumen = await pool.query(
            `SELECT
                to_char(date_trunc('day', (fecha_hora::timestamptz AT TIME ZONE 'UTC') - ($2::int * INTERVAL '1 minute')), 'YYYY-MM-DD') AS dia,
                ROUND(AVG(temperatura)::numeric, 2) AS temp_prom,
                MIN(temperatura) AS temp_min,
                MAX(temperatura) AS temp_max,
                ROUND(AVG(NULLIF(pulso, 0))::numeric, 0) AS pulso_prom,
                MIN(NULLIF(pulso, 0)) AS pulso_min,
                MAX(NULLIF(pulso, 0)) AS pulso_max,
                COUNT(*)::int AS total
             FROM mediciones
             WHERE dispositivo_id = $1
               AND fecha_hora::timestamptz >= NOW() - ($3::int * INTERVAL '1 day')
             GROUP BY 1
             ORDER BY 1 ASC`,
            [dispositivo_id, offset, dias + 1]
        );
        res.json(resumen.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/ubicacion/:dispositivo_id', async (req, res) => {
    try {
        const { dispositivo_id } = req.params;
        const ub = await pool.query('SELECT * FROM ubicaciones WHERE dispositivo_id = $1 ORDER BY fecha_hora DESC LIMIT 1', [dispositivo_id]);
        res.json(ub.rows[0] || {});
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/alertas/:perro_id', async (req, res) => {
    try {
        const { perro_id } = req.params;
        const alertas = await pool.query('SELECT * FROM alertas WHERE perro_id = $1 AND atendida = false ORDER BY fecha_hora DESC', [perro_id]);
        res.json(alertas.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// --- ENDPOINT UNIVERSAL DE TELEMETRÍA (PARA ESP32-S3) ---
app.post('/api/telemetria', validarClaveDispositivo, async (req, res) => {
    const codigo_dispositivo = req.body.codigo_dispositivo || req.body.codigo;
const temperatura = req.body.temperatura ?? req.body.temp ?? req.body.temperatura_c;
const pulso = req.body.pulso ?? req.body.ritmo_cardiaco ?? req.body.ritmo_cardia ?? req.body.heart_rate ?? 0;
const actividad = req.body.actividad || req.body.pasos || req.body.actividad_fisica || 'Activo';
const { latitud, longitud, bateria } = req.body;

    try {
        const dispQuery = await pool.query('SELECT id, perro_id FROM dispositivos WHERE codigo = $1', [codigo_dispositivo]);
        if (dispQuery.rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Dispositivo no registrado en la base de datos' });
        }

        const dispositivo_id = dispQuery.rows[0].id;
        const perro_id = dispQuery.rows[0].perro_id;

        // Cada envío marca el dispositivo como conectado; la batería se guarda si viene en el JSON
        if (bateria !== undefined && bateria !== null) {
            const nivel = Math.max(0, Math.min(100, Math.round(Number(bateria))));
            await pool.query('UPDATE dispositivos SET bateria = $1, ultima_conexion = NOW() WHERE id = $2', [nivel, dispositivo_id]);
        } else {
            await pool.query('UPDATE dispositivos SET ultima_conexion = NOW() WHERE id = $1', [dispositivo_id]);
        }

        if (temperatura !== undefined && pulso !== undefined) {
            await pool.query(
                `INSERT INTO mediciones (dispositivo_id, temperatura, pulso, actividad, fecha_hora) VALUES ($1, $2, $3, $4, NOW())`,
                [dispositivo_id, temperatura, pulso, actividad || 'Activo']
            );

            if (temperatura > 39.5) {
                await pool.query(
                    `INSERT INTO alertas (perro_id, tipo, descripcion, fecha_hora, atendida) VALUES ($1, $2, $3, NOW(), false)`,
                    [perro_id, 'Temperatura Alta', `Se detectó fiebre: ${temperatura} °C`]
                );
            }
        }

        if (latitud !== undefined && longitud !== undefined) {
            await pool.query(
                `INSERT INTO ubicaciones (dispositivo_id, latitud, longitud, fecha_hora) VALUES ($1, $2, $3, NOW())`,
                [dispositivo_id, latitud, longitud]
            );
        }

        res.json({ success: true, message: 'Datos procesados y almacenados correctamente' });
    } catch (error) {
        console.error('Error al guardar telemetría:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// --- INICIO DEL SERVIDOR ---
// En local arranca con "node server.js"; en Railway lo arranca "npm start".
const PORT = process.env.PORT || 3000;
if (require.main === module) {
    inicializarBaseDeDatos().finally(() => {
        app.listen(PORT, () => {
            console.log(`🚀 Servidor ejecutándose en el puerto ${PORT}`);
        });
    });
}

module.exports = app;
