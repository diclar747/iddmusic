-- Gestión de notificaciones push desde el Panel de SION: campañas, envíos por dispositivo y confirmación de entrega.
CREATE TABLE IF NOT EXISTS push_campaigns (
  id BIGSERIAL PRIMARY KEY,
  kind VARCHAR(20) NOT NULL DEFAULT 'campaign' CHECK (kind IN ('campaign','daily','test')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '/#/',
  audience JSONB NOT NULL DEFAULT '{"type":"all"}',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  scheduled_at TIMESTAMPTZ,          -- programada para más tarde (null = enviar ya)
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS push_campaigns_created ON push_campaigns(created_at DESC);

-- Un registro por dispositivo: enviado / falló / mostrado (el teléfono confirmó que lo mostró) / abierto (lo tocaron).
CREATE TABLE IF NOT EXISTS push_deliveries (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES push_campaigns(id) ON DELETE CASCADE,
  subscription_id BIGINT REFERENCES push_subscriptions(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  token TEXT NOT NULL UNIQUE,
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','shown','clicked')),
  error TEXT,
  sent_at TIMESTAMPTZ,
  shown_at TIMESTAMPTZ,
  clicked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS push_deliveries_campaign ON push_deliveries(campaign_id);
CREATE INDEX IF NOT EXISTS push_deliveries_sub ON push_deliveries(subscription_id);

ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS device TEXT;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS last_shown_at TIMESTAMPTZ;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS last_error TEXT;
