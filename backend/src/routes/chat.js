// Chat interno de cada grupo: músicos y quien proyecta se escriben durante el ensayo o el culto
// («cambiamos de canción», «repetimos el coro»…). Mensajes en vivo por Server-Sent Events y aviso push a
// los integrantes que no tienen el chat abierto.
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import rateLimit from 'express-rate-limit';
import db from '../db.js';
import { auth } from '../middleware/auth.js';
import { bad, forbidden, isUuid, notFound } from '../lib/http.js';
import { myGroupsSql, requireMember } from '../lib/access.js';
import { imageUpload, uploadDir } from '../lib/uploads.js';
import { pushToUsers } from '../lib/push.js';

const r = Router();
r.use(auth);

const MAX_BODY = 4000;
const REACTIONS = ['👍', '❤️', '🙏', '🔥', '😂', '🙌', '😮', '👏'];
const rooms = new Map(); // groupId -> Set<{ res, userId, name }>
const room = gid => { if (!rooms.has(gid)) rooms.set(gid, new Set()); return rooms.get(gid); };
const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const broadcast = (gid, event, data) => room(gid).forEach(c => send(c.res, event, data));
// «En el chat» = quien lo tiene abierto. Proyectar y Músicos escuchan con el chat cerrado (watch) para mostrar
// el contador y el aviso al instante: eso no cuenta, así igual les llega la notificación push.
const online = gid => [...new Set([...room(gid)].filter(c => !c.watch).map(c => c.userId))];
const checkGroup = async (req) => { const gid = req.params.gid; if (!isUuid(gid)) throw bad('Grupo inválido'); const role = await requireMember(req.user, gid); return { gid, role }; };

const MSG_SQL = `SELECT m.id, m.group_id, m.user_id, m.kind, m.body, m.meta, m.reply_to, m.reactions, m.created_at, m.edited_at, m.deleted_at,
    coalesce(u.full_name, 'Alguien') AS user_name,
    CASE WHEN p.id IS NULL THEN NULL ELSE json_build_object('id', p.id, 'user_name', coalesce(pu.full_name, 'Alguien'), 'kind', p.kind,
      'body', CASE WHEN p.deleted_at IS NULL THEN left(p.body, 140) ELSE '' END, 'deleted', p.deleted_at IS NOT NULL) END AS reply
  FROM group_messages m LEFT JOIN users u ON u.id = m.user_id
  LEFT JOIN group_messages p ON p.id = m.reply_to LEFT JOIN users pu ON pu.id = p.user_id`;
const clean = m => m.deleted_at ? { ...m, body: '', meta: {}, reactions: {}, deleted: true } : m;
const one = async id => clean((await db.query(`${MSG_SQL} WHERE m.id = $1`, [id])).rows[0]);

/** Mis chats: un chat por grupo, con el último mensaje y cuántos no leí. */
r.get('/', async (req, res) => {
  const q = await db.query(`SELECT g.id AS group_id, g.name AS group_name,
      lm.body AS last_body, lm.kind AS last_kind, lm.created_at AS last_at, lu.full_name AS last_user, lm.deleted_at IS NOT NULL AS last_deleted,
      (SELECT count(*)::int FROM group_messages x WHERE x.group_id = g.id AND x.deleted_at IS NULL AND x.user_id IS DISTINCT FROM $1
         AND x.created_at > coalesce(rd.last_read_at, '-infinity')) AS unread,
      coalesce(rd.muted, false) AS muted,
      (SELECT count(*)::int FROM group_members gm WHERE gm.group_id = g.id) AS members
    FROM groups g
    LEFT JOIN group_chat_reads rd ON rd.group_id = g.id AND rd.user_id = $1
    LEFT JOIN LATERAL (SELECT * FROM group_messages y WHERE y.group_id = g.id ORDER BY y.created_at DESC LIMIT 1) lm ON true
    LEFT JOIN users lu ON lu.id = lm.user_id
    WHERE g.id IN (${myGroupsSql(req.user)})
    ORDER BY lm.created_at DESC NULLS LAST, g.name`, [req.user.id]);
  res.json({ items: q.rows.map(x => ({ ...x, online: online(x.group_id).length })), reactions: REACTIONS });
});

/** Mensajes (los últimos 50, o anteriores a `before`). */
r.get('/:gid/messages', async (req, res) => {
  const { gid } = await checkGroup(req);
  const before = req.query.before && !isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const q = await db.query(`${MSG_SQL} WHERE m.group_id = $1 AND ($2::timestamptz IS NULL OR m.created_at < $2) ORDER BY m.created_at DESC LIMIT $3`, [gid, before, limit]);
  const reads = await db.query(`SELECT r.user_id, r.last_read_at, coalesce(u.full_name, '') AS name FROM group_chat_reads r JOIN users u ON u.id = r.user_id WHERE r.group_id = $1`, [gid]);
  const members = await db.query(`SELECT u.id, u.full_name AS name, m.group_role FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = $1 ORDER BY u.full_name`, [gid]);
  const g = await db.query('SELECT name FROM groups WHERE id = $1', [gid]);
  res.json({ group: { id: gid, name: g.rows[0]?.name || '' }, items: q.rows.reverse().map(clean), more: q.rowCount === limit,
    reads: reads.rows, members: members.rows, online: online(gid), reactions: REACTIONS });
});

// Aviso push a los integrantes que no tienen el chat abierto (ni lo silenciaron). Una notificación por grupo
// que se reemplaza con el último mensaje (tag), para no llenar el teléfono.
async function notify(gid, msg, sender){
  try {
    const here = new Set(online(gid));
    const q = await db.query(`SELECT m.user_id FROM group_members m LEFT JOIN group_chat_reads r ON r.group_id = m.group_id AND r.user_id = m.user_id
      WHERE m.group_id = $1 AND m.user_id <> $2 AND coalesce(r.muted, false) = false`, [gid, sender.id]);
    const to = q.rows.map(x => x.user_id).filter(id => !here.has(id));
    if (!to.length) return;
    const g = (await db.query('SELECT name FROM groups WHERE id = $1', [gid])).rows[0]?.name || 'Grupo';
    const first = (sender.fullName || 'Alguien').split(' ')[0];
    const text = msg.kind === 'image' ? `📷 Foto${msg.body ? ': ' + msg.body : ''}` : msg.kind === 'song' ? `🎵 ${msg.meta?.title || 'Canción'}${msg.body ? ' · ' + msg.body : ''}` : msg.body;
    const sent = await pushToUsers(to, { title: `💬 ${g}`, body: `${first}: ${text}`.slice(0, 180), url: `/#/chat/${gid}`, tag: `chat-${gid}`, chat: gid });
    console.log(`[chat] ${g}: aviso a ${to.length} integrante(s), ${sent} dispositivo(s)`);
  } catch (e) { console.warn('[chat] aviso push:', e.message); }
}

const postLimit = rateLimit({ windowMs: 60 * 1000, limit: 40, keyGenerator: req => req.user.id, standardHeaders: false, legacyHeaders: false,
  message: { error: 'Estás enviando muy rápido. Esperá un momento.' } });

async function create(req, gid, { kind = 'text', body = '', meta = {}, reply_to = null }){
  if (reply_to && !isUuid(reply_to)) reply_to = null;
  const ins = await db.query(`INSERT INTO group_messages(group_id, user_id, kind, body, meta, reply_to) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
    [gid, req.user.id, kind, body, JSON.stringify(meta), reply_to]);
  // El que escribe ya leyó todo hasta su mensaje.
  await db.query(`INSERT INTO group_chat_reads(group_id, user_id, last_read_at) VALUES($1,$2,now())
    ON CONFLICT (group_id, user_id) DO UPDATE SET last_read_at = now()`, [gid, req.user.id]);
  const msg = await one(ins.rows[0].id);
  broadcast(gid, 'message', msg);
  notify(gid, msg, req.user);
  return msg;
}

/** Enviar un mensaje de texto, o compartir una canción del cancionero (kind: 'song', song_id). */
r.post('/:gid/messages', postLimit, async (req, res) => {
  const { gid } = await checkGroup(req);
  const b = req.body || {};
  const body = String(b.body ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_BODY);
  if (b.kind === 'song') {
    if (!isUuid(b.song_id)) throw bad('Canción inválida');
    const s = await db.query(`SELECT s.id, s.title, s.author, s.original_key FROM songs s JOIN groups g ON g.id = s.group_id
      WHERE s.id = $1 AND g.church_id = (SELECT church_id FROM groups WHERE id = $2)`, [b.song_id, gid]);
    if (!s.rowCount) throw notFound('Canción no encontrada');
    const x = s.rows[0];
    return res.json(await create(req, gid, { kind: 'song', body, meta: { id: x.id, title: x.title, author: x.author || '', key: b.key || x.original_key || '' }, reply_to: b.reply_to }));
  }
  if (!body) throw bad('Escribí un mensaje');
  res.json(await create(req, gid, { body, reply_to: b.reply_to }));
});

/** Compartir una foto (con texto opcional). */
r.post('/:gid/images', postLimit, imageUpload.single('file'), async (req, res) => {
  let gid;
  try { ({ gid } = await checkGroup(req)); } catch (e) { if (req.file) fs.promises.unlink(req.file.path).catch(() => {}); throw e; }
  if (!req.file) throw bad('Elegí una foto');
  const f = await db.query(`INSERT INTO group_chat_files(group_id, storage_name, original_name, mime_type, size_bytes, created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
    [gid, req.file.filename, Buffer.from(req.file.originalname || 'foto', 'latin1').toString('utf8').slice(0, 200), req.file.mimetype, req.file.size, req.user.id]);
  const body = String(req.body?.body ?? '').trim().slice(0, MAX_BODY);
  res.json(await create(req, gid, { kind: 'image', body, meta: { file: f.rows[0].id }, reply_to: req.body?.reply_to || null }));
});

/** Ver una foto del chat (solo integrantes). */
r.get('/:gid/files/:id', async (req, res) => {
  const { gid } = await checkGroup(req);
  if (!isUuid(req.params.id)) throw notFound('Foto no encontrada');
  const q = await db.query('SELECT * FROM group_chat_files WHERE id = $1 AND group_id = $2', [req.params.id, gid]);
  if (!q.rowCount) throw notFound('Foto no encontrada');
  res.setHeader('Content-Type', q.rows[0].mime_type);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(uploadDir, path.basename(q.rows[0].storage_name)));
});

/** Reaccionar a un mensaje (tocar de nuevo la misma reacción la quita). */
r.post('/:gid/messages/:id/react', async (req, res) => {
  const { gid } = await checkGroup(req);
  // Cualquier emoji (los rápidos o los del selector), sin letras ni números.
  const emoji = String(req.body?.emoji || '').trim();
  if (!emoji || emoji.length > 16 || !/\p{Extended_Pictographic}/u.test(emoji) || /[\p{L}\p{N}]/u.test(emoji) || !isUuid(req.params.id)) throw bad('Reacción inválida');
  const q = await db.query('SELECT reactions FROM group_messages WHERE id = $1 AND group_id = $2 AND deleted_at IS NULL', [req.params.id, gid]);
  if (!q.rowCount) throw notFound('Mensaje no encontrado');
  const rx = q.rows[0].reactions || {};
  const list = new Set(rx[emoji] || []);
  list.has(req.user.id) ? list.delete(req.user.id) : list.add(req.user.id);
  if (list.size) rx[emoji] = [...list]; else delete rx[emoji];
  await db.query('UPDATE group_messages SET reactions = $2 WHERE id = $1', [req.params.id, JSON.stringify(rx)]);
  const msg = await one(req.params.id);
  broadcast(gid, 'update', msg);
  res.json(msg);
});

/** Borrar un mensaje propio (o cualquiera, si es líder del grupo). */
r.delete('/:gid/messages/:id', async (req, res) => {
  const { gid, role } = await checkGroup(req);
  if (!isUuid(req.params.id)) throw notFound('Mensaje no encontrado');
  const q = await db.query('SELECT user_id FROM group_messages WHERE id = $1 AND group_id = $2', [req.params.id, gid]);
  if (!q.rowCount) throw notFound('Mensaje no encontrado');
  if (q.rows[0].user_id !== req.user.id && role !== 'leader') throw forbidden('Solo podés borrar tus mensajes');
  await db.query('UPDATE group_messages SET deleted_at = now() WHERE id = $1', [req.params.id]);
  const msg = await one(req.params.id);
  broadcast(gid, 'update', msg);
  res.json(msg);
});

/** Vaciar el chat del grupo (solo líderes): borra todos los mensajes y fotos, para todos. */
r.delete('/:gid/messages', async (req, res) => {
  const { gid, role } = await checkGroup(req);
  if (role !== 'leader') throw forbidden('Solo un líder del grupo puede vaciar el chat');
  const files = await db.query('DELETE FROM group_chat_files WHERE group_id = $1 RETURNING storage_name', [gid]);
  const q = await db.query('DELETE FROM group_messages WHERE group_id = $1', [gid]);
  for (const f of files.rows) fs.promises.unlink(path.join(uploadDir, path.basename(f.storage_name))).catch(() => {});
  broadcast(gid, 'cleared', { by: req.user.fullName || '' });
  console.log(`[chat] ${req.user.fullName || req.user.email} vació el chat del grupo ${gid}: ${q.rowCount} mensajes, ${files.rowCount} fotos`);
  res.json({ deleted: q.rowCount, files: files.rowCount });
});

/** Marcar como leído (al abrir el chat o al llegar mensajes con el chat abierto). */
r.post('/:gid/read', async (req, res) => {
  const { gid } = await checkGroup(req);
  await db.query(`INSERT INTO group_chat_reads(group_id, user_id, last_read_at) VALUES($1,$2,now())
    ON CONFLICT (group_id, user_id) DO UPDATE SET last_read_at = now()`, [gid, req.user.id]);
  broadcast(gid, 'read', { user_id: req.user.id, name: req.user.fullName || '', at: new Date().toISOString() });
  res.json({ ok: true });
});

/** Silenciar / activar las notificaciones de este grupo (solo para mí). */
r.post('/:gid/mute', async (req, res) => {
  const { gid } = await checkGroup(req);
  const muted = !!req.body?.muted;
  await db.query(`INSERT INTO group_chat_reads(group_id, user_id, muted) VALUES($1,$2,$3)
    ON CONFLICT (group_id, user_id) DO UPDATE SET muted = $3`, [gid, req.user.id, muted]);
  res.json({ muted });
});

/** «Está escribiendo…» */
r.post('/:gid/typing', async (req, res) => {
  const { gid } = await checkGroup(req);
  broadcast(gid, 'typing', { user_id: req.user.id, name: (req.user.fullName || '').split(' ')[0] });
  res.json({ ok: true });
});

/** Mensajes en vivo (SSE con fetch + Authorization, como la proyección en vivo). */
r.get('/:gid/stream', async (req, res) => {
  const { gid } = await checkGroup(req);
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const client = { res, userId: req.user.id, name: req.user.fullName || '', watch: req.query.watch === '1' };
  const rm = room(gid);
  const wasHere = online(gid).includes(req.user.id);
  rm.add(client);
  send(res, 'hello', { online: online(gid) });
  if (!wasHere) broadcast(gid, 'presence', { online: online(gid) });
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping); rm.delete(client);
    if (!online(gid).includes(req.user.id)) broadcast(gid, 'presence', { online: online(gid) });
  });
});

export default r;
