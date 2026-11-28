import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, FolderOpen, Loader2, Music2, X } from 'lucide-react';
import { api } from '../api.js';

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Buscador para sumar canciones a la proyección (del cancionero o desde un archivo de la computadora). */
export default function SongPicker({ onPick, onFiles, accept, inSet = [], preferGroup = null }){
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [all, setAll] = useState(null);
  const ref = useRef(null);
  const fileRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    if (!all) api('/songs').then(d => setAll(d.items)).catch(() => setAll([]));
    const close = e => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = e => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  // La misma canción suele estar en el cancionero de varios grupos: se muestra una sola vez, la del grupo que
  // proyecta (o la que ya está en la lista), con los otros grupos que también la tienen.
  const unique = useMemo(() => {
    const by = new Map();
    const rank = s => (inSet.includes(s.id) ? 2 : 0) + (preferGroup && s.group_id === preferGroup ? 1 : 0);
    for (const s of all || []) {
      const k = norm(s.title).replace(/[^a-z0-9]+/g, ' ').trim();
      const cur = by.get(k);
      if (!cur) by.set(k, { ...s, others: [] });
      else if (rank(s) > rank(cur)) by.set(k, { ...s, others: [...cur.others, cur.group_name] });
      else cur.others.push(s.group_name);
    }
    return [...by.values()].sort((a, b) => (b.group_id === preferGroup) - (a.group_id === preferGroup) || a.title.localeCompare(b.title, 'es'));
  }, [all, preferGroup, inSet.join()]);
  const items = useMemo(() => unique.filter(s => !q || norm(`${s.title} ${s.author} ${s.group_name}`).includes(norm(q))).slice(0, 80), [unique, q]);
  return <div className="sp-picker" ref={ref}>
    <button className={`sp-add ${open ? 'on' : ''}`} onClick={() => setOpen(o => !o)}>{open ? <X size={16} /> : <Plus size={16} />} Agregar canción</button>
    {open && <div className="sp-menu">
      <div className="sp-search"><Search size={15} /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar en el cancionero…" onKeyDown={e => { if (e.key === 'Enter' && items[0]) { onPick(items[0].id); setOpen(false); setQ(''); } }} /></div>
      <div className="sp-list">
        {!all && <div className="sp-empty"><Loader2 className="spin" size={16} /> Cargando…</div>}
        {all && !items.length && <div className="sp-empty">No se encontraron canciones</div>}
        {items.map(s => { const added = inSet.includes(s.id); return <button key={s.id} className={added ? 'added' : ''} onClick={() => { onPick(s.id); setOpen(false); setQ(''); }}>
          <Music2 size={15} /><span className="grow"><b>{s.title}</b><small>{[s.author, s.group_name].filter(Boolean).join(' · ')}{s.others.length ? ` (también en ${[...new Set(s.others)].filter(x => x !== s.group_name).join(', ') || 'otra copia'})` : ''}</small></span>
          {s.original_key && <em>{s.original_key}</em>}{added && <i>en la lista</i>}
        </button>; })}
      </div>
      <button className="sp-file" onClick={() => fileRef.current?.click()}><FolderOpen size={15} /> Abrir de la computadora (.txt, ChordPro)…</button>
      <input ref={fileRef} type="file" hidden multiple accept={accept} onChange={e => { onFiles(e.target.files); e.target.value = ''; setOpen(false); }} />
    </div>}
  </div>;
}
