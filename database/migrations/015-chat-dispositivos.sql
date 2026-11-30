-- Chat por dispositivo: una misma cuenta suele usarse en la computadora del proyector y en un teléfono.
-- Lo que se escribe en uno cuenta como nuevo (y avisa) en los otros, aunque sea la misma persona.
ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS device_id VARCHAR(40);
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS device_id VARCHAR(40);
CREATE INDEX IF NOT EXISTS push_subscriptions_device ON push_subscriptions(device_id);
