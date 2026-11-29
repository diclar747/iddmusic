// Proyección en vivo para los músicos: el presentador publica el repertorio y la posición actual,
// y las tablets/teléfonos (o un segundo Chromecast) la reciben al instante por Server-Sent Events.
// El estado vive en memoria (un proceso de API); si la API se reinicia, el presentador lo vuelve a publicar solo.
import { Router } from 'express';
import db from '../db.js';
import { auth } from '../middleware/auth.js';
import { bad, isUuid } from '../lib/http.js';
import { myGroupsSql, requireMember } from '../lib/access.js';

const r = Router();
r.use(auth);
const sessions = new Map(); // groupId -> { setlist, pos, by, updatedAt, owner, ownerAt, clients:Set<res> }
// El presentador manda un latido cada 15 s: si pasan 2,5 min sin noticias, esa proyección se cerró
// (pestaña cerrada, computadora apagada) y deja de figurar «en vivo».
const LIVE_TTL = 150 * 1000;
const session = gid => { if (!sessions.has(gid)) sessions.set(gid, { setlist: null, pos: null, by: '', updatedAt: 0, owner: '', ownerAt: 0, clients: new Set() }); return sessions.get(gid); };
const isActive = (s, now = Date.now()) => !!s?.setlist && now - s.updatedAt < LIVE_TTL;
// Registro del flujo (Registros del sitio): repertorio, cambio de canción, qué pantalla manda y músicos conectados.
// Los latidos y los cambios de sección no se registran para no llenar el registro.
const groupNames = new Map();
async function gname(gid){ if (!groupNames.has(gid)) { const q = await db.query('SELECT name FROM groups WHERE id=$1', [gid]).catch(() => null); groupNames.set(gid, q?.rows[0]?.name || gid.slice(0, 8)); } return groupNames.get(gid); }
const screen = from => from ? `pantalla ${from.slice(0, 5)}` : 'pantalla con versión anterior (sin recargar)';
const ignoredLog = new Map();
async function log(gid, msg){ console.log(`[en vivo] ${await gname(gid)}: ${msg}`); }
const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const broadcast = (s, event, data) => s.clients.forEach(res => send(res, event, data));

/** Sesiones en vivo de mis grupos (para elegir a cuál seguir). */
r.get('/', async (req, res) => {
  const mine = await db.query(`SELECT id, name FROM groups WHERE id IN (${myGroupsSql(req.user)}) ORDER BY name`, [req.user.id]);
  const now = Date.now();
  res.json({ items: mine.rows.map(g => {
    const s = sessions.get(g.id);
    const active = isActive(s, now);
    return { group_id: g.id, group_name: g.name, active, title: active ? s.setlist.title : null, by: active ? s.by : null, updated_at: active ? s.updatedAt : null, listeners: s?.clients.size || 0 };
  }) });
});

/**
 * El presentador publica el repertorio (setlist) y/o la posición actual (pos).
 * Varias pantallas de Proyectar pueden estar abiertas en el mismo grupo (otra pestaña, un teléfono):
 * manda la que proyecta de verdad. `from` identifica la pantalla y `take` indica que la persona
 * hizo algo (cambió de diapositiva, de canción, de repertorio…). Mientras otra pantalla esté a cargo,
 * lo que llega sin `take` (latidos, reenvíos, pantallas recién abiertas) no pisa a los músicos.
 */
r.put('/:gid', async (req, res) => {
  const gid = req.params.gid;
  if (!isUuid(gid)) throw bad('Grupo inválido');
  await requireMember(req.user, gid);
  const s = session(gid);
  const { setlist, pos, take } = req.body || {};
  const from = typeof req.body?.from === 'string' ? req.body.from.slice(0, 40) : '';
  const now = Date.now();
  const other = from && s.owner && s.owner !== from && now - s.ownerAt < LIVE_TTL;
  if (other && !take) {
    const k = gid + from;
    if (Date.now() - (ignoredLog.get(k) || 0) > 60000) { ignoredLog.set(k, Date.now()); log(gid, `se ignora ${screen(from)} de ${req.user.fullName || req.user.email}: otra pantalla (${screen(s.owner)}) está proyectando`); }
    return res.json({ ok: true, owner: false, by: s.by, listeners: s.clients.size });
  }
  const prevPos = s.pos, prevOwner = s.owner;
  if (setlist !== undefined) {
    if (setlist && (!Array.isArray(setlist.songs) || setlist.songs.length > 60)) throw bad('Repertorio inválido');
    s.setlist = setlist; s.setlistFrom = from; broadcast(s, 'setlist', setlist);
  }
  s.by = req.user.fullName || req.user.email || ''; s.updatedAt = now;
  if (from) { s.owner = from; s.ownerAt = now; }
  if (pos !== undefined) {
    // pos.screen = lo que muestra el proyector cuando no se canta (espera, cuenta regresiva, imagen…); si es enorme no viaja.
    const p = pos && typeof pos === 'object' && pos.screen && JSON.stringify(pos.screen).length > 60000 ? { ...pos, screen: null } : pos;
    s.pos = p && typeof p === 'object' ? { ...p, by: s.by } : p; broadcast(s, 'pos', s.pos);
  }
  const who = `${s.by} (${screen(from)})`;
  if (from && prevOwner && prevOwner !== from) log(gid, `ahora manda ${who}`);
  if (setlist !== undefined) log(gid, `repertorio de ${who}: ${setlist?.songs?.length || 0} canciones${setlist?.title ? ` · ${setlist.title}` : ''}${setlist?.songs?.length ? ` (${setlist.songs.map(x => x.title).join(', ').slice(0, 200)})` : ''} · ${s.clients.size} músicos conectados`);
  if (pos !== undefined && (!prevPos || prevPos.what !== pos.what || (prevPos.songId ?? prevPos.song) !== (pos.songId ?? pos.song))) {
    const t = s.setlist?.songs?.find(x => x.id === pos.songId)?.title || s.setlist?.songs?.[pos.song]?.title || `canción ${(pos.song ?? 0) + 1}`;
    log(gid, `${who} → ${pos.what === 'cancion' ? t : pos.what} · ${s.clients.size} músicos conectados`);
  }
  // needSetlist: el servidor no tiene el repertorio (se reinició) o el que tiene es de otra pantalla (esta tomó el
  // control cambiando de canción): el presentador manda el suyo, si no los músicos verían otra lista.
  res.json({ ok: true, owner: true, listeners: s.clients.size, needSetlist: !s.setlist || (!!from && s.setlistFrom !== from) });
});

/** Termina la sesión en vivo del grupo. */
r.delete('/:gid', async (req, res) => {
  if (!isUuid(req.params.gid)) throw bad('Grupo inválido');
  await requireMember(req.user, req.params.gid);
  const s = sessions.get(req.params.gid);
  if (s) { s.setlist = null; s.pos = null; broadcast(s, 'end', {}); }
  res.json({ ok: true });
});

/** Flujo en vivo (SSE). Se usa con fetch + Authorization (no EventSource) para no poner el token en la URL. */
r.get('/:gid/stream', async (req, res) => {
  const gid = req.params.gid;
  if (!isUuid(gid)) throw bad('Grupo inválido');
  await requireMember(req.user, gid);
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const s = session(gid);
  s.clients.add(res);
  log(gid, `músico conectado: ${req.user.fullName || req.user.email} (${s.clients.size} en total)`);
  send(res, 'hello', { listeners: s.clients.size });
  if (s.setlist) send(res, 'setlist', s.setlist);
  if (s.pos) send(res, 'pos', s.pos);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); s.clients.delete(res); log(gid, `músico desconectado: ${req.user.fullName || req.user.email} (${s.clients.size} en total)`); });
});

export default r;
