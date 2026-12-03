// Smart TV sin Chromecast: el TV abre sion.cd.com.py/tv en su navegador, muestra un código de 6 números y
// quien proyecta lo escribe en «Proyector y TV». Desde ahí el TV recibe lo mismo que la ventana del proyector
// (diapositiva, plantilla, ajustes) por el servidor, sin iniciar sesión en el TV.
import { Router } from 'express';
import crypto from 'crypto';
import path from 'path';
import rateLimit from 'express-rate-limit';
import db from '../db.js';
import { auth } from '../middleware/auth.js';
import { requireMember } from '../lib/access.js';
import { uploadDir } from '../lib/uploads.js';
import { isUuid, notFound } from '../lib/http.js';

const r = Router();
const tvs = new Map();    // id → { id, secret, code, user, name, clients:Set<res>, seen }
const byCode = new Map(); // código → id
const last = new Map();   // userId → { slide, theme, settings } (lo último que proyectó)
const CODE_TTL = 30 * 60e3, IDLE_TTL = 24 * 3600e3;

function newCode(){ for (;;) { const c = String(crypto.randomInt(100000, 1000000)); if (!byCode.has(c)) return c; } }
function setCode(t){ if (t.code) byCode.delete(t.code); t.code = newCode(); byCode.set(t.code, t.id); }
function gc(){
  const now = Date.now();
  for (const t of tvs.values()) {
    const idle = now - t.seen;
    if (!t.clients.size && ((!t.user && idle > CODE_TTL) || idle > IDLE_TTL)) { tvs.delete(t.id); if (t.code) byCode.delete(t.code); }
  }
}
setInterval(gc, 60e3).unref();
const pub = t => ({ id: t.id, name: t.name, online: t.clients.size > 0 });
const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const sendTo = (t, event, data) => { for (const c of t.clients) send(c, event, data); };
const tvOf = req => { const t = tvs.get(req.params.id); return t && typeof req.query.s === 'string' && req.query.s === t.secret ? t : null; };
const mine = user => [...tvs.values()].filter(t => t.user?.id === user.id);

const ipLimit = rateLimit({ windowMs: 60e3, limit: 20, standardHeaders: false, legacyHeaders: false, message: { error: 'Demasiados intentos, esperá un minuto' } });

/** El TV pide (o recupera) su código. */
r.post('/', ipLimit, (req, res) => {
  gc();
  const prev = tvs.get(req.body?.id);
  if (prev && prev.secret === req.body?.secret) {
    prev.seen = Date.now();
    if (!prev.user && !prev.code) setCode(prev);
    return res.json({ id: prev.id, secret: prev.secret, code: prev.user ? null : prev.code, paired: !!prev.user });
  }
  if (tvs.size > 2000) return res.status(503).json({ error: 'Probá de nuevo en unos minutos' });
  const t = { id: crypto.randomUUID(), secret: crypto.randomBytes(18).toString('base64url'), code: null, user: null, name: '', clients: new Set(), seen: Date.now() };
  tvs.set(t.id, t); setCode(t);
  res.json({ id: t.id, secret: t.secret, code: t.code, paired: false });
});

/** Lo que proyecta el TV, en vivo. */
r.get('/:id/stream', (req, res) => {
  const t = tvOf(req);
  if (!t) return res.status(404).json({ error: 'TV no encontrado' });
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  t.clients.add(res); t.seen = Date.now();
  send(res, 'hello', { paired: !!t.user, code: t.user ? null : t.code, by: t.user?.fullName || '' });
  if (t.user && last.has(t.user.id)) send(res, 'state', { type: 'state', ...last.get(t.user.id) });
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); t.clients.delete(res); t.seen = Date.now(); });
});

/** Imágenes de fondo del grupo para el TV (no tiene sesión: se valida con quien lo vinculó). */
r.get('/:id/bg/:bg', async (req, res) => {
  const t = tvOf(req);
  if (!t?.user || !isUuid(req.params.bg)) throw notFound('Imagen no encontrada');
  const q = await db.query('SELECT * FROM group_backgrounds WHERE id=$1', [req.params.bg]);
  if (!q.rowCount) throw notFound('Imagen no encontrada');
  await requireMember(t.user, q.rows[0].group_id);
  const row = q.rows[0];
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(path.join(uploadDir, path.basename(row.storage_name)));
});

/* ---------- Quien proyecta ---------- */
r.use(auth);

/** Vincular el TV con el código que muestra en pantalla. */
r.post('/claim', ipLimit, (req, res) => {
  const code = String(req.body?.code || '').replace(/\D/g, '');
  const t = tvs.get(byCode.get(code));
  if (!t || t.user) return res.status(404).json({ error: 'Código incorrecto o vencido. Mirá el número que muestra el TV.' });
  t.user = req.user; t.name = String(req.body?.name || '').trim().slice(0, 40) || 'Smart TV';
  byCode.delete(code); t.code = null; t.seen = Date.now();
  sendTo(t, 'paired', { by: req.user.fullName || '' });
  if (last.has(req.user.id)) sendTo(t, 'state', { type: 'state', ...last.get(req.user.id) });
  res.json({ tv: pub(t), needSettings: !last.get(req.user.id)?.settings });
});

/** Mis TV vinculados. */
r.get('/mine', (req, res) => res.json({ items: mine(req.user).map(pub) }));

/** Lo que se proyecta ahora (los ajustes se mandan solo cuando cambian). */
r.put('/state', (req, res) => {
  const { slide, theme, settings } = req.body || {};
  const prev = last.get(req.user.id) || {};
  const st = { slide: slide ?? prev.slide, theme: theme ?? prev.theme, settings: settings ?? prev.settings };
  last.set(req.user.id, st);
  const list = mine(req.user);
  for (const t of list) { t.seen = Date.now(); sendTo(t, 'state', { type: 'state', ...st }); }
  res.json({ tvs: list.filter(t => t.clients.size).length, needSettings: !st.settings });
});

/** Desvincular: el TV vuelve a mostrar un código nuevo. */
r.delete('/:id', (req, res) => {
  const t = tvs.get(req.params.id);
  if (!t || t.user?.id !== req.user.id) return res.status(404).json({ error: 'TV no encontrado' });
  t.user = null; t.name = ''; setCode(t);
  sendTo(t, 'unpaired', { code: t.code });
  res.json({ ok: true });
});

export default r;
