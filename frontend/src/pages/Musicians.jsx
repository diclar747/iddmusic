import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Guitar, Minus, Plus, Maximize, Minimize, Radio, Eye, EyeOff, Sun, Type, WifiOff, Loader2, Pause, Play, X, Mic, ListMusic, MessageCircle } from 'lucide-react';
import { api } from '../api.js';
import ChartView from '../components/ChartView.jsx';
import { transposeSections, transposeChord } from '../lib/chart.js';
import { subscribeLive, groupLiveList } from '../lib/live.js';
import { isCastReceiver, listenAsReceiver } from '../lib/cast.js';
import Stage from '../components/Stage.jsx';
import { useChurch } from '../components/TopBar.jsx';
import { churchStage } from '../lib/standby.js';
import { SION_MARK } from '../lib/brand.js';
import ChatPanel from '../components/ChatPanel.jsx';
import { useChatUnread, useOpenChatRequest } from '../lib/chat.js';
import { voiceSupported, recorderSupported, aiAvailable, songWords, followWords, listen, listenAI, voiceLog } from '../lib/voiceFollow.js';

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
  const [listOpen, setListOpen] = useState(false); // lista del repertorio (desde el botón flotante)
  // Chat del grupo (desde el botón flotante o al tocar la notificación de un mensaje).
  const [chatGid, setChatGid] = useState(null);
  const unread = useChatUnread(tv ? null : groupId, { paused: !!chatGid });
  useOpenChatRequest(gid => { if (!tv) setChatGid(gid); });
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
  const topRef = useRef(null);
  const tabsRef = useRef(null);
  const manual = useRef(!!initialGroup);           // eligió el grupo a mano: no se cambia solo
  const church = useChurch();
  // Modo Auto: la letra sigue la voz de quien canta (cada músico lo activa en su tablet/teléfono).
  const [auto, setAuto] = useState(false);
  const [autoState, setAutoState] = useState('off');
  const [sung, setSung] = useState(-1);
  const [note, setNote] = useState('');
  // Botón flotante: aparece al tocar la pantalla y se esconde a los 5 s.
  const [fab, setFab] = useState(true);
  const [fabOpen, setFabOpen] = useState(false);
  const [fabTick, setFabTick] = useState(0);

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
  const projSec = isLiveSong && pos?.what === 'cancion' ? pos.sec ?? -1 : -1;
  const liveTitle = setlist?.songs?.[liveSong]?.title;
  const liveLabel = pos?.what === 'cancion' ? (pos.slideKind === 'title' ? 'portada' : pos.label || '') : (WHAT[pos?.what] || '').toLowerCase();
  const key = song?.original_key ? transposeChord(song.original_key, shift) : null;
  const liveSongObj = setlist?.songs?.[liveSong];
  const liveKey = liveSongObj?.original_key ? transposeChord(liveSongObj.original_key, shifts[liveSongObj.id] || 0) : null;
  // Con Auto activado siempre se ve la letra (el músico canta aunque el proyector esté en la pantalla de espera).
  const onScreen = !paused && !extra && !auto && !!pos?.what && pos.what !== 'cancion';
  // En Auto manda la voz; la estrofa que marca el proyectista no se pinta.
  const flat = useMemo(() => songWords(sections), [sections]);
  const activeSec = auto ? -1 : projSec;
  const flatRef = useRef(flat); flatRef.current = flat;
  // Posición en la letra: la última palabra reconocida. Nunca se adelanta a lo que se cantó.
  const follow = useRef({ matched: -1, heard: [] });
  const [engine, setEngine] = useState('');        // 'ia' (Niro) | 'navegador'
  useEffect(() => { follow.current = { matched: -1, heard: [] }; setSung(-1); }, [song?.id]);
  const onHeard = (text, accumulate) => {
    const f = follow.current;
    const add = text.split(/\s+/).filter(Boolean);
    f.heard = (accumulate ? [...f.heard, ...add] : add).slice(-8);
    const np = followWords(flatRef.current, f.heard.join(' '), f.matched);
    if (np !== f.matched) { f.matched = np; setSung(np); }
  };
  useEffect(() => {
    if (!auto) { setAutoState('off'); setEngine(''); return; }
    let stop = () => {}, cancelled = false;
    const onState = st => {
      setAutoState(st);
      if (st === 'denied' || st === 'unsupported' || st === 'error' || st === 'unavailable') {
        setAuto(false);
        setNote(st === 'denied' ? 'Para el modo Auto hay que permitir el micrófono (candado de la barra de direcciones → Micrófono → Permitir).'
          : st === 'unsupported' ? 'Este navegador no puede usar el micrófono. Usá Chrome (Android, Windows) o Safari (iPhone/iPad).'
          : 'Se cortó el reconocimiento de voz (¿sin internet?). Volvé a activar Auto.');
      }
    };
    setAutoState('starting');
    (async () => {
      // Con Niro IA (entiende el canto con música de fondo); si el servidor no la tiene, el reconocimiento del navegador.
      const ia = recorderSupported() && await aiAvailable();
      if (cancelled) return;
      if (ia) { setEngine('ia'); stop = listenAI({ onText: t => onHeard(t, true), onState }); }
      else if (voiceSupported()) { setEngine('navegador'); voiceLog('Auto con el reconocimiento del navegador'); stop = listen({ onText: t => onHeard(t, false), onState }); }
      else onState('unsupported');
    })();
    return () => { cancelled = true; stop(); };
  }, [auto]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 7000); return () => clearTimeout(t); }, [note]);
  const sungLine = auto && sung >= 0 ? flat[sung] : null;   // { sec, line, k }: línea y palabra que se cantan
  // Scroll automático, sin marcas: cuando la línea que se canta pasa de la mitad de la pantalla, la letra sube
  // despacio y la deja arriba (se ve lo que sigue). Solo hacia adelante; si se vuelve a empezar, vuelve arriba.
  const lastLine = useRef(null);
  useEffect(() => {
    if (!sungLine || onScreen) { if (!sungLine) lastLine.current = null; return; }
    const el = bodyRef.current?.querySelector('.cl.sung'); if (!el) return;
    const prev = lastLine.current, back = prev && (sungLine.sec < prev.sec || (sungLine.sec === prev.sec && sungLine.line < prev.line));
    lastLine.current = { sec: sungLine.sec, line: sungLine.line };
    const r = el.getBoundingClientRect();
    const topBar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mus-top')) || 0;
    const room = window.innerHeight - topBar;
    if (back || r.top > topBar + room * 0.5 || r.top < topBar) window.scrollTo({ top: Math.max(0, window.scrollY + r.top - topBar - room * 0.15), behavior: 'smooth' });
  }, [sungLine?.sec, sungLine?.line]);
  useEffect(() => { if (!fab) return; const t = setTimeout(() => { setFab(false); setFabOpen(false); }, fabOpen ? 12000 : 5000); return () => clearTimeout(t); }, [fab, fabOpen, fabTick]);
  const poke = () => { setFab(true); setFabTick(t => t + 1); };
  // Alto de la barra fija de arriba: la letra que sube a la vista queda debajo de ella, no tapada.
  useEffect(() => {
    const el = topRef.current; if (!el || !window.ResizeObserver) return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--mus-top', `${immersive ? 0 : el.offsetHeight}px`));
    ro.observe(el); return () => ro.disconnect();
  }, [immersive]);
  // La pestaña de la canción que se muestra queda siempre a la vista.
  useEffect(() => { tabsRef.current?.querySelector('.mus-tab.on')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }, [shown, extra, setlist]);

  // Lleva la sección en vivo a la vista. Una canción nueva (o la portada, o la primera estrofa) se muestra desde
  // arriba, con el título; después cada sección que se proyecta sube a la vista.
  const scrollTop = () => { bodyRef.current?.scrollTo({ top: 0 }); window.scrollTo({ top: 0 }); };
  const lastShown = useRef(null);
  useEffect(() => {
    if (paused || onScreen || auto) return;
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
  const groupName = sessions?.find(s => s.group_id === groupId)?.group_name;
  const nextSong = setlist?.songs?.[shown + 1];
  const otherLive = sessions?.find(x => x.active && x.group_id !== groupId);

  if (receiver && !ready) return <div className="mus tv"><div className="mus-wait"><Guitar size={40} /><b>Vista de músicos</b><span>Conectando con la proyección…</span></div></div>;

  return <div className={`mus ${tv ? 'tv' : ''} ${immersive ? 'immersive' : ''} ${immersive && bars ? 'bars' : ''} ${auto ? 'auto' : ''}`}
    onPointerDown={e => { if (tv || e.target.closest?.('.mus-fab')) return; if (fabOpen) setFabOpen(false); poke(); }}>
    {!tv && <div className="mus-top" ref={topRef} onPointerDown={() => immersive && setBarsTick(t => t + 1)}>
    <header className="mus-bar">
      <a className="mus-back" href="#/" title="Salir"><ArrowLeft size={18} /></a>
      <img className="mus-logo" src={SION_MARK} alt="" />
      <div className="mus-title"><b>Músicos</b><small>{groupName || ' '}</small></div>
      {auto && <button className={`mus-auto-chip ${autoState}`} onClick={() => setAuto(false)} title="Apagar el modo Auto"><Mic size={13} /> Auto</button>}
      <button className={`mus-status ${paused ? 'paused' : status}`} onClick={() => setlist && (paused ? online() : pause())} title={pos?.by ? `Proyecta: ${pos.by}` : 'Tocá para pausar o volver en línea'}>{paused ? <><Pause size={13} /> En pausa</> : status === 'live' ? (setlist ? <><Radio size={13} /> En línea</> : 'Esperando') : status === 'offline' ? <><WifiOff size={13} /> Reconectando…</> : status === 'denied' ? 'Sin acceso' : <Loader2 className="spin" size={13} />}</button>
    </header>

    {/* El repertorio en orden, como pestañas: la que se proyecta lleva el punto verde; tocar otra la abre (en pausa). */}
    {setlist?.songs?.length > 0 && <nav className="mus-tabs" ref={tabsRef}>{setlist.songs.map((s, i) => <button key={s.id} className={`mus-tab ${i === shown && !extra ? 'on' : ''} ${i === liveSong ? 'live' : ''}`} onClick={() => pick(i)} title={s.title}>
      <span className="n">{i + 1}</span><span className="t">{s.title}</span>{i === liveSong && <i className="dot" />}</button>)}</nav>}

    {paused && <div className="mus-pausebar"><Pause size={14} />
      <span>{extra ? <>Viendo <b>{extra.title}</b> · </> : null}Se proyecta: <b>{onScreen || pos?.what !== 'cancion' ? (WHAT[pos?.what] || liveTitle || '—') : liveTitle || '—'}</b>{pos?.what === 'cancion' && liveLabel ? <em> · {liveLabel}</em> : null}</span>
      <button onClick={online}><Play size={13} /> En línea</button></div>}
    </div>}
    {hint && immersive && <div className="mus-hint">Doble toque: barra y canciones · el botón SION tiene todos los controles</div>}

    {unread.peek && !chatGid && !tv && <button className="chat-peek mus-peek" onPointerDown={e => e.stopPropagation()} onClick={() => { setChatGid(unread.peek.group_id); unread.clearPeek(); }}>
      <span className="chat-peek-av"><MessageCircle size={15} /></span>
      <span className="chat-peek-t"><b>{unread.peek.user_name}</b><small>{unread.peek.kind === 'image' ? '📷 Foto' : unread.peek.kind === 'song' ? `🎵 ${unread.peek.meta?.title || 'Canción'}` : unread.peek.body}</small></span></button>}
    {chatGid && !tv && <div className="mus-chat" onPointerDown={e => e.stopPropagation()}><ChatPanel gid={chatGid} variant="sheet" songs={setlist?.songs || []} onClose={() => setChatGid(null)} /></div>}
    {listOpen && !tv && <SongList songs={setlist?.songs || []} shown={extra ? -1 : shown} live={liveSong} what={pos?.what} shifts={shifts}
      onPick={i => { pick(i); setListOpen(false); }} onClose={() => setListOpen(false)} />}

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
      {groupId && setlist?.songs?.length > 0 && !song && !onScreen && <div className="mus-wait"><Loader2 className="spin" size={30} /><b>Cargando la canción que se proyecta…</b></div>}
      {song && !onScreen && <>
        <div className="mus-head">
          <h1>{song.title}</h1>
          <div className="mus-meta">{key && <span>Tono <b>{key}</b>{song.service_key && !shift ? ' (del culto)' : ''}</span>}{song.tempo_bpm && <span>{song.tempo_bpm} BPM</span>}{song.time_signature && <span>{song.time_signature}</span>}{song.author && <span>{song.author}</span>}{extra && <span>Del cancionero{extra.group_name ? ` · ${extra.group_name}` : ''}</span>}
            {tv && setlist.songs.length > 1 && <span>{shown + 1}/{setlist.songs.length}</span>}</div>
        </div>
        <ChartView sections={sections} showChords={chords} fontSize={tv ? 'clamp(16px, 2.3vw, 44px)' : size} activeSec={activeSec} activeLine={sungLine} />
        {nextSong && !extra && <div className="mus-next">Sigue: <b>{nextSong.title}</b>{nextSong.original_key && ` · ${transposeChord(nextSong.original_key, shifts[nextSong.id] || 0)}`}</div>}
      </>}
    </main>
    {note && <div className="mus-note" onClick={() => setNote('')}>{note}</div>}

    {/* Botón flotante con todos los controles: aparece al tocar la pantalla y se esconde solo. */}
    {!tv && <div className={`mus-fab ${fab || fabOpen || unread.total > 0 ? 'show' : ''} ${fabOpen ? 'open' : ''} ${auto ? 'auto' : ''} ${autoState === 'listening' ? 'listening' : ''}`} onPointerDown={() => setFabTick(t => t + 1)}>
      {fabOpen && <div className="fab-menu">
        <div className="fab-head"><img src={SION_MARK} alt="" /><span><b>SION Music</b><small>{groupName || 'Músicos'}</small></span></div>
        {setlist && <button className={`fab-item ${paused ? '' : 'on'}`} onClick={() => { paused ? online() : pause(); }}>
          {paused ? <Play size={18} /> : <Pause size={18} />}<span><b>{paused ? 'Volver en línea' : 'Pausa'}</b><small>{paused ? 'seguir otra vez la proyección' : 'mirar otra canción sin que te muevan'}</small></span></button>}
        {(voiceSupported() || recorderSupported()) && <button className={`fab-item ${auto ? 'on auto' : ''}`} onClick={() => setAuto(a => !a)}>
          <Mic size={18} /><span><b>Auto {auto ? '· activado' : ''}</b><small>{auto ? (autoState === 'listening' ? `escuchando${engine === 'ia' ? ' con IA Niro' : ''}: la letra sigue lo que se canta` : 'encendiendo el micrófono…') : 'la letra avanza sola con lo que se canta'}</small></span></button>}
        {setlist?.songs?.length > 0 && <button className={`fab-item ${listOpen ? 'on' : ''}`} onClick={() => { setListOpen(true); setFabOpen(false); }}>
          <ListMusic size={18} /><span><b>Lista de canciones</b><small>{setlist.songs.length} {setlist.songs.length === 1 ? 'canción' : 'canciones'} en el orden del culto</small></span></button>}
        {groupId && <button className="fab-item" onClick={() => { setChatGid(groupId); setFabOpen(false); }}>
          <MessageCircle size={18} /><span><b>Chat del grupo {unread.byGroup[groupId] > 0 && <em className="nav-badge">{unread.byGroup[groupId]}</em>}</b><small>escribile al grupo y a quien proyecta</small></span></button>}
        <div className="fab-row"><span>Tono</span><button onClick={() => setShift(-1)} title="Bajar medio tono"><Minus size={16} /></button>
          <b>{key || '—'}{shift ? <small> ({shift > 6 ? shift - 12 : `+${shift}`})</small> : null}</b><button onClick={() => setShift(1)} title="Subir medio tono"><Plus size={16} /></button></div>
        <div className="fab-row"><span>Letra</span><button onClick={() => setSize(v => Math.max(12, v - 2))} title="Letra más chica"><Type size={13} /></button>
          <b>{size}</b><button onClick={() => setSize(v => Math.min(48, v + 2))} title="Letra más grande"><Type size={19} /></button></div>
        <div className="fab-grid">
          <button className={chords ? 'on' : ''} onClick={() => setChords(c => !c)}>{chords ? <Eye size={18} /> : <EyeOff size={18} />}<small>Acordes</small></button>
          {'wakeLock' in navigator && <button className={awake ? 'on' : ''} onClick={() => setAwake(a => !a)}><Sun size={18} /><small>No apagar pantalla</small></button>}
          <button className={immersive ? 'on' : ''} onClick={() => { toggleFull(); setFabOpen(false); }}>{immersive ? <Minimize size={18} /> : <Maximize size={18} />}<small>Pantalla completa</small></button>
        </div>
      </div>}
      <button className="fab-btn" onClick={() => { setFabOpen(o => !o); poke(); }} aria-label="Controles de músicos" title="Controles">
        <img src={SION_MARK} alt="SION Music" />
        {fabOpen ? <span className="fab-badge"><X size={12} /></span> : unread.total > 0 ? <span className="fab-badge chat">{unread.total > 9 ? '9+' : unread.total}</span> : auto ? <span className="fab-badge mic"><Mic size={11} /></span> : null}
      </button>
    </div>}
  </div>;
}

/** El repertorio del culto, en orden, para ver qué se toca: tocar una canción la abre (en pausa si no es la que se proyecta). */
function SongList({ songs, shown, live, what, shifts, onPick, onClose }){
  useEffect(() => { const esc = e => e.key === 'Escape' && onClose(); document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc); }, []);
  return <div className="mus-sheet-bg" onClick={onClose}>
    <div className="mus-sheet" onClick={e => e.stopPropagation()}>
      <div className="mus-sheet-head"><ListMusic size={18} /><b>Lista de canciones</b><button className="mus-sheet-x" onClick={onClose} title="Cerrar"><X size={18} /></button></div>
      <div className="mus-sheet-list">{songs.map((s, i) => {
        const k = s.original_key ? transposeChord(s.original_key, shifts[s.id] || 0) : '';
        return <button key={s.id} className={`${i === shown ? 'on' : ''} ${i === live ? 'live' : ''}`} onClick={() => onPick(i)}>
          <span className="n">{i + 1}</span>
          <span className="t"><b>{s.title}</b><small>{[s.author, i === live ? (what === 'cancion' ? 'se está proyectando' : 'sigue en el proyector') : null].filter(Boolean).join(' · ')}</small></span>
          {k && <em>{k}</em>}{i === live && <i className="dot" />}
        </button>;
      })}</div>
    </div>
  </div>;
}
