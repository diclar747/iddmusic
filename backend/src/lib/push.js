// Notificaciones push: versículo del día a las 6:00 (hora de Paraguay) y campañas desde el Panel de SION.
// - Claves VAPID: las de VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY o, si no están, generadas una vez y guardadas en la base.
// - Cada envío queda registrado por dispositivo (push_deliveries). El teléfono confirma cuando muestra la
//   notificación y cuando la tocan (POST /api/push/ack), así el panel sabe si llegó de verdad.
// - Versículo del día: cada persona recibe 2 versículos distintos según su usuario y el día.
import crypto from 'crypto';
import webpush from 'web-push';
import db from '../db.js';
import { DAILY_VERSES } from './verses.js';
import { getChapter } from '../routes/bible.js';
import { parseReference, formatReference } from '../../../frontend/src/lib/bible.js';

export const TZ = process.env.PUSH_TZ || 'America/Asuncion';
export const HOUR = Math.min(23, Math.max(0, Number(process.env.PUSH_HOUR ?? 6)));
const VERSION = 'RV1960';
let publicKey = null;

/** Prepara las claves (una vez al arrancar). */
export async function initPush(){
  let pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    await db.query("INSERT INTO app_settings(key, value) VALUES('vapid_keys', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(k)]);
    ({ publicKey: pub, privateKey: priv } = JSON.parse((await db.query("SELECT value FROM app_settings WHERE key='vapid_keys'")).rows[0].value));
  }
  webpush.setVapidDetails(process.env.PUSH_CONTACT || 'mailto:info@cd.com.py', pub, priv);
  publicKey = pub;
}
export const getPublicKey = () => publicKey;

/** "Android · Chrome", "iPhone · Safari", "Windows · Edge"… a partir del navegador. */
export function deviceLabel(ua = ''){
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows'
    : /mac os/i.test(ua) ? 'Mac' : /cros/i.test(ua) ? 'Chromebook' : /linux/i.test(ua) ? 'Linux' : 'Otro';
  const br = /samsungbrowser/i.test(ua) ? 'Samsung Internet' : /edg\//i.test(ua) ? 'Edge' : /opr\//i.test(ua) ? 'Opera' : /firefox|fxios/i.test(ua) ? 'Firefox'
    : /crios|chrome/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Navegador';
  return `${os} · ${br}`;
}

/** Fecha y hora actuales en Paraguay: { date: '2026-11-27', hour: 6, day: número de día } */
export function localNow(d = new Date()){
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, hour: Number(p.hour), day: Math.floor(Date.parse(date + 'T00:00:00Z') / 86400000) };
}

const seedOf = userId => crypto.createHash('sha256').update(String(userId)).digest().readUInt32BE(0);

/** Las 2 referencias del día para un usuario: distintas entre sí, cambian cada día y no se repiten por varios meses. */
export function pickRefs(userId, day = localNow().day){
  const n = DAILY_VERSES.length, base = seedOf(userId) % n;
  const i = (base + day * 2) % n;
  return [DAILY_VERSES[i], DAILY_VERSES[(i + 1) % n]];
}

/** Texto de una referencia ("Proverbios 3:5-6") desde la Biblia guardada. */
export async function verseText(refText){
  const ref = parseReference(refText);
  if (!ref) return null;
  const verses = await getChapter(VERSION, ref.book.id, ref.chapter);
  const from = ref.from || 1, to = ref.to || from;
  const text = verses.filter(v => v.verse >= from && v.verse <= to).map(v => v.text).join(' ').trim();
  return text ? { reference: formatReference(ref.book, ref.chapter, ref.from, ref.to), text, version: VERSION } : null;
}

/** Los 2 versículos del día de un usuario (si uno no se puede leer, usa el siguiente de la lista). */
export async function versesFor(userId, day){
  const refs = pickRefs(userId, day), out = [];
  let k = DAILY_VERSES.indexOf(refs[1]);
  for (let ref of refs) {
    for (let tries = 0; tries < 4; tries++) {
      const v = await verseText(ref).catch(() => null);
      if (v && !out.some(o => o.reference === v.reference)) { out.push(v); break; }
      k = (k + 1) % DAILY_VERSES.length; ref = DAILY_VERSES[k];
    }
  }
  return out;
}

const cut = (t, n) => t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t;
const verseBody = verses => verses.map(v => `«${cut(v.text, 170)}» ${v.reference}`).join('\n\n');

/* ---------- Envío ---------- */

const ERRORS = { 400: 'Pedido rechazado por el servicio de notificaciones', 401: 'Claves no válidas para este dispositivo', 403: 'Claves no válidas para este dispositivo',
  404: 'El dispositivo ya no está suscrito (se quitó de la lista)', 410: 'El dispositivo ya no está suscrito (se quitó de la lista)', 413: 'Mensaje demasiado largo', 429: 'Demasiados envíos seguidos' };

/** Envía a una suscripción. Si el navegador ya no existe (404/410) la borra. */
async function sendOne(sub, payload){
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { TTL: 12 * 3600, urgency: 'high', timeout: 15000 });
    await db.query('UPDATE push_subscriptions SET last_sent_at=now(), failures=0, last_error=NULL WHERE id=$1', [sub.id]);
    return { ok: true };
  } catch (e) {
    const code = e.statusCode || 0;
    const error = ERRORS[code] || (code ? `Error ${code} del servicio de notificaciones` : `Sin conexión con el servicio de notificaciones (${e.code || e.message})`);
    if (code === 404 || code === 410) await db.query('DELETE FROM push_subscriptions WHERE id=$1', [sub.id]);
    else await db.query('UPDATE push_subscriptions SET failures=failures+1, last_error=$2 WHERE id=$1', [sub.id, error]);
    if (code !== 404 && code !== 410) console.warn('Push: no se pudo enviar', code, String(e.body || e.message || '').slice(0, 160));
    return { ok: false, code, error };
  }
}

/** Aviso a dispositivos ya elegidos (chat: todos los de los integrantes menos el que escribió y los que lo tienen abierto). */
export async function pushToSubscriptions(subs, payload){
  if (!subs.length || !publicKey) return 0;
  const text = JSON.stringify(payload);
  const results = await Promise.all(subs.map(sub => sendOne(sub, text).catch(() => ({ ok: false }))));
  return results.filter(x => x.ok).length;
}

/**
 * Aviso directo a algunas personas (chat del grupo): sin campaña ni registro de entregas, a todos sus dispositivos.
 * payload = { title, body, url, tag, chat }.
 */
export async function pushToUsers(userIds, payload){
  if (!userIds.length || !publicKey) return 0;
  const subs = (await db.query(`SELECT s.id, s.user_id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id = s.user_id
    WHERE s.user_id = ANY($1::uuid[]) AND u.status = 'active' AND s.failures < 20`, [userIds])).rows;
  const text = JSON.stringify(payload);
  const results = await Promise.all(subs.map(sub => sendOne(sub, text).catch(() => ({ ok: false }))));
  return results.filter(x => x.ok).length;
}

/** Dispositivos de un público: { type: 'all' | 'church' | 'user' | 'visitors' | 'subscription', id }
 *  Los visitantes (suscritos desde la página pública, sin cuenta) tienen user_id vacío. */
export async function audienceSubs(aud = { type: 'all' }){
  const where = ["(u.id IS NULL OR u.status = 'active')"], params = [];
  if (aud.type === 'subscription') { params.push(aud.id); where.push(`s.id = $${params.length}`); }
  else {
    where.push('s.failures < 20');
    if (aud.type === 'user') { params.push(aud.id); where.push(`s.user_id = $${params.length}`); }
    else if (aud.type === 'visitors') where.push('s.user_id IS NULL');
    else {
      where.push("(c.id IS NULL OR c.status = 'active')");
      if (aud.type === 'church') { params.push(aud.id); where.push(`u.church_id = $${params.length}`); }
    }
  }
  return (await db.query(`SELECT s.id, s.user_id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s
    LEFT JOIN users u ON u.id = s.user_id LEFT JOIN churches c ON c.id = u.church_id
    WHERE ${where.join(' AND ')} ORDER BY s.user_id NULLS LAST, s.id`, params)).rows;
}
/** Clave de "persona" para personalizar: el usuario o, si es visitante, el propio dispositivo. */
const personKey = sub => sub.user_id || 'disp-' + sub.id;

/**
 * Crea la campaña y la envía en segundo plano. Devuelve { id, devices } apenas la registra.
 * payloadFor(sub) → { title, body, url, tag } (para personalizar por usuario, como el versículo del día).
 */
export async function createCampaign({ kind = 'campaign', title, body = '', url = '/#/', audience = { type: 'all' }, createdBy = null, scheduledAt = null, payloadFor = null }){
  const subs = await audienceSubs(audience);
  if (!scheduledAt && !subs.length) return { id: null, devices: 0, done: Promise.resolve({ id: null, devices: 0, sent: 0, failed: 0 }) };
  const c = (await db.query(`INSERT INTO push_campaigns(kind, title, body, url, audience, created_by, scheduled_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [kind, title, body, url, JSON.stringify(audience), createdBy, scheduledAt])).rows[0];
  if (scheduledAt) return { id: c.id, devices: subs.length, scheduled: true };
  const done = runCampaign(c.id, subs, payloadFor);
  done.catch(e => console.error('Campaña push', c.id, e.message));
  return { id: c.id, devices: subs.length, done };
}

/** Envía una campaña ya creada a esos dispositivos (8 a la vez). */
async function runCampaign(id, subs, payloadFor){
  await db.query('UPDATE push_campaigns SET started_at = now() WHERE id=$1', [id]);
  const camp = (await db.query('SELECT title, body, url FROM push_campaigns WHERE id=$1', [id])).rows[0];
  const perUser = new Map();
  let sent = 0, failed = 0, i = 0;
  const work = async () => {
    while (i < subs.length) {
      const sub = subs[i++];
      try {
        let p = { title: camp.title, body: camp.body, url: camp.url, tag: 'sion-' + id };
        if (payloadFor) {
          if (!perUser.has(personKey(sub))) perUser.set(personKey(sub), payloadFor(sub));
          p = await perUser.get(personKey(sub));
          if (!p) continue;
        }
        const token = crypto.randomBytes(12).toString('base64url');
        const d = (await db.query('INSERT INTO push_deliveries(campaign_id, subscription_id, user_id, token) VALUES($1,$2,$3,$4) RETURNING id', [id, sub.id, sub.user_id, token])).rows[0];
        const r = await sendOne(sub, JSON.stringify({ ...p, ack: token }));
        await db.query('UPDATE push_deliveries SET status=$2, error=$3, sent_at=now() WHERE id=$1', [d.id, r.ok ? 'sent' : 'failed', r.ok ? null : r.error]);
        r.ok ? sent++ : failed++;
      } catch (e) { failed++; console.error('Push campaña', id, e.message); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, subs.length || 1) }, work));
  await db.query('UPDATE push_campaigns SET finished_at = now() WHERE id=$1', [id]);
  return { id, devices: subs.length, sent, failed };
}

/** El teléfono avisa que mostró la notificación o que la tocaron. */
export async function ackDelivery(token, ev){
  const q = await db.query(`UPDATE push_deliveries SET
      status = CASE WHEN $2 = 'clicked' THEN 'clicked' WHEN status = 'clicked' THEN status ELSE 'shown' END,
      shown_at = coalesce(shown_at, now()),
      clicked_at = CASE WHEN $2 = 'clicked' THEN coalesce(clicked_at, now()) ELSE clicked_at END
    WHERE token = $1 RETURNING subscription_id, campaign_id`, [token, ev === 'clicked' ? 'clicked' : 'shown']);
  const sid = q.rows[0]?.subscription_id;
  if (sid) {
    const s2 = (await db.query(`UPDATE push_subscriptions s SET last_shown_at = now() WHERE s.id=$1
      RETURNING s.device, coalesce((SELECT full_name FROM users WHERE id = s.user_id), 'un visitante') full_name`, [sid])).rows[0];
    if (s2) console.log(`Notificaciones push: ${ev === 'clicked' ? 'abierta' : 'llegó'} en ${s2.device || 'un dispositivo'} de ${s2.full_name} (envío ${q.rows[0].campaign_id}).`);
  }
  return q.rowCount > 0;
}

/** Versículo del día para un público (todos, una iglesia, un usuario o un dispositivo). */
export async function sendDaily({ audience = { type: 'all' }, createdBy = null, kind = 'daily' } = {}){
  const day = localNow().day, tag = 'versiculo-' + localNow().date;
  return createCampaign({
    kind, title: 'Versículo del día para vos', body: '2 versículos distintos para cada persona', url: '/#/versiculo', audience, createdBy,
    payloadFor: async sub => {
      const verses = await versesFor(personKey(sub), day);
      // Los visitantes no tienen sesión: al tocarla abren la página pública.
      return verses.length ? { title: 'Versículo del día para vos', body: verseBody(verses), url: sub.user_id ? '/#/versiculo' : '/inicio', tag } : null;
    }
  });
}

/** Revisa cada minuto: versículo del día a las 6:00 (una sola vez por día) y campañas programadas que ya tocan. */
export function startDailyPush(){
  // Envíos que quedaron a medias porque el servidor se reinició: se cierran para que no queden "Enviando…" para siempre.
  (async () => {
    const sum = (await db.query("SELECT coalesce(device, 'sin identificar') device, count(*)::int n FROM push_subscriptions GROUP BY 1 ORDER BY 2 DESC")).rows;
    console.log(`Notificaciones push: ${sum.reduce((a, x) => a + x.n, 0)} dispositivos suscritos${sum.length ? ' (' + sum.map(x => `${x.n} ${x.device}`).join(', ') + ')' : ''}.`);
    const open = (await db.query('UPDATE push_campaigns SET finished_at = now() WHERE started_at IS NOT NULL AND finished_at IS NULL RETURNING id')).rows.map(r => r.id);
    if (open.length) await db.query("UPDATE push_deliveries SET status='failed', error='Se interrumpió el envío (el servidor se reinició). Podés reenviarla.' WHERE campaign_id = ANY($1) AND status='pending'", [open]);
  })().catch(e => console.error('Notificaciones push:', e.message));
  const tick = async () => {
    // Campañas programadas
    const due = (await db.query(`UPDATE push_campaigns SET started_at = now() WHERE id IN (
        SELECT id FROM push_campaigns WHERE scheduled_at IS NOT NULL AND started_at IS NULL AND scheduled_at <= now() ORDER BY scheduled_at LIMIT 5)
      RETURNING id, audience`)).rows;
    for (const c of due) runCampaign(c.id, await audienceSubs(c.audience)).then(r => console.log(`Campaña push ${c.id}: ${r.sent} enviadas, ${r.failed} con error.`)).catch(e => console.error('Campaña push', c.id, e.message));

    const now = localNow();
    if (now.hour < HOUR || now.hour >= HOUR + 5) return; // si el servidor estuvo apagado a las 6, envía apenas vuelve (hasta las 11)
    const claim = await db.query(`INSERT INTO app_settings(key, value) VALUES('push_daily_sent', $1)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now() WHERE app_settings.value <> EXCLUDED.value RETURNING key`, [now.date]);
    if (!claim.rowCount) return;
    const r = await sendDaily();
    const res = await r.done;
    console.log(`Versículo del día (${now.date}): ${res.sent} enviados y ${res.failed} con error, de ${res.devices} dispositivos.`);
  };
  setInterval(() => tick().catch(e => console.error('Notificaciones push:', e.message)), 60000).unref();
  setTimeout(() => tick().catch(e => console.error('Notificaciones push:', e.message)), 15000).unref();
  // Deja guardados en la base los capítulos de la lista (así a las 6 no depende del servicio de la Biblia).
  setTimeout(async () => {
    for (const ref of DAILY_VERSES) {
      await verseText(ref).catch(() => null);
      await new Promise(r => setTimeout(r, 1500));
    }
  }, 60000).unref();
}
