import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Folder, FolderPlus, X, Upload, Trash2, Radio, ArrowLeft, Pencil, Play, Presentation, FileText, CheckSquare, Square, ImageOff, MoreVertical, FolderInput, Download, Image as ImageIcon, Coffee, Star, Film } from 'lucide-react';
import { api, protectedUrl } from '../api.js';
import { useToast } from '../ui.jsx';
import { ask, askText } from '../lib/dialog.jsx';
import { importFiles, isImage, isPdf, isOffice, isVideo, isVideoItem, videoUrl } from '../lib/media.js';
import { mediaThemeId } from '../lib/themes.js';

function VideoThumb({ id, onClick, title, onBroken, missing }){
  const [url, setUrl] = useState(null);
  const [len, setLen] = useState('');
  const [broken, setBroken] = useState(!!missing);
  useEffect(() => { if (missing) return; let ok = true; videoUrl(id).then(u => ok && setUrl(u)).catch(() => { if (ok) { setBroken(true); onBroken?.(id); } }); return () => { ok = false; }; }, [id]);
  const fail = () => { setBroken(true); onBroken?.(id); };
  const meta = e => { const d = e.currentTarget.duration; if (isFinite(d)) setLen(`${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}`); };
  if (broken) return <button className="mi-img broken" onClick={onClick} title="El archivo de este video ya no está en el servidor: conviene eliminarlo"><ImageOff size={22} /><small>No disponible</small></button>;
  return <button className="mi-img vid" onClick={onClick} title={title}>
    {url && <video src={`${url}#t=1`} muted playsInline preload="metadata" onLoadedMetadata={meta} onError={fail} />}
    <span className="mi-vbadge"><Film size={11} /> Video{len && ` · ${len}`}</span>
  </button>;
}

function Thumb({ id, onClick, title, onBroken, missing }){
  const [url, setUrl] = useState(null);
  const [broken, setBroken] = useState(!!missing);
  useEffect(() => { if (missing) return; let ok = true; protectedUrl(`/files/backgrounds/${id}`).then(u => ok && setUrl(u)).catch(() => { if (ok) { setBroken(true); onBroken?.(id); } }); return () => { ok = false; }; }, [id]);
  if (broken) return <button className="mi-img broken" onClick={onClick} title="El archivo de esta imagen ya no está en el servidor: conviene eliminarla"><ImageOff size={22} /><small>No disponible</small></button>;
  return <button className="mi-img" style={{ backgroundImage: url ? `url(${url})` : 'none' }} onClick={onClick} title={title} />;
}

// Orden de las imágenes sueltas: también es el orden en que se pasan con «Siguiente».
const SORTS = { nombre: 'Por nombre (1, 2, 3…)', subida: 'Como se subieron', recientes: 'Más recientes primero' };
const byName = (a, b) => a.original_name.localeCompare(b.original_name, 'es', { numeric: true, sensitivity: 'base' });
const byDate = (a, b) => String(a.created_at).localeCompare(String(b.created_at)) || byName(a, b);
const byPos = (a, b) => (a.position ?? 1e9) - (b.position ?? 1e9) || byName(a, b);
const sortImages = (list, sort) => [...list].sort(sort === 'recientes' ? (a, b) => byDate(b, a) : sort === 'subida' ? byDate : byName);
const FolderIcon = ({ kind, size = 22 }) => kind === 'pptx' ? <Presentation size={size} /> : kind === 'pdf' ? <FileText size={size} /> : <Folder size={size} />;
const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/bmp,video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov,application/pdf,.pdf,.pptx,.ppt,.ppsx,.pps,.odp';

/** Archivos para proyectar: carpetas, imágenes, PDF y PowerPoint. También fondos, pantalla de espera y logo. */
export default function MediaPanel({ groups, libGroup, setLibGroup, items: raw, folders = [], reload, settings, set, liveImageId, liveIndex, liveCount, onProject, onClear, onClose }){
  const toast = useToast();
  const [folder, setFolder] = useState(null);
  const [sort, setSort] = useState(() => { try { return localStorage.getItem('idd_media_sort') || 'nombre'; } catch { return 'nombre'; } });
  useEffect(() => { try { localStorage.setItem('idd_media_sort', sort); } catch { /* */ } }, [sort]);
  useEffect(() => { setFolder(null); setSel(null); }, [libGroup]);
  const cur = folders.find(f => f.id === folder) || null;
  const items = useMemo(() => folder ? raw.filter(b => b.folder_id === folder).sort(byPos) : sortImages(raw.filter(b => !b.folder_id || !folders.some(f => f.id === b.folder_id)), sort), [raw, folders, folder, sort]);
  const [sel, setSel] = useState(null);          // null = sin modo selección; Set con ids
  const [menu, setMenu] = useState(null);        // { id, up } de la imagen con el menú abierto
  const [broken, setBroken] = useState(() => new Set()); // imágenes cuyo archivo ya no está
  const markBroken = id => setBroken(s => s.has(id) ? s : new Set(s).add(id));
  const [job, setJob] = useState(null);          // { title, step, pct }
  const abort = useRef(null);
  const [drag, setDrag] = useState(false);
  const input = useRef(null);
  const busy = !!job;

  const isBroken = b => b.missing || broken.has(b.id);
  // Al proyectar una carpeta o la biblioteca se saltan los archivos que ya no están en el servidor.
  const project = b => { if (isBroken(b)) { toast('El archivo de esta imagen ya no está en el servidor. Eliminala y volvé a subirla.', 'error'); return; } onProject(b, items.filter(x => !isBroken(x))); };
  async function add(list){
    const files = [...list];
    if (!files.length) return;
    const bad = files.find(f => !isImage(f) && !isVideo(f) && !isPdf(f) && !isOffice(f));
    if (bad) { toast(`"${bad.name}": usá imágenes (JPG, PNG, WEBP), videos (MP4, WEBM, MOV), PDF o PowerPoint`, 'error'); return; }
    if (!libGroup) { toast('Necesitás pertenecer a un grupo para guardar archivos', 'error'); return; }
    abort.current = new AbortController();
    setJob({ title: files.length > 1 ? `${files.length} archivos` : files[0].name, step: 'Empezando…', pct: 0 });
    try {
      const startPos = folder ? Math.max(-1, ...items.map(b => b.position ?? -1)) + 1 : 0;
      const out = await importFiles(libGroup, files, { folderId: folder, startPos, report: setJob, signal: abort.current.signal });
      setJob(j => ({ ...j, step: 'Listo', pct: 100 }));
      await reload();
      const n = out.images;
      toast(out.folders.length === 1 && !folder ? `"${out.folders[0].name}": ${n} ${n === 1 ? 'diapositiva' : 'diapositivas'} listas para proyectar` : out.videos === n ? (n === 1 ? 'Video agregado: listo para proyectar' : `${n} videos agregados`) : `${n} ${n === 1 ? 'archivo agregado' : 'archivos agregados'}`);
      if (out.folders.length === 1 && !folder) setFolder(out.folders[0].id);
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, 'error'); else toast('Importación cancelada; lo que ya se subió quedó guardado');
      await reload();
    } finally { setTimeout(() => setJob(null), 600); abort.current = null; }
  }
  async function newFolder(){
    const name = await askText('Nombre de la carpeta', { placeholder: 'Ej.: Prédica domingo, Avisos, Santa Cena', ok: 'Crear' });
    if (!name?.trim()) return;
    try { const f = await api(`/groups/${libGroup}/folders`, { method: 'POST', body: { name } }); await reload(); setFolder(f.id); }
    catch (e) { toast(e.message, 'error'); }
  }
  async function renameFolder(f){
    const name = await askText('Nuevo nombre de la carpeta', { value: f.name, ok: 'Guardar' });
    if (!name?.trim() || name === f.name) return;
    try { await api(`/groups/${libGroup}/folders/${f.id}`, { method: 'PATCH', body: { name } }); reload(); } catch (e) { toast(e.message, 'error'); }
  }
  async function deleteFolder(f){
    const n = raw.filter(b => b.folder_id === f.id).length;
    if (!(await ask(n ? `¿Eliminar la carpeta "${f.name}" con sus ${n} ${n === 1 ? 'imagen' : 'imágenes'}? No se puede deshacer.` : `¿Eliminar la carpeta "${f.name}"?`, { danger: true, ok: 'Eliminar' }))) return;
    try {
      await api(`/groups/${libGroup}/folders/${f.id}`, { method: 'DELETE' });
      if (raw.some(b => b.folder_id === f.id && b.id === liveImageId)) onClear();
      if (folder === f.id) setFolder(null);
      await reload(); toast('Carpeta eliminada');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function removeMany(ids){
    const list = raw.filter(b => ids.includes(b.id));
    if (!list.length) return;
    if (!(await ask(list.length === 1 ? `¿Eliminar "${list[0].original_name}"? No se puede deshacer.` : `¿Eliminar ${list.length} imágenes? No se puede deshacer.`, { danger: true, ok: 'Eliminar' }))) return;
    try {
      for (const b of list) await api(`/groups/${libGroup}/backgrounds/${b.id}`, { method: 'DELETE' });
      if (list.some(b => b.id === liveImageId)) onClear();
      setSel(null); await reload(); toast(list.length === 1 ? 'Imagen eliminada' : `${list.length} imágenes eliminadas`);
    } catch (e) { toast(e.message, 'error'); reload(); }
  }
  async function moveMany(ids, fid){
    try {
      for (const id of ids) await api(`/groups/${libGroup}/backgrounds/${id}`, { method: 'PATCH', body: { folder_id: fid || null } });
      setSel(null); setMenu(null); await reload();
      toast(`${ids.length === 1 ? 'Imagen movida' : `${ids.length} imágenes movidas`} a ${fid ? `"${folders.find(f => f.id === fid)?.name}"` : 'Sin carpeta'}`);
    } catch (e) { toast(e.message, 'error'); }
  }
  function openMenu(e, b){
    e.stopPropagation();
    if (menu?.id === b.id) { setMenu(null); return; }
    // Se abre hacia arriba si abajo no hay lugar dentro del panel (y arriba sí).
    const r = e.currentTarget.getBoundingClientRect(), p = e.currentTarget.closest('.present-panel')?.getBoundingClientRect();
    const need = isBroken(b) ? 80 : 400;
    setMenu({ id: b.id, up: !!p && p.bottom - r.bottom < need && r.top - p.top > need });
  }
  async function renameImage(b){
    const name = await askText('Nuevo nombre de la imagen', { value: b.original_name, ok: 'Guardar' });
    if (!name?.trim() || name === b.original_name) return;
    try { await api(`/groups/${libGroup}/backgrounds/${b.id}`, { method: 'PATCH', body: { name } }); reload(); } catch (e) { toast(e.message, 'error'); }
  }
  async function download(b){
    try {
      const url = isVideoItem(b) ? (await videoUrl(b.id)) + '&dl=1' : await protectedUrl(`/files/backgrounds/${b.id}`);
      const a = document.createElement('a'); a.href = url; a.download = b.original_name || 'imagen.jpg'; document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { toast(e.message, 'error'); }
  }
  const toggle = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const imgId = b => mediaThemeId(b);
  const moveTargets = [{ id: '', name: 'Sin carpeta' }, ...folders].filter(f => (f.id || null) !== folder);

  return <aside className="present-panel media-panel" onClick={() => menu && setMenu(null)}>
    <div className="pp-head"><b><FolderOpen size={16} /> Archivos</b><button className="icon-btn dark" onClick={onClose}><X size={16} /></button></div>
    {groups?.length > 1 && <label className="pp-row"><span>Biblioteca del grupo</span><select value={libGroup || ''} onChange={e => setLibGroup(e.target.value)}>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}

    {/* Ubicación: Archivos › carpeta */}
    <div className="mf-crumb">
      {folder ? <>
        <button className="mf-back" onClick={() => { setFolder(null); setSel(null); }}><ArrowLeft size={15} /> Archivos</button>
        <span className="mf-cur"><FolderIcon kind={cur?.kind} size={16} /><b title={cur?.name}>{cur?.name || 'Carpeta'}</b></span>
        {cur && <span className="mf-tools"><button title="Cambiar el nombre" onClick={() => renameFolder(cur)}><Pencil size={14} /></button><button title="Eliminar la carpeta" onClick={() => deleteFolder(cur)}><Trash2 size={14} /></button></span>}
      </> : <>
        <span className="mf-cur"><FolderOpen size={16} /><b>Todos los archivos</b></span>
        <button className="btn ghost-dark sm mf-new" onClick={newFolder} disabled={busy}><FolderPlus size={14} /> Nueva carpeta</button>
      </>}
    </div>

    {/* Subir / importar */}
    {job ? <div className="mf-job">
      <div className="mf-job-top"><b title={job.title}>{job.title}</b><span>{job.pct}%</span></div>
      <div className="mf-bar"><i style={{ width: `${job.pct}%` }} /></div>
      <div className="mf-job-bot"><small>{job.step}</small>{job.pct < 100 && <button className="link-btn" onClick={() => abort.current?.abort()}>Cancelar</button>}</div>
    </div> : <div className={`media-drop ${drag ? 'over' : ''}`} onClick={() => input.current?.click()}
      onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
      <Upload size={22} /><b>{folder ? `Subir a "${cur?.name || 'esta carpeta'}"` : 'Subir o importar archivos'}</b>
      <small className="muted">Imágenes, <b>videos</b>, <b>PDF</b> o <b>PowerPoint</b> · arrastralos acá o tocá para buscarlos{!folder && <><br />Cada PDF o PowerPoint queda en su propia carpeta, una imagen por diapositiva</>}</small>
    </div>}
    <input ref={input} type="file" hidden multiple accept={ACCEPT} onChange={e => { add(e.target.files); e.target.value = ''; }} />

    {liveImageId && <div className="pp-foot"><span className="muted small">{liveCount > 1 ? <>Proyectando <b>{liveIndex + 1} de {liveCount}</b> · «Siguiente» o <kbd>→</kbd> pasa a la próxima</> : 'Hay una imagen en el proyector'}</span>
      <button className="btn ghost-dark sm" onClick={onClear}><X size={14} /> Quitar del proyector</button></div>}

    {/* Carpetas */}
    {!folder && folders.length > 0 && <div className="mf-folders">{folders.map(f => <div key={f.id} className={`mf-folder k-${f.kind}`} role="button" tabIndex={0} onClick={() => { setFolder(f.id); setSel(null); }} onKeyDown={e => e.key === 'Enter' && setFolder(f.id)}>
      <span className="mf-ic"><FolderIcon kind={f.kind} /></span>
      <span className="mf-t"><b title={f.name}>{f.name}</b><small>{f.files} {f.files === 1 ? 'archivo' : 'archivos'}{f.kind === 'pptx' ? ' · PowerPoint' : f.kind === 'pdf' ? ' · PDF' : ''}</small></span>
      <span className="mf-acts" onClick={e => e.stopPropagation()}><button title="Cambiar el nombre" onClick={() => renameFolder(f)}><Pencil size={13} /></button><button title="Eliminar" onClick={() => deleteFolder(f)}><Trash2 size={13} /></button></span>
    </div>)}</div>}

    {/* Barra de la lista */}
    {items.length > 0 && <div className="mf-bar-row">
      {folder ? <button className="btn gold sm" onClick={() => project(items[0])}><Play size={14} /> Proyectar desde el inicio</button>
        : <><small className="muted">{folders.length ? 'Sin carpeta' : `${items.length} ${items.length === 1 ? 'imagen' : 'imágenes'}`}</small>
          {items.length > 1 && <select className="mf-sort" value={sort} onChange={e => setSort(e.target.value)}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</>}
      <button className={`btn ghost-dark sm mf-selbtn ${sel ? 'on' : ''}`} onClick={() => setSel(s => s ? null : new Set())}>{sel ? 'Listo' : <><CheckSquare size={14} /> Seleccionar</>}</button>
    </div>}
    {sel && <div className="mf-selbar">
      <button className="link-btn" onClick={() => setSel(new Set(sel.size === items.length ? [] : items.map(b => b.id)))}>{sel.size === items.length ? 'Ninguna' : 'Todas'}</button>
      <span>{sel.size} {sel.size === 1 ? 'seleccionada' : 'seleccionadas'}</span>
      {sel.size > 0 && moveTargets.length > 0 && <label className="mf-move"><FolderInput size={14} /> Mover<select value="" onChange={e => { const v = e.target.value; e.target.value = ''; if (v !== '') moveMany([...sel], v === '-' ? null : v); }}>
        <option value="">Mover a…</option>{moveTargets.map(f => <option key={f.id || '-'} value={f.id || '-'}>{f.name}</option>)}</select></label>}
      {sel.size > 0 && <button className="btn sm mf-del" onClick={() => removeMany([...sel])}><Trash2 size={14} /> Eliminar</button>}
    </div>}

    {items.length ? <div className="media-grid">{items.map((b, n) => <div key={b.id} className={`media-item ${liveImageId === b.id ? 'live' : ''} ${sel?.has(b.id) ? 'picked' : ''}`}>
      <div className="mi-wrap">
        {isVideoItem(b) ? <VideoThumb id={b.id} missing={b.missing} onBroken={markBroken} onClick={() => sel ? toggle(b.id) : project(b)} title="Proyectar el video" /> : <Thumb id={b.id} missing={b.missing} onBroken={markBroken} onClick={() => sel ? toggle(b.id) : project(b)} title="Proyectar a pantalla completa" />}
        {sel && <button className="mi-check" onClick={() => toggle(b.id)}>{sel.has(b.id) ? <CheckSquare size={18} /> : <Square size={18} />}</button>}
        {liveImageId === b.id && <span className="mi-live"><Radio size={11} /> En vivo</span>}
      </div>
      <div className="mi-name" title={b.original_name}><b className="mi-n">{n + 1}</b> {b.original_name}</div>
      {!sel && <div className="mi-acts">
        <button className="mi-go" onClick={() => project(b)} title="Proyectar a pantalla completa; con «Siguiente» se pasan las demás en este orden"><Radio size={11} /> Proyectar</button>
        <button className={`mi-more ${menu?.id === b.id ? 'on' : ''}`} onClick={e => openMenu(e, b)} title="Más opciones"><MoreVertical size={14} /></button>
        {menu?.id === b.id && <div className={`mi-menu ${menu.up ? 'up' : ''}`} onClick={e => e.stopPropagation()}>
          {isBroken(b) ? <p className="mi-menu-note">El archivo de esta imagen ya no está en el servidor. Eliminala de la biblioteca.</p> : <>
            <button onClick={() => { setMenu(null); project(b); }}><Radio size={14} /> Proyectar</button>
            <button onClick={() => { setMenu(null); renameImage(b); }}><Pencil size={14} /> Cambiar el nombre</button>
            <hr />
            <button className={settings.theme === imgId(b) ? 'on' : ''} onClick={() => { set({ theme: imgId(b), overlay: null }); setMenu(null); }}><ImageIcon size={14} /> Fondo de la letra</button>
            <button className={settings.standbyTheme === imgId(b) ? 'on' : ''} onClick={() => { set({ standbyTheme: imgId(b) }); setMenu(null); }}><Coffee size={14} /> Fondo de la pantalla de espera</button>
            {!isVideoItem(b) && <button className={settings.logoImage === b.id ? 'on' : ''} onClick={() => { set({ logoImage: settings.logoImage === b.id ? '' : b.id }); setMenu(null); }}><Star size={14} /> {settings.logoImage === b.id ? 'Dejar de usar como logo' : 'Usar como logo'}</button>}
            <hr />
            {moveTargets.length > 0 && <label className="mi-menu-move"><FolderInput size={14} /> Mover a otra carpeta<select value="" onChange={e => { const v = e.target.value; if (v !== '') moveMany([b.id], v === '-' ? null : v); }}>
              <option value="">Elegir carpeta</option>{moveTargets.map(f => <option key={f.id || '-'} value={f.id || '-'}>{f.name}</option>)}</select></label>}
            <button onClick={() => { setMenu(null); download(b); }}><Download size={14} /> Descargar</button>
          </>}
          <button className="danger" onClick={() => { setMenu(null); removeMany([b.id]); }}><Trash2 size={14} /> Eliminar</button>
        </div>}
      </div>}
    </div>)}</div> : !job && <p className="muted small mf-empty">{folder ? 'Esta carpeta está vacía. Subí imágenes, un PDF o un PowerPoint.' : folders.length ? '' : 'Todavía no hay archivos. Creá una carpeta (por ejemplo «Prédica del domingo») y subí imágenes, un PDF o una presentación de PowerPoint.'}</p>}
    <p className="muted small">Para una <b>prédica</b>: importá el PowerPoint o el PDF, abrí su carpeta y tocá <b>Proyectar desde el inicio</b>; con «Siguiente», <kbd>→</kbd> o el control remoto pasás de diapositiva. <kbd>Esc</kbd> vuelve a la letra.</p>
  </aside>;
}
