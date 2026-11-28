// Notificaciones push: suscripción de cada usuario, confirmación de entrega y gestión completa para el Panel de SION.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import db from '../db.js';
import { auth, allow } from '../middleware/auth.js';
import { bad, clean, HttpError } from '../lib/http.js';
import { getPublicKey, versesFor, sendDaily, createCampaign, ackDelivery, audienceSubs, deviceLabel, localNow, TZ, HOUR } from '../lib/push.js';

const r = Router();

/** Clave pública para que el navegador se suscriba. */
r.get('/key', (_req, res) => res.json({ key: getPublicKey() }));

/** El teléfono confirma que mostró la notificación (o que la tocaron). Sin sesión: se identifica con el código del envío. */
r.post('/ack', rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: false, legacyHeaders: false }), async (req, res) => {
  const t = String(req.body?.t || '');
  if (/^[\w-]{10,40}$/.test(t)) await ackDelivery(t, req.body?.ev);
  res.json({ ok: true });
});

const okEndpoint = e => /^https:\/\/[^\s]{10,}$/.test(e) && e.length < 1000;
const readSub = body => {
  const s = body?.subscription || {};
  const endpoint = String(s.endpoint || ''), p256dh = String(s.keys?.p256dh || ''), authKey = String(s.keys?.auth || '');
  if (!okEndpoint(endpoint) || !p256dh || !authKey || p256dh.length > 200 || authKey.length > 100) throw bad('Suscripción inválida');
  return { endpoint, p256dh, authKey };
};

/** Visitante de la página pública (sin cuenta): recibe el versículo del día y las campañas para todos.
 *  Si ese dispositivo ya era de un usuario, sigue siendo de ese usuario. */
const publicLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: false, legacyHeaders: false, message: { error: 'Demasiados intentos. Probá más tarde.' } });
r.post('/public/subscribe', publicLimit, async (req, res) => {
  const { endpoint, p256dh, authKey } = readSub(req.body);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const q = await db.query(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, user_agent, device) VALUES(NULL,$1,$2,$3,$4,$5)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth, user_agent=EXCLUDED.user_agent, device=EXCLUDED.device, failures=0, last_error=NULL
    RETURNING (xmax = 0) AS created`, [endpoint, p256dh, authKey, ua, deviceLabel(ua)]);
  if (q.rows[0]?.created) console.log(`Notificaciones push: un visitante las activó en ${deviceLabel(ua)} desde la página pública.`);
  res.json({ ok: true });
});
r.post('/public/unsubscribe', publicLimit, async (req, res) => {
  const endpoint = String(req.body?.endpoint || '');
  if (endpoint) await db.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id IS NULL', [endpoint]);
  res.json({ ok: true });
});

r.use(auth);

/** Guarda (o actualiza) la suscripción de este navegador para el usuario actual (también "adopta" la de visitante). */
r.post('/subscribe', async (req, res) => {
  const { endpoint, p256dh, authKey } = readSub(req.body);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const q = await db.query(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, user_agent, device) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT (endpoint) DO UPDATE SET user_id=EXCLUDED.user_id, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth, user_agent=EXCLUDED.user_agent, device=EXCLUDED.device, failures=0, last_error=NULL
    RETURNING (xmax = 0) AS created`, [req.user.id, endpoint, p256dh, authKey, ua, deviceLabel(ua)]);
  if (q.rows[0]?.created) console.log(`Notificaciones push: ${req.user.fullName || req.user.email} las activó en ${deviceLabel(ua)} (${new URL(endpoint).host}).`);
  res.json({ ok: true });
});

/** Mis dispositivos suscritos (para el diagnóstico de la pantalla "Versículo del día"). */
r.get('/mine', async (req, res) => {
  const rows = (await db.query('SELECT id, endpoint, device, created_at, last_sent_at, last_shown_at, last_error FROM push_subscriptions WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id])).rows;
  res.json({ items: rows });
});

/** Deja de recibir en este navegador. */
r.post('/unsubscribe', async (req, res) => {
  const endpoint = String(req.body?.endpoint || '');
  if (endpoint) await db.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [endpoint, req.user.id]);
  res.json({ ok: true });
});

/** Los 2 versículos de hoy para mí (la pantalla que abre la notificación). */
r.get('/today', async (req, res) => {
  const now = localNow();
  res.json({ date: now.date, items: await versesFor(req.user.id, now.day) });
});

/** "Enviarme uno ahora": el versículo del día en mis dispositivos. */
r.post('/test', rateLimit({ windowMs: 10 * 60 * 1000, limit: 5, keyGenerator: req => req.user.id, standardHeaders: false, legacyHeaders: false, message: { error: 'Ya enviamos varias pruebas. Esperá unos minutos.' } }), async (req, res) => {
  const c = await sendDaily({ audience: { type: 'user', id: req.user.id }, createdBy: req.user.id, kind: 'test' });
  if (!c.devices) throw bad('Este usuario no tiene notificaciones activadas en ningún dispositivo.');
  const r2 = await c.done;
  console.log(`Notificaciones push: prueba de ${req.user.fullName || req.user.email}: ${r2.sent} enviadas, ${r2.failed} con error, de ${r2.devices} dispositivos.`);
  res.json(r2);
});

/* =====================================================================
   Panel de SION (solo super administrador)
   ===================================================================== */
const admin = Router();
admin.use(allow('platform_admin'));

const STATS = `count(d.id)::int total,
  count(d.id) FILTER (WHERE d.status IN ('sent','shown','clicked'))::int sent,
  count(d.id) FILTER (WHERE d.status = 'failed')::int failed,
  count(d.id) FILTER (WHERE d.status IN ('shown','clicked'))::int shown,
  count(d.id) FILTER (WHERE d.status = 'clicked')::int clicked`;

/** Resumen: suscritos, iglesias, envío diario y entregas de los últimos 7 días. */
admin.get('/overview', async (_req, res) => {
  const s = (await db.query(`SELECT count(*)::int devices, count(DISTINCT s.user_id)::int people, count(DISTINCT u.church_id)::int churches,
      count(*) FILTER (WHERE s.user_id IS NULL)::int visitors,
      count(*) FILTER (WHERE s.created_at > now() - interval '7 days')::int new_week
    FROM push_subscriptions s LEFT JOIN users u ON u.id = s.user_id`)).rows[0];
  const users = (await db.query("SELECT count(*)::int n FROM users WHERE status = 'active'")).rows[0].n;
  const week = (await db.query(`SELECT ${STATS} FROM push_deliveries d JOIN push_campaigns c ON c.id = d.campaign_id WHERE c.created_at > now() - interval '7 days'`)).rows[0];
  const last = (await db.query("SELECT value FROM app_settings WHERE key='push_daily_sent'")).rows[0]?.value || null;
  res.json({ ...s, users, week, daily: { hour: HOUR, timezone: TZ, last_date: last, today: localNow().date }, ready: !!getPublicKey() });
});

/** Dispositivos suscritos con su usuario, iglesia y última entrega. ?q= para buscar */
admin.get('/subscriptions', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
  const rows = (await db.query(`SELECT s.id, s.device, s.user_agent, s.created_at, s.last_sent_at, s.last_shown_at, s.failures, s.last_error,
      u.id user_id, u.full_name, u.email, c.id church_id, c.name church_name,
      (SELECT d.status FROM push_deliveries d WHERE d.subscription_id = s.id ORDER BY d.id DESC LIMIT 1) last_status
    FROM push_subscriptions s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN churches c ON c.id = u.church_id
    WHERE $1 = '' OR lower(coalesce(u.full_name, 'visitante') || ' ' || coalesce(u.email, '') || ' ' || coalesce(c.name, 'página pública') || ' ' || coalesce(s.device, '')) LIKE '%' || $1 || '%'
    ORDER BY s.created_at DESC LIMIT 500`, [q])).rows;
  res.json({ items: rows.map(x => ({ ...x, device: x.device || deviceLabel(x.user_agent || ''), user_agent: undefined })) });
});

admin.delete('/subscriptions/:id', async (req, res) => {
  await db.query('DELETE FROM push_subscriptions WHERE id=$1', [req.params.id]);
  res.json({ ok: true });
});

/** Prueba a un dispositivo: { kind: 'test' | 'verse' } */
admin.post('/subscriptions/:id/test', async (req, res) => {
  const audience = { type: 'subscription', id: Number(req.params.id) };
  const c = req.body?.kind === 'verse'
    ? await sendDaily({ audience, createdBy: req.user.id, kind: 'test' })
    : await createCampaign({ kind: 'test', title: 'Prueba de SION Music', body: 'Si ves este mensaje, las notificaciones llegan bien a este dispositivo. ✅', url: '/#/', audience, createdBy: req.user.id });
  if (!c.devices) throw new HttpError(404, 'Ese dispositivo ya no está en la lista');
  const r2 = await c.done;
  console.log(`Notificaciones push: prueba al dispositivo ${req.params.id}: ${r2.sent ? 'enviada' : 'falló'}.`);
  res.json(r2);
});

/** Cuántos dispositivos recibirían una campaña. ?type=all|church|user|visitors&id= */
admin.get('/audience', async (req, res) => {
  const subs = await audienceSubs({ type: String(req.query.type || 'all'), id: req.query.id || null });
  res.json({ devices: subs.length, people: new Set(subs.map(s => s.user_id || 'v' + s.id)).size });
});

/** Opciones para elegir el público: iglesias y personas con notificaciones activadas. */
admin.get('/targets', async (_req, res) => {
  const churches = (await db.query(`SELECT c.id, c.name, count(s.id)::int devices FROM churches c JOIN users u ON u.church_id = c.id JOIN push_subscriptions s ON s.user_id = u.id GROUP BY c.id ORDER BY c.name`)).rows;
  const people = (await db.query(`SELECT u.id, u.full_name, u.email, c.name church_name, count(s.id)::int devices FROM push_subscriptions s JOIN users u ON u.id = s.user_id LEFT JOIN churches c ON c.id = u.church_id GROUP BY u.id, c.name ORDER BY u.full_name`)).rows;
  res.json({ churches, people });
});

/** Campañas enviadas y programadas con sus números. */
admin.get('/campaigns', async (_req, res) => {
  const rows = (await db.query(`SELECT c.id, c.kind, c.title, c.body, c.url, c.audience, c.created_at, c.scheduled_at, c.started_at, c.finished_at, u.full_name created_by_name, ${STATS}
    FROM push_campaigns c LEFT JOIN users u ON u.id = c.created_by LEFT JOIN push_deliveries d ON d.campaign_id = c.id
    GROUP BY c.id, u.full_name ORDER BY coalesce(c.scheduled_at, c.created_at) DESC LIMIT 100`)).rows;
  res.json({ items: rows });
});

/** Detalle de una campaña: cada dispositivo con su estado. */
admin.get('/campaigns/:id', async (req, res) => {
  const c = (await db.query(`SELECT c.*, ${STATS} FROM push_campaigns c LEFT JOIN push_deliveries d ON d.campaign_id = c.id WHERE c.id=$1 GROUP BY c.id`, [req.params.id])).rows[0];
  if (!c) throw new HttpError(404, 'Campaña no encontrada');
  const items = (await db.query(`SELECT d.id, d.status, d.error, d.sent_at, d.shown_at, d.clicked_at, u.full_name, u.email, ch.name church_name, s.device
    FROM push_deliveries d LEFT JOIN users u ON u.id = d.user_id LEFT JOIN churches ch ON ch.id = u.church_id LEFT JOIN push_subscriptions s ON s.id = d.subscription_id
    WHERE d.campaign_id = $1 ORDER BY d.id`, [req.params.id])).rows;
  res.json({ ...c, items });
});

/** Nueva campaña: { title, body, url, audience: { type, id }, scheduled_at } */
admin.post('/campaigns', async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 80), body = clean(b.body, 400);
  if (!title) throw bad('Escribí el título de la notificación');
  let url = String(b.url || '/#/').trim().slice(0, 300);
  if (!/^\/(#\/.*)?$/.test(url) && !/^\/[\w\-/#?=&.]*$/.test(url)) throw bad('El enlace debe ser una página del sistema (ej.: /#/agenda)');
  const type = ['all', 'church', 'user', 'visitors'].includes(b.audience?.type) ? b.audience.type : 'all';
  const audience = type === 'all' || type === 'visitors' ? { type } : { type, id: String(b.audience.id || '') };
  if ((type === 'church' || type === 'user') && !audience.id) throw bad('Elegí a quién enviarla');
  let scheduledAt = null;
  if (b.scheduled_at) {
    const d = new Date(b.scheduled_at);
    if (isNaN(d)) throw bad('Fecha de envío inválida');
    if (d.getTime() > Date.now() + 60000) scheduledAt = d.toISOString();
  }
  const c = await createCampaign({ kind: 'campaign', title, body, url, audience, createdBy: req.user.id, scheduledAt });
  if (!c.devices && !scheduledAt) throw bad('No hay dispositivos suscritos para ese público');
  c.done?.then(r2 => console.log(`Campaña push ${c.id} "${title}": ${r2.sent} enviadas, ${r2.failed} con error.`)).catch(() => {});
  res.json({ id: c.id, devices: c.devices, scheduled: !!scheduledAt });
});

/** Reenviar una campaña (crea otra igual) o cancelar una programada. */
admin.post('/campaigns/:id/resend', async (req, res) => {
  const o = (await db.query('SELECT * FROM push_campaigns WHERE id=$1', [req.params.id])).rows[0];
  if (!o) throw new HttpError(404, 'Campaña no encontrada');
  const c = o.kind === 'daily' || (o.kind === 'test' && o.url === '/#/versiculo')
    ? await sendDaily({ audience: o.audience, createdBy: req.user.id, kind: o.kind === 'daily' ? 'daily' : 'test' })
    : await createCampaign({ kind: o.kind, title: o.title, body: o.body, url: o.url, audience: o.audience, createdBy: req.user.id });
  if (!c.devices) throw bad('No hay dispositivos suscritos para ese público');
  res.json({ id: c.id, devices: c.devices });
});
admin.delete('/campaigns/:id', async (req, res) => {
  const q = await db.query('DELETE FROM push_campaigns WHERE id=$1 AND (started_at IS NULL OR finished_at IS NOT NULL) RETURNING id', [req.params.id]);
  if (!q.rowCount) throw bad('No se puede borrar una campaña mientras se está enviando');
  res.json({ ok: true });
});

/** Enviar ya el versículo del día a todos los suscritos (no cambia el envío automático de las 6:00). */
admin.post('/daily-now', async (req, res) => {
  const c = await sendDaily({ createdBy: req.user.id });
  if (!c.devices) throw bad('Todavía no hay dispositivos suscritos');
  c.done.then(r2 => console.log(`Versículo del día (envío manual): ${r2.sent} enviados y ${r2.failed} con error, de ${r2.devices} dispositivos.`)).catch(() => {});
  res.json({ id: c.id, devices: c.devices });
});

r.use('/admin', admin);

export default r;
