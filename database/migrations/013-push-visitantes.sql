-- Notificaciones push para visitantes de la página pública (sin cuenta): el dispositivo queda sin usuario
-- hasta que alguien ingresa al sistema desde ese navegador, y ahí se asocia a su usuario.
ALTER TABLE push_subscriptions ALTER COLUMN user_id DROP NOT NULL;
