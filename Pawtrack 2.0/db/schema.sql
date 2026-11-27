-- Estructura de la base de datos de Pawtrack.
-- Es seguro ejecutarla varias veces: solo crea lo que no exista.

CREATE TABLE IF NOT EXISTS usuarios (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(120) NOT NULL,
    correo VARCHAR(160) NOT NULL UNIQUE,
    contrasena TEXT NOT NULL,
    fecha_registro TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS perros (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    nombre VARCHAR(80) NOT NULL,
    raza VARCHAR(80),
    edad INTEGER,
    peso NUMERIC(6,2),
    fecha_registro TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dispositivos (
    id SERIAL PRIMARY KEY,
    perro_id INTEGER REFERENCES perros(id) ON DELETE SET NULL,
    codigo VARCHAR(50) NOT NULL UNIQUE,
    bateria INTEGER,
    ultima_conexion TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS mediciones (
    id SERIAL PRIMARY KEY,
    dispositivo_id INTEGER NOT NULL REFERENCES dispositivos(id) ON DELETE CASCADE,
    temperatura NUMERIC(5,2),
    pulso INTEGER,
    actividad VARCHAR(40),
    fecha_hora TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ubicaciones (
    id SERIAL PRIMARY KEY,
    dispositivo_id INTEGER NOT NULL REFERENCES dispositivos(id) ON DELETE CASCADE,
    latitud NUMERIC(10,7) NOT NULL,
    longitud NUMERIC(10,7) NOT NULL,
    fecha_hora TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS alertas (
    id SERIAL PRIMARY KEY,
    perro_id INTEGER NOT NULL REFERENCES perros(id) ON DELETE CASCADE,
    tipo VARCHAR(60) NOT NULL,
    descripcion TEXT,
    fecha_hora TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atendida BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_perros_usuario ON perros(usuario_id);
CREATE INDEX IF NOT EXISTS idx_dispositivos_perro ON dispositivos(perro_id);
CREATE INDEX IF NOT EXISTS idx_mediciones_disp_fecha ON mediciones(dispositivo_id, fecha_hora DESC);
CREATE INDEX IF NOT EXISTS idx_ubicaciones_disp_fecha ON ubicaciones(dispositivo_id, fecha_hora DESC);
CREATE INDEX IF NOT EXISTS idx_alertas_perro ON alertas(perro_id, atendida);
