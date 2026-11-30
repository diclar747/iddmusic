-- Chat interno de cada grupo (músicos y quien proyecta). Cada grupo tiene su chat desde que existe.
CREATE TABLE IF NOT EXISTS group_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  kind VARCHAR(12) NOT NULL DEFAULT 'text',          -- text | image | song
  body TEXT NOT NULL DEFAULT '',
  meta JSONB NOT NULL DEFAULT '{}',                  -- image: {file}; song: {id, title, author, key}
  reply_to UUID REFERENCES group_messages(id) ON DELETE SET NULL,
  reactions JSONB NOT NULL DEFAULT '{}',             -- {"👍": [user_id, ...]}
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS group_messages_group_time ON group_messages(group_id, created_at DESC);

-- Hasta dónde leyó cada integrante (mensajes sin leer) y si silenció las notificaciones del grupo.
CREATE TABLE IF NOT EXISTS group_chat_reads (
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  muted BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (group_id, user_id)
);

-- Fotos compartidas en el chat (se guardan en storage/uploads, que el panel conserva entre despliegues).
CREATE TABLE IF NOT EXISTS group_chat_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  storage_name TEXT NOT NULL,
  original_name TEXT NOT NULL DEFAULT 'foto',
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
