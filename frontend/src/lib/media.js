// Archivos para proyectar: subida con progreso, PDF y PowerPoint → una imagen por página/diapositiva.
import { api, session, ApiError } from '../api.js';
import { prepareImage } from './themes.js';

/** POST con progreso de subida (fetch no lo informa). onProgress recibe 0..1. */
function xhr(path, form, { onProgress, responseType = 'json', signal, method = 'POST', type } = {}){
  return new Promise((ok, fail) => {
    const x = new XMLHttpRequest();
    x.open(method, '/api' + path);
    if (type) x.setRequestHeader('Content-Type', type);
    if (session.token) x.setRequestHeader('Authorization', `Bearer ${session.token}`);
    x.responseType = responseType;
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.upload.onload = () => onProgress?.(1);
    x.onload = async () => {
      if (x.status >= 200 && x.status < 300) return ok(x.response);
      let msg = `Error ${x.status}`;
      try { const d = responseType === 'json' ? x.response : JSON.parse(await x.response.text()); if (d?.error) msg = d.error; } catch { /* */ }
      if (x.status === 413) msg = 'El archivo es demasiado grande para subirlo.';
      fail(new ApiError(x.status, msg));
    };
    x.onerror = () => fail(new ApiError(0, 'Se cortó la conexión mientras se subía el archivo.'));
    x.onabort = () => fail(Object.assign(new Error('Cancelado'), { name: 'AbortError' }));
    signal?.addEventListener('abort', () => x.abort());
    x.send(form);
  });
}

export const isImage = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name);
export const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isOffice = f => /\.(pptx?|ppsx?|odp|key)$/i.test(f.name);
const VIDEO_TYPES = { mp4: 'video/mp4', m4v: 'video/x-m4v', webm: 'video/webm', mov: 'video/quicktime' };
export const videoMime = f => (/^video\/(mp4|webm|quicktime|x-m4v)$/.test(f.type) && f.type) || VIDEO_TYPES[(f.name.match(/\.(\w+)$/) || [])[1]?.toLowerCase()] || null;
export const isVideo = f => /^video\//.test(f.type) || !!videoMime(f);
export const isVideoItem = b => /^video\//.test(b?.mime_type || '');

/** Sube un video por partes de 8 MB (los envíos grandes los corta el proxy). onProgress 0..1. */
export async function uploadVideo(groupId, file, { folderId, position, onProgress, signal } = {}){
  const mime = videoMime(file);
  if (!mime) throw new Error(`"${file.name}": formato de video no admitido. Usá MP4 (el más compatible), WEBM o MOV.`);
  const start = await api(`/groups/${groupId}/videos`, { method: 'POST', body: { name: file.name, size: file.size, mime, folder_id: folderId || null, position: position ?? null } });
  let off = 0, row = null;
  try {
    while (off < file.size) {
      if (signal?.aborted) throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
      const part = file.slice(off, off + start.chunk);
      const base = off;
      const d = await xhr(`/groups/${groupId}/videos/${start.uid}?offset=${off}`, part, { method: 'PUT', type: 'application/octet-stream', signal,
        onProgress: p => onProgress?.((base + p * part.size) / file.size) });
      off += part.size;
      if (d?.id) row = d;
    }
  } catch (e) { api(`/groups/${groupId}/videos/${start.uid}`, { method: 'DELETE' }).catch(() => {}); throw e; }
  return row;
}

/** Enlace para reproducir un video (el TV vinculado por código usa su propio canal). */
const links = new Map();
export function videoUrl(id){
  const tv = typeof window !== 'undefined' && window.__sionTv;
  if (tv) return Promise.resolve(`/api/tv/${tv.id}/bg/${id}?s=${encodeURIComponent(tv.secret)}`);
  const hit = links.get(id);
  if (hit && hit.t > Date.now() - 6 * 3600e3) return hit.p;
  const p = api(`/files/backgrounds/${id}/link`).then(d => d.url);
  links.set(id, { p, t: Date.now() }); p.catch(() => links.delete(id));
  return p;
}
export const baseName = n => n.replace(/\.[^.]+$/, '');

/** Sube una imagen (ya preparada) a la biblioteca del grupo. */
export async function uploadImage(groupId, file, { folderId, position, name, onProgress, signal } = {}){
  const form = new FormData();
  form.append('file', file);
  if (folderId) form.append('folder_id', folderId);
  if (position != null) form.append('position', String(position));
  form.append('name', name || file.name); // el nombre va aparte: así llegan bien los acentos
  return xhr(`/groups/${groupId}/backgrounds`, form, { onProgress, signal });
}

let pdfjsP = null;
async function pdfjs(){
  return pdfjsP ??= (async () => {
    const lib = await import('pdfjs-dist');
    const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  })();
}
/** Abre un PDF (archivo o bytes) y devuelve { pages, render(n) → File JPG de 1920 px }. */
export async function openPdf(data, name){
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: data instanceof Blob ? await data.arrayBuffer() : data }).promise;
  return {
    pages: doc.numPages,
    async render(n){
      const page = await doc.getPage(n);
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(4, 1920 / Math.max(v1.width, v1.height));
      const v = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.round(v.width); c.height = Math.round(v.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: v }).promise;
      page.cleanup();
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
      c.width = c.height = 0;
      const label = `${name} · ${String(n).padStart(2, '0')}`;
      return new File([blob], `${label}.jpg`, { type: 'image/jpeg' });
    },
    close(){ doc.destroy(); }
  };
}

/**
 * Importa archivos a una carpeta (o crea una por cada PDF/PowerPoint si no se indica).
 * report({ title, step, pct }) informa el avance total (0..100).
 */
export async function importFiles(groupId, files, { folderId = null, startPos = 0, report = () => {}, signal } = {}){
  const list = [...files];
  const out = { images: 0, folders: [] };
  // Peso de cada archivo en la barra: las presentaciones valen más (conversión + varias páginas).
  const weights = list.map(f => isVideo(f) ? Math.max(2, Math.min(12, f.size / 20e6)) : isImage(f) ? 1 : isPdf(f) ? 4 : 6);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let done = 0;
  const pct = frac => Math.min(100, Math.round(((done + frac) / total) * 100));
  let pos = startPos;
  for (let i = 0; i < list.length; i++) {
    if (signal?.aborted) break;
    const f = list[i], w = weights[i];
    const title = list.length > 1 ? `${f.name} (${i + 1} de ${list.length})` : f.name;
    if (isVideo(f)) {
      await uploadVideo(groupId, f, { folderId, position: folderId ? pos++ : null, signal, onProgress: p => report({ title, step: `Subiendo el video… ${Math.round(p * 100)}%`, pct: pct(p * w) }) });
      out.images++; out.videos = (out.videos || 0) + 1;
    } else if (isImage(f)) {
      report({ title, step: 'Preparando la imagen…', pct: pct(0) });
      const img = await prepareImage(f);
      await uploadImage(groupId, img, { folderId, position: folderId ? pos++ : null, signal, onProgress: p => report({ title, step: 'Subiendo…', pct: pct(p * w) }) });
      out.images++;
    } else if (isPdf(f) || isOffice(f)) {
      let pdfData = f;
      if (isOffice(f)) {
        const form = new FormData(); form.append('file', f);
        pdfData = await xhr(`/groups/${groupId}/convert`, form, { responseType: 'blob', signal, onProgress: p => report({ title, step: p < 1 ? `Subiendo la presentación… ${Math.round(p * 100)}%` : 'Convirtiendo las diapositivas…', pct: pct(p * w * 0.3) }) });
        report({ title, step: 'Convirtiendo las diapositivas…', pct: pct(w * 0.3) });
      }
      report({ title, step: 'Abriendo el documento…', pct: pct(isOffice(f) ? w * 0.3 : 0) });
      const doc = await openPdf(pdfData, baseName(f.name));
      let target = folderId, p0 = pos;
      if (!target) {
        const fo = await api(`/groups/${groupId}/folders`, { method: 'POST', body: { name: baseName(f.name).slice(0, 120), kind: isPdf(f) ? 'pdf' : 'pptx' } });
        target = fo.id; p0 = 0; out.folders.push(fo);
      }
      const base = isOffice(f) ? w * 0.3 : 0, span = w - base;
      try {
        for (let n = 1; n <= doc.pages; n++) {
          if (signal?.aborted) break;
          const label = isOffice(f) ? 'diapositiva' : 'página';
          report({ title, step: `Preparando ${label} ${n} de ${doc.pages}…`, pct: pct(base + span * (n - 1) / doc.pages) });
          const img = await doc.render(n);
          await uploadImage(groupId, img, { folderId: target, position: p0 + n - 1, signal,
            onProgress: q => report({ title, step: `Subiendo ${label} ${n} de ${doc.pages}…`, pct: pct(base + span * (n - 1 + q) / doc.pages) }) });
          out.images++;
        }
      } finally { doc.close(); }
      if (folderId) pos = p0 + doc.pages;
    } else {
      throw new Error(`"${f.name}": formato no admitido. Usá imágenes, videos, PDF o PowerPoint.`);
    }
    done += w;
    report({ title, step: 'Listo', pct: pct(0) });
  }
  return out;
}
