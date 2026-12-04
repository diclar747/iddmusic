// Enlaces firmados a los archivos de la biblioteca (videos): el elemento <video> no puede mandar el token de
// sesión, y así el navegador los reproduce por partes (Range) sin descargar el archivo entero.
import crypto from 'crypto';
import path from 'path';
import db from '../db.js';
import { uploadDir } from './uploads.js';

const TTL = 12 * 3600; // segundos
const sig = (id, exp) => crypto.createHmac('sha256', process.env.JWT_SECRET || 'sion').update(`media:${id}:${exp}`).digest('base64url').slice(0, 32);

export function mediaLink(id){
  const exp = Math.floor(Date.now() / 1000) + TTL;
  return `/api/media/${id}?e=${exp}&s=${sig(id, exp)}`;
}

/** GET /api/media/:id?e=&s= (sin sesión; válido 12 horas). ?dl=1 descarga. */
export async function serveMedia(req, res){
  const { id } = req.params, exp = Number(req.query.e), s = String(req.query.s || '');
  const a = Buffer.from(s), b = Buffer.from(sig(id, exp));
  const ok = /^[0-9a-f-]{36}$/i.test(id) && exp > Date.now() / 1000 && a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) return res.status(403).json({ error: 'Enlace vencido: volvé a abrir el archivo' });
  const q = await db.query('SELECT storage_name, original_name, mime_type FROM group_backgrounds WHERE id=$1', [id]);
  if (!q.rowCount) return res.status(404).json({ error: 'Archivo no encontrado' });
  const row = q.rows[0];
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (req.query.dl === '1') res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
  res.sendFile(path.join(uploadDir, path.basename(row.storage_name)), err => { if (err && !res.headersSent) res.status(404).end(); });
}
