import express, { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import db, { tx } from '../db.js';
import { auth } from '../middleware/auth.js';
import { bad, clean, isUuid, notFound, normPhone } from '../lib/http.js';
import { isSuper, requireLeader, requireMember } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { friendlyPassword } from '../lib/passwords.js';
import { imageUpload, removeStored, uploadDir } from '../lib/uploads.js';
import path from 'path';
import fs from 'fs';
import os from 'os';
import multer from 'multer';

// Presentaciones para convertir: se guardan un momento en /tmp y se borran después.
const officeUpload = multer({ dest: os.tmpdir(), limits: { fileSize: 95 * 1024 * 1024, files: 1 } });

const r = Router();
r.use(auth);

r.get('/', async (req, res) => {
  const q = await db.query(`
    SELECT g.*, mine.group_role my_role,
      (SELECT count(*)::int FROM group_members gm WHERE gm.group_id=g.id) member_count,
      (SELECT count(*)::int FROM songs s WHERE s.group_id=g.id AND s.status<>'archived') song_count,
      (SELECT min(e.event_date)::text FROM setlists e WHERE e.group_id=g.id AND e.event_date>=current_date) next_event_date
    FROM groups g LEFT JOIN group_members mine ON mine.group_id=g.id AND mine.user_id=$1
    WHERE mine.user_id IS NOT NULL OR ($2 AND g.church_id = $3)
    ORDER BY g.name`, [req.user.id, isSuper(req.user), req.user.church_id]);
  res.json({ items: q.rows.map(g => ({ ...g, my_role: g.my_role || 'leader' })) });
});

r.post('/', async (req, res) => {
  const name = clean(req.body?.name, 160);
  if (!name) throw bad('El nombre del grupo es obligatorio');
  if (!req.user.church_id) throw bad('Tu usuario no pertenece a ninguna iglesia: creá o elegí una iglesia en el panel de SION');
  const g = await tx(async c => {
    const q = await c.query('INSERT INTO groups(name,description,color,created_by,church_id) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [name, clean(req.body?.description, 2000), clean(req.body?.color, 16), req.user.id, req.user.church_id]);
    await c.query("INSERT INTO group_members(group_id,user_id,group_role) VALUES($1,$2,'leader')", [q.rows[0].id, req.user.id]);
    return q.rows[0];
  });
  await audit(req.user, 'group.create', 'group', g.id, g.id, { name });
  res.status(201).json(g);
});

r.get('/:id', async (req, res) => {
  const role = await requireMember(req.user, req.params.id);
  const g = await db.query('SELECT * FROM groups WHERE id=$1', [req.params.id]);
  const members = await db.query(`SELECT u.id, u.full_name, u.email, u.phone, gm.group_role, gm.joined_at
    FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=$1 ORDER BY gm.group_role DESC, u.full_name`, [req.params.id]);
  res.json({ ...g.rows[0], my_role: role, members: members.rows });
});

r.patch('/:id', async (req, res) => {
  await requireLeader(req.user, req.params.id);
  const b = req.body || {};
  const q = await db.query(`UPDATE groups SET name=coalesce($1,name), description=CASE WHEN $2::boolean THEN $3 ELSE description END,
    color=coalesce($4,color), updated_at=now() WHERE id=$5 RETURNING *`,
    [clean(b.name, 160), b.description !== undefined, clean(b.description, 2000), clean(b.color, 16), req.params.id]);
  await audit(req.user, 'group.update', 'group', req.params.id, req.params.id, {});
  res.json(q.rows[0]);
});

r.delete('/:id', async (req, res) => {
  await requireLeader(req.user, req.params.id);
  const files = await db.query(`SELECT sf.storage_name FROM song_files sf JOIN songs s ON s.id=sf.song_id WHERE s.group_id=$1
    UNION ALL SELECT storage_name FROM group_backgrounds WHERE group_id=$1`, [req.params.id]);
  await db.query('DELETE FROM setlists WHERE group_id=$1', [req.params.id]);
  await db.query('DELETE FROM groups WHERE id=$1', [req.params.id]);
  files.rows.forEach(f => removeStored(f.storage_name));
  res.json({ ok: true });
});

/* ---------- Integrantes ---------- */
r.post('/:id/members', async (req, res) => {
  await requireLeader(req.user, req.params.id);
  const email = clean(req.body?.email, 255)?.toLowerCase();
  const fullName = clean(req.body?.full_name, 160);
  const groupRole = req.body?.group_role === 'leader' ? 'leader' : 'member';
  const phone = normPhone(req.body?.phone);
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Ingresá un email válido');
  let tempPassword = null;
  const gc = (await db.query('SELECT church_id FROM groups WHERE id=$1', [req.params.id])).rows[0]?.church_id;
  let u = await db.query('SELECT id, full_name, status, church_id FROM users WHERE lower(email)=$1', [email]);
  let userId = u.rows[0]?.id;
  if (userId && u.rows[0].church_id && gc && u.rows[0].church_id !== gc) throw bad('Ese correo ya está registrado en otra iglesia');
  if (userId && !u.rows[0].church_id && gc) await db.query('UPDATE users SET church_id=$1 WHERE id=$2', [gc, userId]);
  if (!userId) {
    if (!fullName) throw bad('Ese email no tiene cuenta todavía: indicá también el nombre para crearla');
    tempPassword = String(req.body?.password || '').trim() || friendlyPassword();
    if (tempPassword.length < 6) throw bad('La contraseña debe tener al menos 6 caracteres');
    userId = await tx(async c => {
      const n = await c.query("INSERT INTO users(full_name,email,password_hash,status,phone,church_id) VALUES($1,$2,$3,'active',$4,$5) RETURNING id",
        [fullName, email, await bcrypt.hash(tempPassword, 12), phone || null, gc || null]);
      await c.query("INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code='member'", [n.rows[0].id]);
      return n.rows[0].id;
    });
  }
  else if (phone) await db.query('UPDATE users SET phone=$1, updated_at=now() WHERE id=$2', [phone, userId]);
  const ins = await db.query('INSERT INTO group_members(group_id,user_id,group_role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id', [req.params.id, userId, groupRole]);
  if (!ins.rowCount) throw bad('Esa persona ya es integrante del grupo');
  await audit(req.user, 'member.add', 'user', userId, req.params.id, { email });
  const who = await db.query('SELECT full_name, phone FROM users WHERE id=$1', [userId]);
  res.status(201).json({ user_id: userId, email, full_name: who.rows[0].full_name, phone: who.rows[0].phone, temp_password: tempPassword });
});

r.patch('/:id/members/:userId', async (req, res) => {
  await requireLeader(req.user, req.params.id);
  if (req.body?.phone !== undefined) {
    if (!isUuid(req.params.userId)) throw notFound('Integrante no encontrado');
    const m = await db.query('SELECT 1 FROM group_members WHERE group_id=$1 AND user_id=$2', [req.params.id, req.params.userId]);
    if (!m.rowCount) throw notFound('Integrante no encontrado');
    await db.query('UPDATE users SET phone=$1, updated_at=now() WHERE id=$2', [normPhone(req.body.phone), req.params.userId]);
  }
  if (req.body?.password !== undefined) {
    const pw = String(req.body.password || '').trim();
    if (pw.length < 6) throw bad('La contraseña debe tener al menos 6 caracteres');
    if (!isUuid(req.params.userId)) throw notFound('Integrante no encontrado');
    const m = await db.query('SELECT 1 FROM group_members WHERE group_id=$1 AND user_id=$2', [req.params.id, req.params.userId]);
    if (!m.rowCount) throw notFound('Integrante no encontrado');
    await db.query('UPDATE users SET password_hash=$1, updated_at=now() WHERE id=$2', [await bcrypt.hash(pw, 12), req.params.userId]);
  }
  if (req.body?.group_role !== undefined) {
    const role = req.body.group_role === 'leader' ? 'leader' : 'member';
    if (role === 'member') await ensureAnotherLeader(req.params.id, req.params.userId);
    await db.query('UPDATE group_members SET group_role=$1 WHERE group_id=$2 AND user_id=$3', [role, req.params.id, req.params.userId]);
  }
  res.json({ ok: true });
});

r.delete('/:id/members/:userId', async (req, res) => {
  const self = req.params.userId === req.user.id;
  if (self) await requireMember(req.user, req.params.id); else await requireLeader(req.user, req.params.id);
  await ensureAnotherLeader(req.params.id, req.params.userId);
  await db.query('DELETE FROM group_members WHERE group_id=$1 AND user_id=$2', [req.params.id, req.params.userId]);
  await audit(req.user, self ? 'member.leave' : 'member.remove', 'user', req.params.userId, req.params.id, {});
  res.json({ ok: true });
});

async function ensureAnotherLeader(groupId, userId){
  if (!isUuid(userId)) throw notFound('Integrante no encontrado');
  const q = await db.query("SELECT count(*)::int n, bool_or(user_id=$2) target FROM group_members WHERE group_id=$1 AND group_role='leader'", [groupId, userId]);
  if (q.rows[0].target && q.rows[0].n <= 1) throw bad('El grupo debe tener al menos un líder');
}

/* ---------- Actividad ---------- */
r.get('/:id/activity', async (req, res) => {
  await requireMember(req.user, req.params.id);
  const q = await db.query(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at, u.full_name actor
    FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id WHERE a.group_id=$1 ORDER BY a.created_at DESC LIMIT 40`, [req.params.id]);
  res.json({ items: q.rows });
});

/* ---------- Fondos de proyección ---------- */
r.get('/:id/backgrounds', async (req, res) => {
  await requireMember(req.user, req.params.id);
  const q = await db.query('SELECT id, original_name, mime_type, created_at, folder_id, position, storage_name FROM group_backgrounds WHERE group_id=$1 ORDER BY created_at DESC', [req.params.id]);
  // Archivos que ya no están en el disco (p. ej. subidos antes de una migración): se marcan para no proyectarlos.
  for (const row of q.rows) { row.missing = !fs.existsSync(path.join(uploadDir, path.basename(row.storage_name || ''))); delete row.storage_name; }
  const f = await db.query(`SELECT f.id, f.name, f.kind, f.created_at, (SELECT count(*)::int FROM group_backgrounds b WHERE b.folder_id=f.id) files
    FROM media_folders f WHERE f.group_id=$1 ORDER BY lower(f.name)`, [req.params.id]);
  res.json({ items: q.rows, folders: f.rows });
});
r.post('/:id/backgrounds', async (req, res, next) => {
  await requireMember(req.user, req.params.id);
  imageUpload.single('file')(req, res, async err => {
    try {
      if (err) throw err;
      if (!req.file) throw bad('Subí una imagen JPG, PNG o WEBP');
      let folder = null;
      try { folder = await folderOf(req.params.id, req.body?.folder_id || null); } catch (e) { removeStored(req.file.filename); throw e; }
      const p = req.body?.position;
      const pos = p !== undefined && p !== '' && Number.isInteger(Number(p)) ? Number(p) : null;
      const q = await db.query('INSERT INTO group_backgrounds(group_id,storage_name,original_name,mime_type,uploaded_by,folder_id,position) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id, original_name, mime_type, created_at, folder_id, position',
        [req.params.id, req.file.filename, String(req.body?.name || Buffer.from(req.file.originalname, 'latin1').toString('utf8')).slice(0, 200), req.file.mimetype, req.user.id, folder, pos]);
      res.status(201).json(q.rows[0]);
    } catch (e) { next(e); }
  });
});
/** Mover a otra carpeta (folder_id null = sin carpeta) o renombrar. */
r.patch('/:id/backgrounds/:bgId', async (req, res) => {
  await requireMember(req.user, req.params.id);
  if (!isUuid(req.params.bgId)) throw notFound('Imagen no encontrada');
  const sets = [], vals = [];
  if ('folder_id' in (req.body || {})) { vals.push(await folderOf(req.params.id, req.body.folder_id || null)); sets.push(`folder_id=$${vals.length}`); }
  if (req.body?.name) { vals.push(clean(req.body.name, 200)); sets.push(`original_name=$${vals.length}`); }
  if (!sets.length) throw bad('Nada para cambiar');
  vals.push(req.params.bgId, req.params.id);
  const q = await db.query(`UPDATE group_backgrounds SET ${sets.join(',')} WHERE id=$${vals.length - 1} AND group_id=$${vals.length} RETURNING id, original_name, folder_id`, vals);
  if (!q.rowCount) throw notFound('Imagen no encontrada');
  res.json(q.rows[0]);
});

/* ---------- Videos: se suben por partes (los envíos grandes los corta el proxy) ---------- */
const VIDEO_EXT = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-m4v': '.m4v' };
const MAX_VIDEO = 1024 * 1024 * 1024; // 1 GB
const CHUNK = 8 * 1024 * 1024;
const videoUploads = new Map(); // uid → { group, user, file, size, got, mime, name, folder, pos, seen }
setInterval(() => {
  for (const [uid, u] of videoUploads) if (Date.now() - u.seen > 3600e3) { videoUploads.delete(uid); fs.promises.unlink(u.file).catch(() => {}); }
}, 600e3).unref();
r.post('/:id/videos', async (req, res) => {
  await requireMember(req.user, req.params.id);
  const { name, mime, folder_id, position } = req.body || {};
  const size = Number(req.body?.size);
  if (!VIDEO_EXT[mime]) throw bad('Formato de video no admitido: usá MP4 (el más compatible), WEBM o MOV');
  if (!(size > 0)) throw bad('El video está vacío');
  if (size > MAX_VIDEO) throw bad('El video pasa de 1 GB. Achicalo (por ejemplo exportándolo en 1080p) y volvé a subirlo.');
  const folder = await folderOf(req.params.id, folder_id || null);
  const uid = crypto.randomUUID();
  const file = path.join(uploadDir, uid + VIDEO_EXT[mime]);
  await fs.promises.writeFile(file, Buffer.alloc(0));
  const pos = position !== undefined && position !== null && position !== '' && Number.isInteger(Number(position)) ? Number(position) : null;
  videoUploads.set(uid, { group: req.params.id, user: req.user.id, file, size, got: 0, mime, name: clean(name, 200) || 'video', folder, pos, seen: Date.now() });
  res.status(201).json({ uid, chunk: CHUNK });
});
r.put('/:id/videos/:uid', express.raw({ type: () => true, limit: CHUNK + 1024 * 1024 }), async (req, res) => {
  const u = videoUploads.get(req.params.uid);
  if (!u || u.group !== req.params.id || u.user !== req.user.id) throw notFound('La subida venció: volvé a elegir el video');
  const offset = Number(req.query.offset);
  if (offset !== u.got) return res.status(409).json({ error: 'Parte fuera de orden', got: u.got });
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!body.length || u.got + body.length > u.size) throw bad('Parte del video inválida');
  await fs.promises.appendFile(u.file, body);
  u.got += body.length; u.seen = Date.now();
  if (u.got < u.size) return res.json({ got: u.got });
  videoUploads.delete(req.params.uid);
  const q = await db.query('INSERT INTO group_backgrounds(group_id,storage_name,original_name,mime_type,uploaded_by,folder_id,position) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id, original_name, mime_type, created_at, folder_id, position',
    [u.group, path.basename(u.file), u.name, u.mime, u.user, u.folder, u.pos]);
  console.log(`[video] ${req.user.email}: ${u.name} · ${Math.round(u.size / 1048576)} MB`);
  res.status(201).json(q.rows[0]);
});
r.delete('/:id/videos/:uid', async (req, res) => {
  const u = videoUploads.get(req.params.uid);
  if (u && u.user === req.user.id) { videoUploads.delete(req.params.uid); fs.promises.unlink(u.file).catch(() => {}); }
  res.json({ ok: true });
});

/* ---------- Carpetas de archivos ---------- */
const folderName = v => { const n = clean(v, 120); if (!n) throw bad('Poné un nombre a la carpeta'); return n; };
async function folderOf(groupId, fid){
  if (!fid) return null;
  if (!isUuid(fid)) throw notFound('Carpeta no encontrada');
  const q = await db.query('SELECT id FROM media_folders WHERE id=$1 AND group_id=$2', [fid, groupId]);
  if (!q.rowCount) throw notFound('Carpeta no encontrada');
  return fid;
}
r.post('/:id/folders', async (req, res) => {
  await requireMember(req.user, req.params.id);
  const kind = ['pptx', 'pdf'].includes(req.body?.kind) ? req.body.kind : 'folder';
  const q = await db.query('INSERT INTO media_folders(group_id,name,kind,created_by) VALUES($1,$2,$3,$4) RETURNING id, name, kind, created_at',
    [req.params.id, folderName(req.body?.name), kind, req.user.id]);
  res.status(201).json({ ...q.rows[0], files: 0 });
});
r.patch('/:id/folders/:fid', async (req, res) => {
  await requireMember(req.user, req.params.id);
  await folderOf(req.params.id, req.params.fid);
  const q = await db.query('UPDATE media_folders SET name=$1 WHERE id=$2 RETURNING id, name, kind', [folderName(req.body?.name), req.params.fid]);
  res.json(q.rows[0]);
});
/** Borra la carpeta con sus imágenes (?keep=1 deja las imágenes sueltas en la biblioteca). */
r.delete('/:id/folders/:fid', async (req, res) => {
  await requireMember(req.user, req.params.id);
  await folderOf(req.params.id, req.params.fid);
  let removed = 0;
  if (req.query.keep !== '1') {
    const q = await db.query('DELETE FROM group_backgrounds WHERE folder_id=$1 AND group_id=$2 RETURNING storage_name', [req.params.fid, req.params.id]);
    q.rows.forEach(x => removeStored(x.storage_name)); removed = q.rowCount;
  }
  await db.query('DELETE FROM media_folders WHERE id=$1', [req.params.fid]);
  res.json({ ok: true, removed });
});

/** PowerPoint (o Word/Keynote/ODP) → PDF con el conversor interno (Gotenberg). El navegador pasa el PDF a imágenes. */
const OFFICE_URL = process.env.OFFICE_CONVERTER_URL || 'http://sion-office:3000';
r.post('/:id/convert', async (req, res, next) => {
  await requireMember(req.user, req.params.id);
  officeUpload.single('file')(req, res, async err => {
    const tmp = req.file?.path;
    try {
      if (err) throw err.code === 'LIMIT_FILE_SIZE' ? bad('El archivo pasa de 95 MB. Guardalo como PDF en PowerPoint y subí el PDF.') : err;
      if (!req.file) throw bad('Elegí una presentación de PowerPoint (.pptx o .ppt)');
      const ext = (req.file.originalname.match(/\.(pptx|ppt|pps|ppsx|odp|key|docx|doc)$/i) || [])[1];
      if (!ext) throw bad('Formato no admitido: subí .pptx, .ppt, .ppsx u .odp');
      const form = new FormData();
      form.append('files', await fs.openAsBlob(tmp), `presentacion.${ext.toLowerCase()}`);
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 170000);
      let out;
      try { out = await fetch(`${OFFICE_URL}/forms/libreoffice/convert`, { method: 'POST', body: form, signal: ctrl.signal }); }
      catch { throw Object.assign(new Error('El conversor de PowerPoint no responde. Probá de nuevo en un minuto o subí la presentación como PDF.'), { status: 503 }); }
      finally { clearTimeout(t); }
      if (!out.ok) { console.warn(`[convertir] ${out.status} ${(await out.text()).slice(0, 300)}`); throw bad('No se pudo convertir la presentación. Abrila en PowerPoint, guardala como PDF y subí el PDF.'); }
      const buf = Buffer.from(await out.arrayBuffer());
      console.log(`[convertir] ${req.user.email}: ${Buffer.from(req.file.originalname, 'latin1').toString('utf8')} · ${Math.round(req.file.size / 1024)} KB → PDF ${Math.round(buf.length / 1024)} KB`);
      res.set({ 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' }).send(buf);
    } catch (e) { next(e); }
    finally { if (tmp) fs.promises.unlink(tmp).catch(() => {}); }
  });
});
r.delete('/:id/backgrounds/:bgId', async (req, res) => {
  await requireMember(req.user, req.params.id);
  const q = await db.query('DELETE FROM group_backgrounds WHERE id=$1 AND group_id=$2 RETURNING storage_name', [req.params.bgId, req.params.id]);
  if (q.rowCount) removeStored(q.rows[0].storage_name);
  res.json({ ok: true });
});

export default r;
