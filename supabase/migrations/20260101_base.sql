-- ============================================================
-- Tablas base que se crearon a mano en el proyecto original.
-- Sirve para levantar una base de datos nueva (por ejemplo, la de
-- pruebas). En la base real no cambia nada: todo es IF NOT EXISTS.
-- ============================================================

CREATE TABLE IF NOT EXISTS subscribers (
  id          UUID        DEFAULT gen_random_uuid() PRIMARY KEY,
  email       TEXT        UNIQUE NOT NULL,
  notified    BOOLEAN     DEFAULT FALSE,
  confirmado  BOOLEAN     DEFAULT FALSE,
  token       TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS citas (
  id          UUID        DEFAULT gen_random_uuid() PRIMARY KEY,
  nombre      TEXT        NOT NULL,
  email       TEXT        NOT NULL,
  telefono    TEXT,
  fecha       DATE        NOT NULL,
  hora        TEXT        NOT NULL,
  vehiculo    TEXT        NOT NULL,
  motivo      TEXT        NOT NULL,
  resumen     TEXT,
  estado      TEXT        DEFAULT 'pendiente',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- La web escribe y lee con service_role; nadie más entra.
ALTER TABLE subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE citas       ENABLE ROW LEVEL SECURITY;
