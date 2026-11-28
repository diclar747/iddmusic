import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Guitar, Minus, Plus, Maximize, Minimize, Radio, Eye, EyeOff, Sun, Type, WifiOff, Loader2, Pause, Play, Search, X } from 'lucide-react';
import { api } from '../api.js';
import ChartView from '../components/ChartView.jsx';
import { transposeSections, transposeChord } from '../lib/chart.js';
import { subscribeLive, groupLiveList } from '../lib/live.js';
import { isCastReceiver, listenAsReceiver } from '../lib/cast.js';
import Stage from '../components/Stage.jsx';
import { useChurch } from '../components/TopBar.jsx';
import { churchStage } from '../lib/standby.js';

const pref = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };

const WHAT = { espera: 'Pantalla de espera', pausa: 'Pantalla de espera', texto: 'Texto en pantalla', biblia: 'Biblia en pantalla', imagen: 'Imagen en pantalla' };

/**
 * Vista para músicos: la canción que se está proyectando, CON acordes, siguiendo en vivo la sección actual.
 * Se abre en tablets/teléfonos (#/musicos) o se transmite a un segundo Chromecast (modo TV).
 */
export default function Musicians({ groupId: initialGroup, tv: tvParam }){
  const receiver = isCastReceiver();
  const tv = receiver || tvParam;
  const [groupId, setGroupId] = useState(initialGroup || (receiver ? null : pref('idd_mus_group', null)));
  const [sessions, setSessions] = useState(null);
  const [setlist, setSetlist] = useState(null);
  const [pos, setPos] = useState(null);
  const [status, setStatus] = useState('idle');
  // En pausa el músico mira lo que quiera (otra canción del repertorio o del cancionero) sin que la proyección
  // lo mueva; «En línea» lo devuelve a la canción y la sección que se están proyectando.
  const [paused, setPaused] = useState(false);
  const [view, setView] = useState(null);           // índice del repertorio elegido en pausa (null = la canción en vivo)
  const [extra, setExtra] = useState(null);         // canción del cancionero abierta en pausa
  const [finder, setFinder] = useState(false);
  // Pantalla completa: se esconden la barra y la fila de canciones para ver toda la letra; con doble toque
  // (o doble clic) aparecen un momento. En iPhone (sin pantalla completa real) igual se esconden.
  const [immersive, setImmersive] = useState(false);
  const [bars, setBars] = useState(false);
  const [barsTick, setBarsTick] = useState(0);
  const [hint, setHint] = useState(false);
  const lastTap = useRef(0);
  const [size, setSize] = useState(() => pref('idd_mus_size', tv ? 30 : 20));
  const [chords, setChords] = useState(() => pref('idd_mus_chords', true));
  const [shifts, setShifts] = useState(() => pref('idd_mus_shift2', {}));
  const [awake, setAwake] = useState(false);
  const [ready, setReady] = useState(!receiver);   // en el TV espera el token que manda el presentador
  const bodyRef = useRef(null);
  const manual = useRef(!!initialGroup);           // eligió el grupo a mano: no se cambia solo
  const church = useChurch();

  useEffect(() => save('idd_mus_size', size), [size]);
  useEffect(() => save('idd_mus_chords', chords), [chords]);
  useEffect(() => save('idd_mus_shift2', shifts), [shifts]);
  useEffect(() => { if (groupId && !receiver) save('idd_mus_group', groupId); }, [groupId]);
  useEffect(() => { document.title = 'SION Music · Músicos'; }, []);
  useEffect(() => { const f = () => { if (!document.fullscreenElement) { setImmersive(false); setBars(false); } }; document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  // Los controles que aparecen con doble toque se vuelven a esconder solos.
  useEffect(() => { if (!immersive || !bars) return; const t = setTimeout(() => setBars(false), 6000); return () => clearTimeout(t); }, [immersive, bars, barsTick]);
  useEffect(() => { if (!hint) return; const t = setTimeout(() => setHint(false), 3500); return () => clearTimeout(t); }, [hint]);

  // Modo TV (Chromecast): el presentador manda el token y el grupo a seguir.
  useEffect(() => {
    if (!receiver) return;
    listenAsReceiver(d => {
      if (d.type === 'auth') setReady(true);
      if (d.type === 'live' && d.groupId) setGroupId(d.groupId);
    });
  }, []);

  // Lista de grupos con proyección en vivo (para elegir a quién seguir).
  useEffect(() => {
    if (!ready || receiver) return;
    const load = () => groupLiveList().then(d => {
      setSessions(d.items);
      // Si el grupo guardado no está proyectando y otro sí, se pasa solo al que proyecta (salvo elección manual).
      setGroupId(g => {
        const cur = d.items.find(x => x.group_id === g), active = d.items.find(x => x.active);
        if (cur && (cur.active || manual.current || !active)) return g;
        return (active || d.items[0])?.group_id || null;
      });
    }).catch(() => setSessions([]));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [ready]);

  useEffect(() => {
    if (!ready || !groupId) return;
    setSetlist(null); setPos(null); setView(null); setExtra(null); setPaused(false);
    return subscribeLive(groupId, { onSetlist: setSetlist, onPos: setPos, onEnd: () => { setSetlist(null); setPos(null); }, onStatus: setStatus });
  }, [ready, groupId]);

  const byId = pos?.songId != null && setlist?.songs ? setlist.songs.findIndex(s => s.id === pos.songId) : -1;
  const liveSong = byId >= 0 ? byId : pos?.song ?? 0;
  const shown = paused && view !== null ? view : liveSong;
  const song = paused && extra ? extra : setlist?.songs?.[shown];
  const shift = song ? shifts[song.id] || 0 : 0;
  const sections = useMemo(() => song ? transposeSections(song.lyrics_sections, shift) : [], [song, shift]);
  const isLiveSong = !extra && shown === liveSong;
  const activeSec = isLiveSong && pos?.what === 'cancion' ? pos.sec ?? -1 : -1;
  const liveTitle = setlist?.songs?.[liveSong]?.title;
  const liveLabel = pos?.what === 'cancion' ? (pos.slideKind === 'title' ? 'portada' : pos.label || '') : (WHAT[pos?.what] || '').toLowerCase();
  const key = song?.original_key ? transposeChord(song.original_key, shift) : null;
  const liveSongObj = setlist?.songs?.[liveSong];
  const liveKey = liveSongObj?.original_key ? transposeChord(liveSongObj.original_key, shifts[liveSongObj.id] || 0) : null;
  const onScreen = !paused && !extra && !!pos?.what && pos.what !== 'cancion';

  // Lleva la sección en vivo a la vista. Una canción nueva (o la portada, o la primera estrofa) se muestra desde
  // arriba, con el título; después cada sección que se proyecta sube a la vista.
  const scrollTop = () => { bodyRef.current?.scrollTo({ top: 0 }); window.scrollTo({ top: 0 }); };
  const lastShown = useRef(null);
  useEffect(() => {
    if (paused || onScreen) return;
    const changed = lastShown.current !== `${shown}`; lastShown.current = `${shown}`;
    const el = bodyRef.current?.querySelector('.chart-sec.live');
    if (!el || activeSec <= 0 || pos?.slideKind === 'title') { if (changed || activeSec <= 0) scrollTop(); return; }
    // Recién montada (venía de la pantalla de espera o de otra canción): esperar a que se dibuje antes de bajar.
    requestAnimationFrame(() => el.scrollIntoView({ behavior: changed ? 'auto' : 'smooth', block: tv ? 'center' : 'start' }));
  }, [activeSec, shown, paused, onScreen, pos?.slideKind]);
  useEffect(() => { if (onScreen) { lastShown.current = null; scrollTop(); } }, [onScreen]);

  // Pantalla siempre encendida en tablets/teléfonos.
  useEffect(() => {
    if (!awake || !navigator.wakeLock) return;
    let lock = null;
    const req = () => navigator.wakeLock.request('screen').then(l => { lock = l; }).catch(() => setAwake(false));
    req();
    const vis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release().catch(() => {}); };
  }, [awake]);

  const setShift = d => song && setShifts(s => ({ ...s, [song.id]: ((s[song.id] || 0) + d + 12) % 12 }));
  // Tocar otra canción del repertorio pone en pausa; tocar la que está en vivo vuelve en línea.
  const pick = i => { setExtra(null); if (i === liveSong && !paused) return; setView(i); setPaused(i !== liveSong); if (i === liveSong) setView(null); };
  const toggleFull = () => {
    if (immersive) { setImmersive(false); setBars(false); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); return; }
    setImmersive(true); setBars(false); setHint(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
  };
  // Doble toque/clic en la letra muestra u oculta los controles (solo en pantalla completa).
  const onTap = () => {
    if (!immersive) return;
    const now = Date.now();
    if (now - lastTap.current < 350) { lastTap.current = 0; setBars(b => !b); setBarsTick(t => t + 1); } else lastTap.current = now;
  };
  const pause = () => { setPaused(true); setView(liveSong); };
  const online = () => { setPaused(false); setView(null); setExtra(null); setFinder(false); };
  const openExtra = async id => { try { const s = await api(`/songs/${id}`); setExtra(s); setPaused(true); setFinder(false); bodyRef.current?.scrollTo({ top: 0 }); } catch { /* */ } };
  const groupName = sessions?.find(s => s.group_id === groupId)?.group_name;
  const nextSong = setlist?.songs?.[shown + 1];
  const otherLive = sessions?.find(x => x.active && x.group_id !== groupId);

  if (receiver && !ready) return <div className="mus tv"><div className="mus-wait"><Guitar size={40} /><b>Vista de músicos</b><span>Conectando con la proyección…</span></div></div>;

  return <div className={`mus ${tv ? 'tv' : ''} ${immersive ? 'immersive' : ''} ${immersive && bars ? 'bars' : ''}`}>
    {!tv && <div className="mus-top" onPointerDown={() => immersive && setBarsTick(t => t + 1)}>
    <header className="mus-bar">
      <a className="icon-btn dark" href="#/" title="Salir"><ArrowLeft size={18} /></a>
      <div className="mus-title"><b><Guitar size={16} /> Músicos</b>
        {sessions?.length > 1 ? <select value={groupId || ''} onChange={e => { manual.current = true; setGroupId(e.target.value); }}>{sessions.map(s => <option key={s.group_id} value={s.group_id}>{s.active ? '● ' : ''}{s.group_name}</option>)}</select> : <small>{groupName}</small>}
      </div>
      <span className={`mus-status ${paused ? 'paused' : status}`} title={pos?.by ? `Proyecta: ${pos.by}` : undefined}>{paused ? <><Pause size={13} /> En pausa</> : status === 'live' ? (setlist ? <><Radio size={13} /> En línea</> : 'Esperando proyección') : status === 'offline' ? <><WifiOff size={13} /> Reconectando…</> : status === 'denied' ? 'Sin acceso' : <Loader2 className="spin" size={13} />}</span>
      {setlist && (paused ? <button className="btn sm mus-go" onClick={online}><Play size={14} /> En línea</button>
        : <button className="btn sm ghost-dark mus-go" onClick={pause} title="Dejar de seguir la proyección para mirar o buscar otra canción"><Pause size={14} /> Pausa</button>)}
      <button className={`icon-btn dark ${finder ? 'on' : ''}`} onClick={() => setFinder(f => !f)} title="Buscar una canción en el cancionero (pone en pausa)"><Search size={16} /></button>
      <div className="mus-tools">
        <button className="icon-btn dark" onClick={() => setShift(-1)} title="Bajar medio tono"><Minus size={16} /></button>
        <span className="mus-key" title="Tono">{key || '—'}{shift ? <small> ({shift > 6 ? shift - 12 : `+${shift}`})</small> : null}</span>
        <button className="icon-btn dark" onClick={() => setShift(1)} title="Subir medio tono"><Plus size={16} /></button>
        <button className="icon-btn dark" onClick={() => setSize(s => Math.max(12, s - 2))} title="Letra más chica"><Type size={13} /></button>
        <button className="icon-btn dark" onClick={() => setSize(s => Math.min(48, s + 2))} title="Letra más grande"><Type size={19} /></button>
        <button className={`icon-btn dark ${chords ? 'on' : ''}`} onClick={() => setChords(c => !c)} title={chords ? 'Ocultar acordes' : 'Mostrar acordes'}>{chords ? <Eye size={16} /> : <EyeOff size={16} />}</button>
        {'wakeLock' in navigator && <button className={`icon-btn dark ${awake ? 'on' : ''}`} onClick={() => setAwake(a => !a)} title="Mantener la pantalla encendida"><Sun size={16} /></button>}
        <button className={`icon-btn dark ${immersive ? 'on' : ''}`} onClick={toggleFull} title={immersive ? 'Salir de pantalla completa' : 'Pantalla completa (doble toque en la letra muestra los controles)'}>{immersive ? <Minimize size={16} /> : <Maximize size={16} />}</button>
      </div>
    </header>

    {setlist?.songs?.length > 0 && !tv && <nav className="mus-setlist">{setlist.songs.map((s, i) => <button key={s.id} className={`${i === shown && !extra ? 'on' : ''} ${i === liveSong ? 'live' : ''}`} onClick={() => pick(i)}>
      <span>{i + 1}</span>{s.title}{i === liveSong && <Radio size={11} />}</button>)}</nav>}
    </div>}
    {hint && immersive && <div className="mus-hint">Doble toque en la pantalla para ver los controles</div>}

    {finder && !tv && <SongFinder onPick={openExtra} onClose={() => setFinder(false)} />}
    {paused && !tv && <div className="mus-paused"><Pause size={15} /><span>En pausa · la proyección va por <b>{liveTitle || '—'}</b>{liveLabel ? ` (${liveLabel})` : ''}{extra ? <> · estás viendo <b>{extra.title}</b> del cancionero</> : null}</span>
      <button className="btn sm" onClick={online}><Play size={14} /> Volver en línea</button></div>}

    <main className="mus-body" ref={bodyRef} onClick={onTap}>
      {!groupId && sessions && <div className="mus-wait"><Guitar size={36} /><b>No pertenecés a ningún grupo todavía</b></div>}
      {groupId && !setlist && !extra && <div className="mus-wait"><Guitar size={36} /><b>Esperando la proyección{groupName ? ` de ${groupName}` : ''}</b><span>Cuando alguien proyecte desde IDD Music, acá aparece la canción con acordes y se va siguiendo sola.</span>
        {otherLive && <button className="btn gold sm" onClick={() => { manual.current = false; setGroupId(otherLive.group_id); }}><Radio size={14} /> Ahora proyecta {otherLive.group_name}: seguir</button>}</div>}
      {/* Sin canción en el proyector (pantalla de espera, cuenta regresiva, imagen, versículo): solo esa pantalla,
          sin acordes, para que se note que todavía no se canta. Cuando se proyecta una canción, aparece entera. */}
      {onScreen && <div className="mus-onscreen">
        {pos.screen?.slide ? <div className="mus-screen mini-stage"><Stage slide={pos.screen.slide} theme={pos.screen.theme} settings={{ ...pos.screen.settings, ...churchStage(church) }} animate={false} /></div>
          : <div className="mus-screen empty"><Guitar size={40} /></div>}
        <b className="mus-os-what">{WHAT[pos.what] || 'En pantalla'}</b>
        {(pos.what === 'espera' || pos.what === 'pausa') && <span>No se está cantando en este momento.</span>}
        {pos.text && <span>{pos.text.lines?.join(' ')}{pos.text.reference && <em> — {pos.text.reference}</em>}</span>}
        {pos.name && <span>{pos.name}</span>}
        {liveTitle && <span className="mus-os-next">Canción siguiente: <b>{liveTitle}</b>{liveKey ? ` · ${liveKey}` : ''}</span>}
        {liveTitle && !tv && <button className="btn sm ghost-dark" onClick={pause}><Pause size={14} /> Ver los acordes antes (pausa)</button>}
      </div>}
      {song && !onScreen && <>
        <div className="mus-head">
          <h1>{song.title}</h1>
          <div className="mus-meta">{key && <span>Tono <b>{key}</b>{song.service_key && !shift ? ' (del culto)' : ''}</span>}{song.tempo_bpm && <span>{song.tempo_bpm} BPM</span>}{song.time_signature && <span>{song.time_signature}</span>}{song.author && <span>{song.author}</span>}{extra && <span>Del cancionero{extra.group_name ? ` · ${extra.group_name}` : ''}</span>}
            {tv && setlist.songs.length > 1 && <span>{shown + 1}/{setlist.songs.length}</span>}</div>
        </div>
        <ChartView sections={sections} showChords={chords} fontSize={tv ? 'clamp(16px, 2.3vw, 44px)' : size} activeSec={activeSec} />
        {nextSong && !extra && <div className="mus-next">Sigue: <b>{nextSong.title}</b>{nextSong.original_key && ` · ${transposeChord(nextSong.original_key, shifts[nextSong.id] || 0)}`}</div>}
      </>}
    </main>
  </div>;
}

const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Buscar cualquier canción del cancionero (de los grupos del músico) sin cortar la proyección. */
function SongFinder({ onPick, onClose }){
  const [all, setAll] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { api('/songs').then(d => setAll(d.items || [])).catch(() => setAll([])); }, []);
  const items = useMemo(() => (all || []).filter(s => !q || norm(`${s.title} ${s.author} ${s.group_name}`).includes(norm(q))).slice(0, 40), [all, q]);
  return <div className="mus-finder">
    <div className="mus-finder-bar"><Search size={15} /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar canción, autor o grupo…" />
      <button className="icon-btn dark" onClick={onClose} title="Cerrar"><X size={15} /></button></div>
    <div className="mus-finder-list">{!all ? <Loader2 className="spin" size={16} /> : items.length ? items.map(s => <button key={s.id} onClick={() => onPick(s.id)}>
      <b>{s.title}</b><small>{[s.author, s.original_key && `Tono ${s.original_key}`, s.group_name].filter(Boolean).join(' · ')}</small></button>)
      : <small className="muted">No se encontraron canciones.</small>}</div>
    <small className="muted">Al abrir una canción quedás en pausa; «En línea» te devuelve a la proyección.</small>
  </div>;
}
