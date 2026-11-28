import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, X, Upload, Trash2, Radio, Loader2 } from 'lucide-react';
import { api, protectedUrl } from '../api.js';
import { useToast } from '../ui.jsx';
import { prepareImage } from '../lib/themes.js';
import { ask } from '../lib/dialog.jsx';

/** Sube imágenes de la computadora a la biblioteca del grupo (quedan para todos los integrantes). */
export async function uploadImages(groupId, files){
  const out = [];
  for (const f of files) {
    const form = new FormData(); form.append('file', await prepareImage(f));
    out.push(await api(`/groups/${groupId}/backgrounds`, { method: 'POST', form }));
  }
  return out;
}

function Thumb({ id, onClick, title }){
  const [url, setUrl] = useState(null);
  useEffect(() => { protectedUrl(`/files/backgrounds/${id}`).then(setUrl).catch(() => {}); }, [id]);
  return <button className="mi-img" style={{ backgroundImage: url ? `url(${url})` : 'none' }} onClick={onClick} title={title} />;
}

/** Imágenes: proyectar a pantalla completa (avisos, flyers, fotos), usar de fondo, de pantalla de espera o como logo. */
// Orden de la galería: también es el orden en que se pasan las imágenes con «Siguiente» (prédicas: Diapositiva1, 2, 3… 10).
const SORTS = { nombre: 'Por nombre (1, 2, 3…)', subida: 'Como se subieron', recientes: 'Más recientes primero' };
const byName = (a, b) => a.original_name.localeCompare(b.original_name, 'es', { numeric: true, sensitivity: 'base' });
const byDate = (a, b) => String(a.created_at).localeCompare(String(b.created_at)) || byName(a, b);
const sortImages = (list, sort) => [...list].sort(sort === 'recientes' ? (a, b) => byDate(b, a) : sort === 'subida' ? byDate : byName);

export default function MediaPanel({ groups, libGroup, setLibGroup, items: raw, reload, settings, set, liveImageId, liveIndex, liveCount, onProject, onClear, onClose }){
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState(() => { try { return localStorage.getItem('idd_media_sort') || 'nombre'; } catch { return 'nombre'; } });
  useEffect(() => { try { localStorage.setItem('idd_media_sort', sort); } catch { /* */ } }, [sort]);
  const items = useMemo(() => sortImages(raw, sort), [raw, sort]);
  // Proyectar una imagen arma la secuencia con toda la galería, en el orden que se ve.
  const project = b => onProject(b, items);
  const [drag, setDrag] = useState(false);
  const input = useRef(null);
  async function add(list){
    const files = [...list].filter(f => f.type.startsWith('image/'));
    if (!files.length) { toast('Elegí imágenes (JPG, PNG o WEBP)', 'error'); return; }
    if (!libGroup) { toast('Necesitás pertenecer a un grupo para guardar imágenes', 'error'); return; }
    setBusy(true);
    try { const up = await uploadImages(libGroup, files); toast(up.length > 1 ? `${up.length} imágenes agregadas` : 'Imagen agregada'); await reload(); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }
  async function remove(b){
    if (!(await ask(`¿Quitar "${b.original_name}" de la biblioteca del grupo?`))) return;
    try { await api(`/groups/${libGroup}/backgrounds/${b.id}`, { method: 'DELETE' }); if (liveImageId === b.id) onClear(); reload(); } catch (e) { toast(e.message, 'error'); }
  }
  const imgId = b => 'img:' + b.id;
  return <aside className="present-panel">
    <div className="pp-head"><b><ImageIcon size={16} /> Imágenes</b><button className="icon-btn dark" onClick={onClose}><X size={16} /></button></div>
    {groups?.length > 1 && <label className="pp-row"><span>Biblioteca</span><select value={libGroup || ''} onChange={e => setLibGroup(e.target.value)}>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}
    <div className={`media-drop ${drag ? 'over' : ''}`} onClick={() => !busy && input.current?.click()}
      onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
      {busy ? <><Loader2 className="spin" size={22} /> Subiendo…</> : <><Upload size={22} /><b>Subir imágenes de la computadora</b><small className="muted">Arrastralas acá o tocá para buscarlas · JPG, PNG, WEBP</small></>}
      <input ref={input} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/gif,image/bmp" onChange={e => { add(e.target.files); e.target.value = ''; }} />
    </div>
    {items.length > 1 && <label className="pp-row"><span>Orden</span><select value={sort} onChange={e => setSort(e.target.value)}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
    {liveImageId && <div className="pp-foot"><span className="muted small">{liveCount > 1 ? <>Proyectando la imagen <b>{liveIndex + 1} de {liveCount}</b> · <kbd>→</kbd> o «Siguiente» pasa a la próxima</> : 'Hay una imagen en el proyector'}</span>
      <button className="btn ghost-dark sm" onClick={onClear}><X size={14} /> Quitar del proyector</button></div>}
    {items.length ? <div className="media-grid">{items.map((b, n) => <div key={b.id} className={`media-item ${liveImageId === b.id ? 'live' : ''}`}>
      <Thumb id={b.id} onClick={() => project(b)} title="Proyectar a pantalla completa" />
      <div className="mi-name" title={b.original_name}><b className="mi-n">{n + 1}</b> {b.original_name}</div>
      <div className="mi-acts">
        <button onClick={() => project(b)} title="Proyectar a pantalla completa; con «Siguiente» se pasan las demás imágenes en este orden"><Radio size={11} /> Proyectar</button>
        <button className={settings.theme === imgId(b) ? 'on' : ''} onClick={() => set({ theme: imgId(b), overlay: null })} title="Usar como fondo de la letra">Fondo</button>
        <button className={settings.standbyTheme === imgId(b) ? 'on' : ''} onClick={() => set({ standbyTheme: imgId(b) })} title="Usar como fondo de la pantalla de espera">Espera</button>
        <button className={settings.logoImage === b.id ? 'on' : ''} onClick={() => set({ logoImage: settings.logoImage === b.id ? '' : b.id })} title="Usar como logo (pantalla de espera, fondo con logo y esquina)">Logo</button>
        <button onClick={() => remove(b)} title="Quitar de la biblioteca"><Trash2 size={11} /></button>
      </div>
    </div>)}</div> : <p className="muted small">Todavía no hay imágenes. Subí fotos de la iglesia, paisajes, avisos o el logo. Quedan guardadas en el grupo para todos los integrantes.</p>}
    <p className="muted small">Para una <b>prédica</b>: exportá las diapositivas como imágenes (Diapositiva1, Diapositiva2…), subilas todas juntas y proyectá la primera; con <kbd>→</kbd>, «Siguiente» o el control remoto pasás a la próxima. <kbd>Esc</kbd> vuelve a la letra.</p>
    <p className="muted small">Ideal: imágenes horizontales de 1920×1080. Las grandes se achican solas antes de subir.</p>
  </aside>;
}
