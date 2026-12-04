import React, { useMemo, useRef, useState } from 'react';
import { Upload, X, LayoutTemplate, Flame, Image as ImageIcon, Type, Sparkles, Church as ChurchIcon, Star, Timer } from 'lucide-react';
import Stage from './Stage.jsx';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';
import { setChurch } from './TopBar.jsx';
import { THEMES, FONTS, themeById, prepareImage, mediaThemeId } from '../lib/themes.js';
import { LAYOUTS, MARK_STYLES, MARK_COLORS, PRESETS, VERSES, LAYOUT_TEXT, COUNT_STYLES, COUNT_MINUTES, countActive, applyDesign, standbySlide, churchStage, withChurchTexts, churchImageId, markColorOf, layoutOf } from '../lib/standby.js';
import { ask } from '../lib/dialog.jsx';

const CHURCH_IMGS = 'Imágenes de la iglesia', GROUP_IMGS = 'Mis imágenes';
const BG_SLIDE = { kind: 'standby', layout: 'fondo' };

/** Miniatura clicable de un diseño o fondo. */
const Thumb = React.memo(function Thumb({ t, on, onClick, label, children, slide = BG_SLIDE, settings }){
  return <button type="button" className={`sbx-thumb ${on ? 'on' : ''}`} onClick={onClick} title={label}>
    <Stage slide={slide} theme={t} settings={settings} animate={false} /><span>{label}</span>{children}</button>;
});

/** Fondo de la pantalla de espera ('same' = el mismo de la letra). */
export const standbyThemeOf = (s, theme, uploaded = [], churchImages = []) => s.standbyTheme === 'same' && theme ? theme : themeById(s.standbyTheme === 'same' ? s.theme : s.standbyTheme, uploaded, churchImages);

/**
 * Editor de la pantalla de espera. `value` son los ajustes tal como se guardan (textos vacíos = los de la iglesia);
 * `onChange(patch)` recibe solo lo que cambia.
 */
/** Cuenta regresiva: arranque rápido (solo en Proyectar), estilo con vista previa en vivo y textos. */
function CountSection({ value, onChange, current, theme, onCount }){
  const [demo] = useState(() => ({ until: Date.now() + 4 * 60000 + 32000, from: Date.now() - 90000 }));
  const [at, setAt] = useState('');
  const active = countActive(value);
  return <>
    <div className="sbx-h"><Timer size={14} /> Cuenta regresiva</div>
    {onCount ? <>
      <div className="sbx-chips">{COUNT_MINUTES.map(m => <button type="button" key={m} onClick={() => onCount(m)}>{m} min</button>)}
        {active && <button type="button" className="on" onClick={() => onChange({ countUntil: 0, countFrom: 0 })}>Detener</button>}</div>
      <div className="sbx-actions"><input type="time" value={at} onChange={e => setAt(e.target.value)} style={{ maxWidth: 140 }} />
        <button type="button" className="btn sm ghost-dark" disabled={!at} onClick={() => onCount(at)}>Hasta esa hora</button></div>
      <p className="sbx-note">Se muestra al instante en la pantalla de espera (proyector y TV), con el fondo y el logo de este diseño. También desde el botón <b>Cuenta regresiva</b> debajo de la vista previa.</p>
    </> : <p className="sbx-note">Se inicia en Proyectar con «Empieza en 5, 10, 15… minutos», o con el modelo «Cuenta regresiva» a una hora fija. Acá elegís cómo se ve.</p>}
    <div className="sbx-grid small">{COUNT_STYLES.map(c => { const s = { ...current, countStyle: c.id }; return <Thumb key={c.id} t={theme} slide={{ ...standbySlide(s), count: demo }} settings={s} label={c.name}
      on={(value.countStyle || 'grande') === c.id} onClick={() => onChange({ countStyle: c.id })} />; })}</div>
    <div className="sbx-two">
      <div className="sbx-row"><label>Texto arriba</label><input type="text" value={value.countText || ''} onChange={e => onChange({ countText: e.target.value })} placeholder="Comenzamos en" maxLength={60} /></div>
      <div className="sbx-row"><label>Al llegar a cero</label><input type="text" value={value.countEnd || ''} onChange={e => onChange({ countEnd: e.target.value })} placeholder="¡Comenzamos!" maxLength={60} /></div>
    </div>
  </>;
}

export default function StandbyEditor({ value, onChange, church, uploaded = [], dark = false, lyricsTheme = null, onUploadGroup, hidePreview = false, designs = null, onPickDesign, onRemoveDesign, defaultId = '', onCount }){
  const toast = useToast();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const images = church?.images || [];
  const canUpload = !!church?.can_edit && !!church?.id;
  const stageBase = useMemo(() => churchStage(church), [church]);
  const view = v => withChurchTexts({ ...v, ...stageBase }, church);
  const current = view(value);
  const theme = standbyThemeOf(value, lyricsTheme, uploaded, images);
  const layout = layoutOf(value);

  const groups = useMemo(() => {
    const g = ['Iglesia', CHURCH_IMGS];
    if (uploaded.length || onUploadGroup) g.push(GROUP_IMGS);
    THEMES.forEach(t => { if (!g.includes(t.group)) g.push(t.group); });
    return g;
  }, [uploaded.length, !!onUploadGroup]);
  const [cat, setCat] = useState(() => value.standbyTheme?.startsWith('cimg:') ? CHURCH_IMGS : /^(img|vid):/.test(value.standbyTheme || '') ? GROUP_IMGS : (themeById(value.standbyTheme).group || 'Iglesia'));

  async function upload(files){
    const list = [...files].filter(f => f.type.startsWith('image/')).slice(0, 10);
    if (!list.length) return;
    setBusy(true);
    try {
      const form = new FormData();
      for (const f of list) form.append('files', await prepareImage(f));
      const c = await api('/church/images', { method: 'POST', form });
      setChurch(c);
      const added = c.images.slice(-list.length);
      if (added[0]) onChange({ standbyTheme: churchImageId(c, added[0]) });
      setCat(CHURCH_IMGS);
      toast(list.length > 1 ? `${list.length} imágenes agregadas a la librería de la iglesia` : 'Imagen agregada a la librería de la iglesia');
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }
  async function removeImage(img){
    if (!(await ask(`¿Quitar "${img.name}" de la librería de la iglesia?`, { danger: true, ok: 'Quitar' }))) return;
    try {
      const c = await api(`/church/images/${img.id}`, { method: 'DELETE' }); setChurch(c);
      if (value.standbyTheme === churchImageId(church, img)) onChange({ standbyTheme: 'iglesia' });
    } catch (e) { toast(e.message, 'error'); }
  }

  // Las miniaturas de fondos no cambian con los textos: usan solo el logo/colores de la iglesia.
  const bgSettings = useMemo(() => ({ ...stageBase, standbyMark: value.standbyMark, standbyMarkColor: value.standbyMarkColor }), [stageBase, value.standbyMark, value.standbyMarkColor]);
  const bgList = cat === CHURCH_IMGS ? images.map(i => themeById(churchImageId(church, i), [], images))
    : cat === GROUP_IMGS ? uploaded.map(b => themeById(mediaThemeId(b), uploaded))
    : THEMES.filter(t => t.group === cat);
  const color = markColorOf(value.standbyMarkColor, current);
  const textLabel = { bienvenida: 'Mensaje grande', versiculo: 'Versículo', cuenta: 'Texto sobre la cuenta', marco: 'Mensaje (opcional)', banda: 'Mensaje arriba (opcional)' }[layout];

  return <div className={`sbx ${dark ? 'dark' : ''}`}>
    {!hidePreview && <div className="sbx-preview"><Stage slide={standbySlide(current)} theme={theme} settings={current} /></div>}

    {designs?.length > 0 && <>
      <div className="sbx-h"><ChurchIcon size={14} /> Diseños de la iglesia</div>
      <div className="sbx-grid">{designs.map(d => { const s = view({ ...value, ...applyDesign(d) }); return <Thumb key={d.id} t={standbyThemeOf(s, lyricsTheme, uploaded, images)} slide={standbySlide(s)} settings={s} label={d.name} onClick={() => onPickDesign ? onPickDesign(d) : onChange(applyDesign(d))}>
        {d.id === defaultId && <i className="badge"><Star size={10} /> Predeterminado</i>}
        {onRemoveDesign && <i role="button" className="x" title="Eliminar diseño" onClick={e => { e.stopPropagation(); onRemoveDesign(d); }}><X size={13} /></i>}
      </Thumb>; })}</div>
    </>}

    <div className="sbx-h"><Sparkles size={14} /> Diseños listos</div>
    <div className="sbx-grid">{PRESETS.map(p => { const s = view({ ...value, ...applyDesign(p) }); return <Thumb key={p.id} t={standbyThemeOf(s, lyricsTheme)} slide={standbySlide(s)} settings={s} label={p.name} onClick={() => onChange(applyDesign(p))} />; })}</div>

    <div className="sbx-h"><LayoutTemplate size={14} /> Modelo</div>
    <div className="sbx-grid small">{LAYOUTS.map(l => { const s = { ...current, standbyLayout: l.id }; return <Thumb key={l.id} t={theme} slide={standbySlide(s)} settings={s} on={layout === l.id} label={l.name}
      onClick={() => onChange({ standbyLayout: l.id, standbyMode: ['fondo', 'negro'].includes(l.id) ? l.id : 'logo' })} />; })}</div>

    {!['fondo', 'negro'].includes(layout) && <>
      <div className="sbx-h"><Flame size={14} /> Logo</div>
      <label className="sbx-check"><input type="checkbox" checked={value.standbyLogo !== false} onChange={e => onChange({ standbyLogo: e.target.checked })} /> Mostrar el logo</label>
      {value.standbyLogo !== false && <>
        <div className="sbx-seg">{MARK_STYLES.map(m => <button type="button" key={m.id} className={(value.standbyMark || 'logo') === m.id ? 'on' : ''} onClick={() => onChange({ standbyMark: m.id })}>{m.name}</button>)}</div>
        {(value.standbyMark || 'logo') !== 'logo' && <>
          <div className="sbx-colors">{MARK_COLORS.map(c => { const cc = markColorOf(c.id, current); return <button type="button" key={c.id} title={c.name} className={(value.standbyMarkColor || 'dorado') === c.id ? 'on' : ''} style={{ '--paint': cc.paint }} onClick={() => onChange({ standbyMarkColor: c.id })} />; })}</div>
          <p className="sbx-note">Color: <b>{color.name}</b>. También tiñe los detalles (líneas, cita, reloj).{!/flames/.test(current.markMask || '') && ' Para pintar tu logo de colores, subilo como PNG con fondo transparente.'}</p>
        </>}
      </>}
    </>}

    {layout !== 'negro' && <>
      <div className="sbx-h"><ImageIcon size={14} /> Fondo</div>
      <div className="sbx-chips">
        {lyricsTheme && <button type="button" className={value.standbyTheme === 'same' ? 'on' : ''} onClick={() => onChange({ standbyTheme: 'same' })}>Igual que la letra</button>}
        {groups.map(g => <button type="button" key={g} className={cat === g ? 'on' : ''} onClick={() => setCat(g)}>{g}{g === CHURCH_IMGS && images.length ? ` (${images.length})` : ''}</button>)}
      </div>
      {cat === CHURCH_IMGS && <>
        {canUpload ? <div className={`sbx-drop ${over ? 'over' : ''}`} onClick={() => fileRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
          <Upload size={18} /><br /><b>{busy ? 'Subiendo…' : 'Subir imágenes de la computadora'}</b><br />Tocá para elegir o arrastrá fotos acá (JPG, PNG o WEBP · hasta 10 por vez)
        </div> : <p className="sbx-note">Las imágenes de la librería las sube la administración de la iglesia (Mi iglesia → Pantalla de espera).{onUploadGroup && ' Vos podés subir las tuyas en «Mis imágenes».'}</p>}
        <input ref={fileRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" onChange={e => { upload(e.target.files); e.target.value = ''; }} />
      </>}
      {cat === GROUP_IMGS && onUploadGroup && <button type="button" className={`btn sm ${dark ? 'ghost-dark' : ''}`} onClick={onUploadGroup}><Upload size={14} /> Subir imágenes del grupo</button>}
      {bgList.length > 0 ? <div className="sbx-grid">{bgList.map(t => {
        const ci = cat === CHURCH_IMGS ? images.find(i => t.id.endsWith(':' + i.id)) : null;
        return <Thumb key={t.id} t={t} label={t.name} settings={bgSettings} on={value.standbyTheme === t.id} onClick={() => onChange({ standbyTheme: t.id })}>
          {ci && canUpload && <i role="button" className="x" title="Quitar de la librería" onClick={e => { e.stopPropagation(); removeImage(ci); }}><X size={13} /></i>}
        </Thumb>;
      })}</div> : cat === CHURCH_IMGS ? <p className="sbx-note">Todavía no hay imágenes en la librería de la iglesia.</p> : null}
    </>}

    <CountSection value={value} onChange={onChange} current={current} theme={theme} onCount={onCount} />

    {!['fondo', 'negro'].includes(layout) && <>
      <div className="sbx-h"><Type size={14} /> Textos</div>
      <div className="sbx-two">
        <div className="sbx-row"><label>Título</label><input type="text" value={value.standbyTitle || ''} onChange={e => onChange({ standbyTitle: e.target.value })} placeholder={church?.name || 'Nombre de la iglesia'} /></div>
        <div className="sbx-row"><label>Subtítulo</label><input type="text" value={value.standbySub || ''} onChange={e => onChange({ standbySub: e.target.value })} placeholder={church?.branch || 'Sede o mensaje'} /></div>
      </div>
      {textLabel && <div className="sbx-row"><label>{textLabel}</label>
        <textarea value={value.standbyText || ''} onChange={e => onChange({ standbyText: e.target.value })} placeholder={LAYOUT_TEXT[layout] || ''} rows={layout === 'versiculo' ? 3 : 2} /></div>}
      {layout === 'versiculo' && <>
        <div className="sbx-verses">{VERSES.map(([t, r]) => <button type="button" key={r} onClick={() => onChange({ standbyText: t, standbyRef: r })} title={t}>{r}</button>)}</div>
        <div className="sbx-row"><label>Cita</label><input type="text" value={value.standbyRef || ''} onChange={e => onChange({ standbyRef: e.target.value })} placeholder="Salmos 122:1" /></div>
      </>}
      {layout === 'cuenta' && <div className="sbx-row"><label>Hora de inicio fija del modelo (hoy)</label><input type="time" value={value.standbyTime || ''} onChange={e => onChange({ standbyTime: e.target.value })} /></div>}
      {layout === 'horario' && <p className="sbx-note">Muestra los horarios de culto cargados en «Mi iglesia → Editar datos».</p>}
      <div className="sbx-row"><label>Tipografía</label><select value={value.standbyFont || 'titular'} onChange={e => onChange({ standbyFont: e.target.value })}>{Object.entries(FONTS).map(([k, f]) => <option key={k} value={k}>{f.name}</option>)}</select></div>
    </>}
  </div>;
}
