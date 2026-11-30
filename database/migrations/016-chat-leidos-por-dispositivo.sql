-- Hasta dónde leyó cada dispositivo: leer el chat en el teléfono no apaga el aviso de mensajes nuevos en la
-- computadora del proyector (aunque sea la misma cuenta).
CREATE TABLE IF NOT EXISTS group_chat_device_reads (
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id VARCHAR(40) NOT NULL,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id, device_id)
);
