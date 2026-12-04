import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Maximize, Minimize, Timer, Coffee, X, Palette, Type, PenLine, MessageSquareText, Save, Radio, Trash2, BookOpen, Cast, Image as ImageIcon, FolderOpen, Upload, ArrowUp, ArrowDown, ListMusic, MessageCircle, MoreHorizontal, Play, Pause, RotateCcw, Volume2, VolumeX, Repeat, Film } from 'lucide-react';
import SongPicker from '../components/SongPicker.jsx';
import ChatPanel from '../components/ChatPanel.jsx';
import { useChatUnread, useOpenChatRequest } from '../lib/chat.js';
import { api } from '../api.js';
import { Spinner, ErrorBox, useToast } from '../ui.jsx';
import Stage from '../components/Stage.jsx';
import { useChurch, churchLogo, setChurch } from '../components/TopBar.jsx';
import { SION_MARK, APP_NAME } from '../lib/brand.js';
import BiblePanel from '../components/BiblePanel.jsx';
import OutputPanel, { useCast } from '../components/OutputPanel.jsx';
import MediaPanel from '../components/MediaPanel.jsx';
import { castSend, musicCast, isCastReceiver, listenAsReceiver } from '../lib/cast.js';
import { tvSend, onTvs } from '../lib/tv.js';
import { isVideoItem } from '../lib/media.js';
import { publishLive, groupLiveList } from '../lib/live.js';
import { SONG_TEXT_ACCEPT, isSongText, readTextFile, songFromText } from '../lib/files.js';
import { lyricSlides, parseChart, serializeChart, keyDistance, flatKey, transposeChord, transposeSections } from '../lib/chart.js';
import { THEMES, FONTS, DEFAULT_SETTINGS, TEXT_COLORS, themeById, savedSettings, mediaThemeId } from '../lib/themes.js';
import { ask, askText } from '../lib/dialog.jsx';
import StandbyEditor, { standbyThemeOf } from '../components/StandbyEditor.jsx';
import { standbySlide, churchStage, withChurchTexts, applyDesign, designOf, churchImageId, countActive, timeTarget, COUNT_MINUTES } from '../lib/standby.js';

const CHANNEL = 'idd-present';
// Identifica esta pantalla de Proyectar ante el servidor (si hay varias abiertas, manda la que proyecta).
const PRESENTER_ID = Math.random().toString(36).slice(2, 12);
const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n']);
const PREV_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p']);
const QUICK = [
  { title: '', lines: ['Bienvenidos'], reference: '@iglesia' },
  { title: '', lines: ['Oremos'], reference: '' },
  { title: '', lines: ['Tiempo de adoración'], reference: '' },
  { title: '', lines: ['Diezmos y ofrendas'], reference: '“Dios ama al dador alegre” · 2 Corintios 9:7' },
  { title: '', lines: ['Santa Cena'], reference: '' },
  { title: '', lines: ['Lectura de la Palabra'], reference: '' },
  { title: '', lines: ['¡Dios te bendiga!'], reference: 'Te esperamos la próxima semana' }
];

/** Arma las diapositivas: portada de cada canción + letra (sin acordes) en frases cortas + pausa entre canciones. */
function buildSlides(songs, s){
  const out = [];
  songs.forEach((song, si) => {
    if (s.titleSlide) out.push({ kind: 'title', title: song.title, author: song.author && !/demo|ejemplo/i.test(song.author) ? song.author : '', song: si, songTitle: song.title });
    lyricSlides(song.lyrics_sections, s.perSlide, s.maxChars).forEach(sl => out.push({ kind: 'lyrics', ...sl, song: si, songTitle: song.title }));
    out.push({ kind: 'blank', song: si, songTitle: song.title });
  });
  return out;
}

export default function Presenter({ kind, id, query }){
  const toast = useToast();
  const [songs, setSongs] = useState(null);
  const [title, setTitle] = useState('');
  const [groupId, setGroupId] = useState(null);
  const [backHref, setBackHref] = useState('#/');
  const [error, setError] = useState(null);
  const [rawSettings, setSettings] = useState(savedSettings);
  // Valores de la iglesia: logo y nombre para la pantalla de espera (si no se escribieron otros).
  const church = useChurch();
  // Logo, silueta para pintarlo, colores y horarios de la iglesia viajan dentro de los ajustes (también al TV).
  const settings = useMemo(() => withChurchTexts({ ...rawSettings, ...churchStage(church) }, church), [rawSettings, church]);
  // Diseño predeterminado de la iglesia (Mi iglesia → Pantalla de espera): se aplica cuando es nuevo o cambió.
  useEffect(() => {
    const d = church?.standby_designs?.find(x => x.id === church.standby_default);
    if (!d) return;
    const stamp = JSON.stringify(d);
    setSettings(s => s.standbyApplied === stamp ? s : { ...s, ...applyDesign(d), standbyApplied: stamp });
  }, [church?.standby_default, church?.standby_designs]);
  const [index, setIndex] = useState(0);
  const [hold, setHold] = useState(false);          // pantalla de espera activa
  const [override, setOverride] = useState(null);   // { items:[diapositivas], i } texto libre o versículos en vivo
  const [allSongs, setAllSongs] = useState(null);
  const [panel, setPanel] = useState(null);         // 'style' | 'edit' | 'text' | 'bible' | 'media' | 'output'
  const [uploaded, setUploaded] = useState([]);
  const [mediaFolders, setMediaFolders] = useState([]);
  const [groups, setGroups] = useState([]);
  const [libGroup, setLibGroup] = useState(null);   // grupo cuya biblioteca de imágenes se usa
  const [screenOpen, setScreenOpen] = useState(false);
  const cast = useCast();
  const [smartTvs, setSmartTvs] = useState([]);
  useEffect(() => onTvs(setSmartTvs), []);
  const stageRef = useRef(null);
  const channel = useRef(null);
  const listRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        if (kind === 'free') {
          const g = await api('/groups');
          setSongs([]); setTitle('Proyección libre'); setGroupId(g.items[0]?.id || null); setBackHref('#/');
        } else if (kind === 'event') {
          const ev = await api(`/events/${id}`);
          const list = await Promise.all(ev.items.map(it => api(`/songs/${it.song_id}`)));
          if (query?.song) focusSong.current = query.song;
          setSongs(list.map((s, i) => ({ ...s, performance_key: ev.items[i]?.performance_key || '' }))); setTitle(ev.title); setGroupId(ev.group_id); setBackHref(`#/events/${id}`);
        } else {
          const s = await api(`/songs/${id}`);
          setSongs([s]); setTitle(s.title); setGroupId(s.group_id); setBackHref(`#/songs/${id}`);
        }
      } catch (e) { setError(e); }
    })();
  }, [kind, id]);
  useEffect(() => { api('/groups').then(d => setGroups(d.items)).catch(() => {}); }, []);
  useEffect(() => { if (groupId) setLibGroup(groupId); }, [groupId]);
  const loadImages = useCallback(() => libGroup ? api(`/groups/${libGroup}/backgrounds`).then(d => { setUploaded(d.items); setMediaFolders(d.folders || []); }).catch(() => {}) : Promise.resolve(), [libGroup]);
  useEffect(() => { loadImages(); }, [loadImages]);
  useEffect(() => { localStorage.setItem('idd_present', JSON.stringify(rawSettings)); }, [rawSettings]);

  const slides = useMemo(() => songs ? buildSlides(songs, settings) : [], [songs, settings]);
  const theme = themeById(settings.theme, uploaded, church?.images);
  const sbTheme = standbyThemeOf(settings, theme, uploaded, church?.images);
  const sbSlide = standbySlide(settings);
  const cur = slides[Math.min(index, slides.length - 1)];
  const nextSlide = slides[index + 1];
  useEffect(() => { if (index > slides.length - 1) setIndex(Math.max(0, slides.length - 1)); }, [slides.length]);

  // Lo que se ve en el proyector ahora.
  const ov = override?.items[override.i];
  // Cada canción puede tener su propia plantilla (como un PowerPoint por canción).
  const themeOfSong = si => { const id = songs?.[si]?.id; const t = id && settings.songThemes?.[id]; return t ? themeById(t, uploaded) : theme; };
  const live = hold ? { slide: sbSlide, theme: sbTheme, what: 'espera' }
    : ov ? { slide: ov, theme, what: ov.bible ? 'biblia' : ov.kind === 'image' || ov.kind === 'video' ? 'imagen' : 'texto' }
    : !cur || cur.kind === 'blank' ? { slide: sbSlide, theme: sbTheme, what: 'pausa' } : { slide: cur, theme: themeOfSong(cur.song), what: 'cancion' };
  const ovNext = override?.items[override.i + 1];
  // Video en el proyector: reproducir/pausa, desde el inicio, sonido, repetir (los cambios viajan con la diapositiva).
  const patchOv = p => setOverride(o => o ? { ...o, items: o.items.map((x, i) => i === o.i ? { ...x, ...p } : x) } : o);
  const nextView = ovNext ? { slide: ovNext, theme } : !nextSlide || nextSlide.kind === 'blank' ? { slide: sbSlide, theme: sbTheme } : { slide: nextSlide, theme: themeOfSong(nextSlide.song) };

  const go = useCallback(d => {
    if (hold) { setHold(false); return; }
    if (override?.gallery) { // galería de imágenes (prédicas, avisos): pasa de una imagen a otra y se queda en la primera/última
      const ni = Math.max(0, Math.min(override.items.length - 1, override.i + d));
      if (ni !== override.i) setOverride({ ...override, i: ni });
      return;
    }
    if (override) { // versículos / texto: avanza dentro de la secuencia y al terminar vuelve a la canción donde estaba
      const ni = override.i + d;
      setOverride(ni >= 0 && ni < override.items.length ? { ...override, i: ni } : null);
      return;
    }
    setIndex(i => Math.max(0, Math.min(slides.length - 1, i + d)));
  }, [slides.length, hold, override]);
  const handleKey = useCallback((key, e) => {
    if (NEXT_KEYS.has(key)) { e?.preventDefault(); go(1); }
    else if (PREV_KEYS.has(key)) { e?.preventDefault(); go(-1); }
    else if (key === 'b' || key === 'B' || key === '.' || key === 'w' || key === 'W') setHold(h => !h);
    else if (key === 'Escape') { setOverride(null); setHold(false); }
    else if (key === 'Home') { setIndex(0); setHold(false); setOverride(null); }
    else if (key === 'End') setIndex(slides.length - 1);
    else if (key === 'f' || key === 'F') stageRef.current?.requestFullscreen?.().catch(() => {});
  }, [go, slides.length]);

  // Teclado / control remoto de presentaciones (envían flechas o AvPág/RePág; el botón "pantalla en blanco" envía B o punto).
  useEffect(() => {
    const k = e => { if (e.target.closest?.('input,select,textarea') || e.ctrlKey || e.metaKey || e.altKey) return; handleKey(e.key, e); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [handleKey]);

  // Sincronización con la ventana del proyector.
  const stateMsg = useRef(null);
  const handleKeyRef = useRef(handleKey);
  handleKeyRef.current = handleKey;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  useEffect(() => {
    const ch = new BroadcastChannel(CHANNEL); channel.current = ch;
    ch.onmessage = ({ data }) => {
      if (data.type === 'hello') { setScreenOpen(true); ch.postMessage(stateMsg.current); }
      if (data.type === 'key') handleKeyRef.current(data.key);
      if (data.type === 'bye') setScreenOpen(false);
    };
    // Al salir de la proyección, el proyector queda en la pantalla de espera (no en negro).
    return () => {
      const s = settingsRef.current;
      const bye = { type: 'state', slide: standbySlide(s), theme: standbyThemeOf(s, themeById(s.theme), []), settings: s };
      ch.postMessage(bye); castSend(bye); tvSend(bye);
      ch.close();
    };
  }, []);
  useEffect(() => {
    stateMsg.current = { type: 'state', slide: live.slide, theme: live.theme, settings };
    channel.current?.postMessage(stateMsg.current);
    castSend(stateMsg.current); // Chromecast / TV
    tvSend(stateMsg.current); // Smart TV vinculado por código
  }, [JSON.stringify(live.slide), live.theme, settings]);
  useEffect(() => { listRef.current?.querySelector('.sl.on')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [index]);
  // Después de reordenar o quitar canciones, seguir en la misma canción.
  const focusSong = useRef(null);
  useEffect(() => { if (focusSong.current == null || !songs) return; const si = songs.findIndex(x => String(x.id) === String(focusSong.current)); focusSong.current = null; const st = slides.findIndex(x => x.song === si); setIndex(st >= 0 ? st : 0); }, [slides]);

  // ---- Músicos: repertorio con acordes y posición en vivo (tablets, teléfonos y segundo Chromecast) ----
  // Grupo cuyos músicos reciben la proyección: el del culto/canción; en proyección libre se puede elegir.
  const [musGroup, setMusGroup] = useState(() => { try { return localStorage.getItem('idd_live_group') || null; } catch { return null; } });
  const pickMusGroup = g => { setMusGroup(g); try { localStorage.setItem('idd_live_group', g); } catch { /* */ } };
  // En proyección libre, si no se eligió grupo, va al grupo donde hay músicos conectados (no al primero de la lista).
  const [musHint, setMusHint] = useState(null);
  const [hintDone, setHintDone] = useState(false);
  useEffect(() => {
    if (kind !== 'free') return;
    groupLiveList().then(d => { const best = (d.items || []).filter(x => x.listeners > 0).sort((a, b) => b.listeners - a.listeners)[0]; if (best) setMusHint(best.group_id); }).catch(() => {}).finally(() => setHintDone(true));
  }, [kind]);
  const liveGroup = (kind === 'free' && musGroup && groups.some(g => g.id === musGroup) ? musGroup : null) || (kind === 'free' && musHint) || groupId || groups[0]?.id || null;
  // Proyección libre: al elegir el grupo se carga su repertorio (el culto de hoy o el próximo con canciones; si no
  // hay, el último) con el tono del culto, listo para proyectar. Arranca en la pantalla de espera.
  const loadedGroup = useRef(null);
  async function loadRepertoire(gid, { quiet } = {}){
    const g = groups.find(x => x.id === gid);
    loadedGroup.current = gid;
    try {
      const d = new Date(), today = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      let ev = (await api(`/events?group_id=${gid}&from=${today}`)).items.find(e => e.song_count > 0);
      if (!ev) ev = (await api(`/events?group_id=${gid}&to=${today}`)).items.filter(e => e.song_count > 0).pop();
      if (!ev) { if (!quiet) toast(`${g?.name || 'Este grupo'} no tiene un repertorio cargado en la agenda. Sumá canciones con «Agregar canción».`); return; }
      const full = await api(`/events/${ev.id}`);
      const list = await Promise.all(full.items.map(it => api(`/songs/${it.song_id}`)));
      if (loadedGroup.current !== gid) return; // eligió otro grupo mientras cargaba
      setSongs(list.map((s, i) => ({ ...s, performance_key: full.items[i]?.performance_key || '' })));
      setTitle(`${full.title} · ${g?.name || full.group_name || ''}`); setGroupId(gid);
      setIndex(0); setOverride(null); setHold(true);
      toast(`Repertorio de ${g?.name || full.group_name}: ${full.title} (${list.length} ${list.length === 1 ? 'canción' : 'canciones'}). Tocá Siguiente para empezar.`);
    } catch (e) { if (!quiet) toast(e.message, 'error'); }
  }
  const chooseGroup = async gid => {
    if (songs?.length && !(await ask(`¿Cargar el repertorio de ${groups.find(x => x.id === gid)?.name || 'ese grupo'}? Reemplaza la lista de canciones de esta proyección.`, { ok: 'Cargar repertorio' }))) { pickMusGroup(gid); return; }
    pickMusGroup(gid); loadRepertoire(gid);
  };
  // Al abrir la proyección libre vacía, ya trae el repertorio del grupo de los músicos.
  useEffect(() => {
    if (kind !== 'free' || !hintDone || !groups.length || !liveGroup || loadedGroup.current || songs?.length) return;
    loadRepertoire(liveGroup, { quiet: true });
  }, [kind, hintDone, groups.length, liveGroup]);
  const [liveInfo, setLiveInfo] = useState(null);   // { owner, by, listeners } según la última respuesta del servidor
  const liveReply = r => { if (r) setLiveInfo({ owner: r.owner !== false, by: r.by || '', listeners: r.listeners ?? 0 }); return r; };
  // Si el servidor no tiene el repertorio de esta pantalla (recién tomó el control, o se reinició), se manda ya.
  const resend = useRef(0);
  const ensureSetlist = (gid, r) => {
    if (r?.owner !== false && r?.needSetlist && publishedRef.current.setlist && Date.now() - resend.current > 1500) {
      resend.current = Date.now();
      publishLive(gid, { setlist: publishedRef.current.setlist, pos: publishedRef.current.pos, from: PRESENTER_ID }).then(liveReply);
    }
    return r;
  };
  const firstPub = useRef({ pos: true, setlist: true });
  // Los músicos reciben los acordes en el TONO DEL CULTO (el que eligieron en el repertorio), no en el original.
  const setlistBody = useMemo(() => songs && { title, songs: songs.map(s => {
    const steps = s.performance_key && s.original_key ? keyDistance(s.original_key, s.performance_key) : 0;
    const flat = steps ? flatKey(s.performance_key) ?? undefined : undefined;
    return { id: s.id, title: s.title, author: s.author && !/demo|ejemplo/i.test(s.author) ? s.author : '', original_key: steps ? transposeChord(s.original_key, steps, flat) : s.original_key,
      service_key: !!steps, tempo_bpm: s.tempo_bpm, time_signature: s.time_signature, lyrics_sections: steps ? transposeSections(s.lyrics_sections, steps, flat) : s.lyrics_sections };
  }) }, [songs, title]);
  // Sin lo que cada músico ya tiene de su iglesia (logo, colores): el mensaje queda chico.
  const screenSettings = useMemo(() => { const { churchLogo: _l, markMask: _m, standbyApplied: _a, songThemes: _t, ...rest } = settings; return rest; }, [settings]);
  const posBody = {
    what: live.what, song: cur?.song ?? 0, songId: cur ? songs?.[cur.song]?.id ?? null : null, sec: cur?.sec ?? -1, part: cur?.part ?? 0, parts: cur?.parts ?? 0, label: cur?.label || '', slideKind: cur?.kind,
    text: ov && ov.kind === 'text' ? { title: ov.title || '', lines: ov.lines, reference: ov.reference || '' } : null, name: ov?.name || '',
    // Los músicos ven lo mismo que el proyector cuando no se canta (pantalla de espera, cuenta regresiva, imagen, versículo).
    screen: live.what !== 'cancion' ? { slide: live.slide, theme: live.theme, settings: screenSettings } : null
  };
  const posKey = JSON.stringify(posBody);
  const publishedRef = useRef({});
  publishedRef.current = { setlist: setlistBody, pos: posBody };
  // take = la persona hizo algo (cargó el culto, sumó/movió canciones, cambió de diapositiva o de grupo): esta pantalla
  // pasa a mandar. Al abrir una proyección vacía no se pisa a otra pantalla que ya esté proyectando.
  useEffect(() => {
    if (!liveGroup || !setlistBody) return;
    const take = !firstPub.current.setlist || setlistBody.songs.length > 0;
    const t = setTimeout(() => { firstPub.current.setlist = false; publishLive(liveGroup, { setlist: setlistBody, pos: publishedRef.current.pos, from: PRESENTER_ID, take }).then(liveReply); }, 250);
    return () => clearTimeout(t);
  }, [liveGroup, setlistBody]);
  useEffect(() => {
    if (!liveGroup || !songs) return;
    const take = !firstPub.current.pos; firstPub.current.pos = false;
    publishLive(liveGroup, { pos: posBody, from: PRESENTER_ID, take }).then(liveReply).then(r => ensureSetlist(liveGroup, r));
  }, [liveGroup, posKey]);
  const takeLive = () => liveGroup && publishLive(liveGroup, { setlist: publishedRef.current.setlist, pos: publishedRef.current.pos, from: PRESENTER_ID, take: true }).then(liveReply);
  useEffect(() => {
    if (!liveGroup) return;
    musicCast.setInit({ type: 'live', groupId: liveGroup });
    // Latido cada 15 s con la posición; si el servidor se reinició (perdió el repertorio) lo pide y se reenvía.
    const t = setInterval(async () => {
      ensureSetlist(liveGroup, liveReply(await publishLive(liveGroup, { pos: publishedRef.current.pos, from: PRESENTER_ID })));
    }, 15000);
    return () => { clearInterval(t); publishLive(liveGroup, { pos: { ...publishedRef.current.pos, what: 'espera' }, from: PRESENTER_ID }); };
  }, [liveGroup]);

  const set = patch => setSettings(s => ({ ...s, ...patch }));
  // Cuenta regresiva: «empieza en N minutos» (número) o hasta una hora (HH:MM); se muestra al instante en la pantalla de espera.
  const startCount = v => {
    const now = Date.now(), until = typeof v === 'number' ? now + v * 60000 : timeTarget(v);
    if (!until || until <= now) { toast('Elegí una hora que todavía no pasó', 'error'); return; }
    set({ countUntil: until, countFrom: now }); setOverride(null); setHold(true);
  };
  const stopCount = () => set({ countUntil: 0, countFrom: 0 });
  const togglePanel = p => setPanel(x => x === p ? null : p);
  // Chat del grupo al costado: el de los músicos que reciben esta proyección (o el del aviso que se tocó).
  const [chatGid, setChatGid] = useState(null);
  const unread = useChatUnread(chatGid || liveGroup, { paused: panel === 'chat' });
  useOpenChatRequest(gid => { setChatGid(gid); setPanel('chat'); });
  const chatGroup = chatGid || liveGroup;

  async function saveSong(si, chart){
    const song = songs[si];
    const { sections } = parseChart(chart);
    if (song.local) { // canción abierta desde la computadora: se actualiza solo en esta proyección
      setSongs(list => list.map((s, i) => i === si ? { ...s, lyrics_sections: sections } : s));
      toast('Letra actualizada en pantalla (canción temporal)');
      return;
    }
    const updated = await api(`/songs/${song.id}`, { method: 'PATCH', body: { lyrics_sections: sections, change_note: 'Editado desde la proyección' } });
    setSongs(list => list.map((s, i) => i === si ? { ...s, ...updated } : s));
    toast('Letra guardada y actualizada en pantalla');
  }
  /** Guarda en el grupo una canción que se abrió desde un archivo de la computadora. */
  async function keepSong(si){
    const song = songs[si];
    const gid = libGroup || groupId || groups[0]?.id;
    if (!gid) { toast('No tenés un grupo donde guardarla', 'error'); return; }
    const saved = await api('/songs', { method: 'POST', body: { group_id: gid, source: 'manual', status: 'review', title: song.title, author: song.author, original_key: song.original_key, time_signature: song.time_signature, tempo_bpm: song.tempo_bpm || null, lyrics_sections: song.lyrics_sections } });
    setSongs(list => list.map((s, i) => i === si ? saved : s));
    toast(`"${saved.title}" guardada en ${groups.find(g => g.id === gid)?.name || 'el grupo'}`);
  }

  if (error) return <div className="present-wrap"><ErrorBox error={error} /><a href={backHref}>Volver</a></div>;
  if (!songs) return <div className="present-wrap"><Spinner /></div>;
  const songStarts = slides.map((s, i) => [s, i]).filter(([s, i]) => i === 0 || slides[i - 1].song !== s.song);
  const liveLabel = { espera: countActive(settings) ? 'Cuenta regresiva' : 'Pantalla de espera', pausa: countActive(settings) ? 'Cuenta regresiva' : 'Pantalla de espera', texto: 'Texto libre', imagen: `${ov?.kind === 'video' ? 'Video' : 'Imagen'}${override?.items.length > 1 ? ` ${override.i + 1} de ${override.items.length}` : ''} · ${ov?.name || ''}`, biblia: `${ov?.reference}${override?.items.length > 1 ? ` (${override.i + 1}/${override.items.length})` : ''}`, cancion: cur?.songTitle }[live.what];
  async function addSong(songId){
    if (!songId) return;
    try { const s = await api(`/songs/${songId}`); setSongs(list => [...list, s]); toast(`"${s.title}" agregada a esta proyección`); } catch (e) { toast(e.message, 'error'); }
  }
  function moveSong(si, d){
    const j = si + d; if (j < 0 || j >= songs.length) return;
    focusSong.current = songs[cur?.song ?? 0]?.id;
    setSongs(list => { const a = [...list]; [a[si], a[j]] = [a[j], a[si]]; return a; });
  }
  async function removeSong(si){
    if (!(await ask(`¿Quitar "${songs[si].title}" de esta proyección? (No se borra del cancionero)`))) return;
    const keep = cur?.song === si ? songs[si + 1]?.id || songs[si - 1]?.id : songs[cur?.song ?? 0]?.id;
    focusSong.current = keep ?? null;
    setSongs(list => list.filter((_, k) => k !== si));
  }
  async function openFiles(list){
    const files = [...list];
    const texts = files.filter(isSongText);
    if (files.length > texts.length) toast('Los PDF y fotos de partituras se pasan con “Importar con IA”; acá se abren archivos de texto o ChordPro.', 'error');
    const added = [];
    for (const f of texts) {
      const s = songFromText(await readTextFile(f), f.name);
      if (s.lyrics_sections.length) added.push({ ...s, id: `local-${Date.now()}-${added.length}`, local: true });
    }
    if (added.length) { setSongs(l => [...l, ...added]); toast(added.length > 1 ? `${added.length} canciones abiertas` : `"${added[0].title}" abierta para proyectar`); }
    else if (texts.length) toast('No se encontró letra en el archivo', 'error');
  }
  const smartOn = smartTvs.some(t => t.online);
  const outLabel = cast.status === 'connected' || smartOn ? (screenOpen ? 'TV + proyector' : 'Transmitiendo') : screenOpen ? 'Proyector conectado' : 'Proyector / TV';
  const live_ = cast.status === 'connected' || screenOpen || smartOn;
  const counting = countActive(settings);

  return <div className="present-wrap">
    <header className="present-bar">
      <a className="btn ghost-dark pb-back" href={backHref} title="Salir de la proyección"><ArrowLeft size={16} /> <span>Salir</span></a>
      <div className="pb-title"><b>{title}</b><small>{slides.length ? `${index + 1} / ${slides.length}` : 'Sin letra'} · {cur?.songTitle}</small></div>
      <div className="pb-actions">
        <button className={`btn ghost-dark ${panel === 'bible' ? 'on' : ''}`} onClick={() => togglePanel('bible')}><BookOpen size={16} /> Biblia</button>
        {songs.length > 0 && <button className={`btn ghost-dark ${panel === 'edit' ? 'on' : ''}`} onClick={() => togglePanel('edit')}><PenLine size={16} /> Editar letra</button>}
        <button className={`btn ghost-dark ${panel === 'text' ? 'on' : ''}`} onClick={() => togglePanel('text')}><MessageSquareText size={16} /> Texto libre</button>
        <button className={`btn ghost-dark ${panel === 'media' ? 'on' : ''}`} onClick={() => togglePanel('media')}><FolderOpen size={16} /> Archivos</button>
        <button className={`btn ghost-dark ${panel === 'style' ? 'on' : ''}`} onClick={() => togglePanel('style')}><Palette size={16} /> Plantilla</button>
        <span className="chat-btn-wrap">
          <button className={`btn ghost-dark chat-btn ${panel === 'chat' ? 'on' : ''} ${unread.total > 0 && panel !== 'chat' ? 'has-unread' : ''}`} onClick={() => { setChatGid(null); togglePanel('chat'); unread.clearPeek(); }}
            title={unread.total > 0 ? `${unread.total} ${unread.total === 1 ? 'mensaje nuevo' : 'mensajes nuevos'} en el chat` : 'Chat del grupo (músicos y quien proyecta)'}>
            <MessageCircle size={16} /> Chat{unread.total > 0 && panel !== 'chat' && <em className="chat-count">{unread.total > 99 ? '99+' : unread.total}</em>}</button>
          {/* Adelanto del mensaje que acaba de llegar: tocarlo abre el chat. */}
          {unread.peek && panel !== 'chat' && <button className="chat-peek" onClick={() => { setChatGid(unread.peek.group_id); setPanel('chat'); unread.clearPeek(); }}>
            <span className="chat-peek-av"><MessageCircle size={15} /></span>
            <span className="chat-peek-t"><b>{unread.peek.user_name}</b><small>{unread.peek.kind === 'image' ? '📷 Foto' : unread.peek.kind === 'song' ? `🎵 ${unread.peek.meta?.title || 'Canción'}` : unread.peek.body}</small></span></button>}
        </span>
        <WorkFullscreen />
        <button className={`btn ${live_ ? 'live' : 'gold'} ${panel === 'output' ? 'on' : ''}`} onClick={() => togglePanel('output')} title="Chromecast, Smart TV o proyector por HDMI"><Cast size={16} /> {outLabel}</button>
      </div>
      {/* Teléfono: estado de la transmisión (los botones van en la barra de abajo). */}
      <button className={`pb-out-pill ${live_ ? 'on' : ''}`} onClick={() => togglePanel('output')}><Cast size={15} /> {live_ ? outLabel : 'TV'}</button>
    </header>
    <div className={`present-body ${panel ? 'with-panel' : ''}`}>
      <aside className="setlist">
        <div className="set-head">
          <div className="set-title"><ListMusic size={16} /><b>Repertorio</b><small>{songs.length} {songs.length === 1 ? 'canción' : 'canciones'}</small></div>
          <SongPicker onPick={addSong} onFiles={openFiles} accept={SONG_TEXT_ACCEPT} inSet={songs.map(x => x.id)} preferGroup={liveGroup} />
          {songs.length > 0 && <div className="set-songs">{songs.map((song, si) => { const start = slides.findIndex(x => x.song === si); const isCur = cur?.song === si; return <div key={song.id + si} className={`set-song ${isCur ? 'on' : ''}`}>
            <button className="ss-main" onClick={() => { if (start >= 0) { setIndex(start); setHold(false); setOverride(null); } }} title="Ir a esta canción">
              <span className="ss-n">{si + 1}</span><span className="ss-t">{song.title}{song.local && <em> · temporal</em>}</span>{isCur && <Radio size={13} className="ss-live" />}
            </button>
            <span className="ss-acts">
              <button title="Subir" disabled={si === 0} onClick={() => moveSong(si, -1)}><ArrowUp size={13} /></button>
              <button title="Bajar" disabled={si === songs.length - 1} onClick={() => moveSong(si, 1)}><ArrowDown size={13} /></button>
              <button title="Quitar de esta proyección" onClick={() => removeSong(si)}><X size={13} /></button>
            </span>
          </div>; })}</div>}
        </div>
        <div className="set-slides" ref={listRef}>
          {!songs.length && <p className="sl-empty">Sin canciones todavía. Tocá <b>Agregar canción</b>, o usá <b>Biblia</b>, <b>Texto libre</b> o <b>Imágenes</b>.
            {kind === 'free' && liveGroup && <><br /><button className="btn sm gold" style={{ marginTop: 10 }} onClick={() => loadRepertoire(liveGroup)}><ListMusic size={14} /> Cargar el repertorio de {groups.find(g => g.id === liveGroup)?.name || 'el grupo'}</button></>}</p>}
          {songStarts.map(([sl0, start]) => <div key={start} className="sl-song">
            <div className="sl-song-title"><span>{sl0.songTitle}</span>{songs[sl0.song]?.local && <span className="sl-local"><button className="link-btn" onClick={() => keepSong(sl0.song).catch(e => toast(e.message, 'error'))}>guardar en el grupo</button></span>}</div>
            {slides.map((sl, i) => sl.song === sl0.song && <button key={i} className={`sl ${i === index ? 'on' : ''} ${i === index && live.what !== 'cancion' ? 'dim' : ''} k-${sl.kind}`} onClick={() => { setIndex(i); setHold(false); setOverride(null); }}>
              <span className="sl-n">{i + 1}</span>
              <span className="sl-t">{sl.kind === 'title' ? <i>Portada: {sl.title}</i> : sl.kind === 'blank' ? <i>— pantalla de espera —</i> : <>{sl.label && <small>{sl.label}</small>}{sl.lines.join(' / ')}</>}</span>
            </button>)}
          </div>)}
        </div>
      </aside>
      <main className="present-main">
        <div className={`live-tag ${live.what}`}><Radio size={13} /> En el proyector: <b>{liveLabel}</b>{cast.status === 'connected' && <span className="muted"> · transmitiendo a TV</span>}
          <span className="muted live-mus" title="Tablets y teléfonos de los músicos que siguen esta proyección"> · Músicos:{' '}
            {kind === 'free' && groups.length > 1 ? <select className="live-group" value={liveGroup || ''} onChange={e => chooseGroup(e.target.value)}>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
              : <b className="plain">{groups.find(g => g.id === liveGroup)?.name || 'grupo'}</b>}
            {liveInfo?.owner && <> · <b>{liveInfo.listeners}</b> {liveInfo.listeners === 1 ? 'conectado' : 'conectados'}</>}</span></div>
        {liveInfo && !liveInfo.owner && <div className="live-warn">Otra pantalla de Proyectar{liveInfo.by ? ` (${liveInfo.by})` : ''} está mandando la letra a los músicos de este grupo.
          <button className="btn gold sm" onClick={takeLive}>Que los músicos sigan esta pantalla</button></div>}
        <div className="stage-frame" ref={stageRef} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); go(e.clientX - r.left > r.width / 3 ? 1 : -1); }}>
          <Stage slide={live.slide} theme={live.theme} settings={settings} />
        </div>
        {live.what === 'imagen' && ov?.kind === 'video' && <div className="video-ctl">
          <span className="vc-name"><Film size={14} /> {ov.name}</span>
          <button className={ov.play === false ? 'gold' : ''} onClick={() => patchOv({ play: ov.play === false })}>{ov.play === false ? <><Play size={16} /> Reproducir</> : <><Pause size={16} /> Pausa</>}</button>
          <button onClick={() => patchOv({ seq: (ov.seq || 0) + 1, play: true })} title="Volver a empezar el video"><RotateCcw size={16} /> Desde el inicio</button>
          <button className={ov.muted ? 'off' : ''} onClick={() => patchOv({ muted: !ov.muted })} title="Sonido en el proyector y el TV (esta vista previa va siempre muda)">{ov.muted ? <><VolumeX size={16} /> Sin sonido</> : <><Volume2 size={16} /> Con sonido</>}</button>
          <button className={ov.loop ? 'on' : ''} onClick={() => patchOv({ loop: !ov.loop })} title="Repetir el video al terminar"><Repeat size={16} /> Repetir</button>
        </div>}
        <div className="present-controls">
          <button className="btn big" onClick={() => go(-1)} disabled={index === 0 && !hold && !(override?.i > 0)}><ChevronLeft size={22} /> <span className="pc-txt">Anterior</span></button>
          <button className={`btn big ${hold ? 'gold' : ''}`} onClick={() => setHold(h => !h)} title="Tecla B o el botón de pantalla en blanco del control"><Coffee size={18} /> <span className="pc-long">{hold ? 'Volver a la letra' : 'Pantalla de espera'}</span><span className="pc-short">{hold ? 'Letra' : 'Espera'}</span></button>
          <label className={`btn big count-pick ${counting ? 'gold' : ''}`} title="Cuenta regresiva en la pantalla de espera (proyector y TV)"><Timer size={18} />
            <select value="" onChange={e => { const v = e.target.value; e.target.value = ''; if (v === 'stop') stopCount(); else if (v) startCount(Number(v)); }}>
              <option value="">{counting ? 'Cuenta en curso' : 'Cuenta regresiva'}</option>
              {COUNT_MINUTES.map(m => <option key={m} value={m}>Empieza en {m} {m === 1 ? 'minuto' : 'minutos'}</option>)}
              {counting && <option value="stop">Detener la cuenta</option>}
            </select></label>
          <button className="btn big primary" onClick={() => go(1)} disabled={(index >= slides.length - 1 && !hold && !override) || (!hold && !!override?.gallery && override.i >= override.items.length - 1)}><span className="pc-txt">Siguiente</span> <ChevronRight size={22} /></button>
        </div>
        <div className="next-row">
          <div className="next-prev"><small>Sigue</small><div className="mini-stage"><Stage slide={nextView.slide} theme={nextView.theme} settings={settings} animate={false} /></div></div>
          <p className="hint">Avanzá con <kbd>→</kbd> <kbd>Espacio</kbd> o el control remoto · Volvé con <kbd>←</kbd> · <kbd>B</kbd> pantalla de espera · <kbd>Esc</kbd> quita el versículo, texto o imagen · <kbd>F</kbd> pantalla completa.<br />
            Para el proyector o el TV tocá <b>{outLabel}</b>: transmití a un <b>Chromecast</b> o abrí la ventana en la pantalla <b>HDMI</b>. Desde acá seguís controlando; al salir, queda la pantalla de espera.<br />
            El botón <Maximize size={12} /> de arriba amplía esta pantalla de trabajo. <kbd>F</kbd> o doble clic en la vista previa muestran solo lo proyectado (si proyectás desde esta misma pantalla).</p>
        </div>
      </main>
      {panel === 'edit' && <EditPanel songs={songs} current={cur?.song ?? 0} onSave={saveSong} onClose={() => setPanel(null)} />}
      {panel === 'bible' && <BiblePanel liveRef={ov?.bible ? ov.reference : null} onProject={(items, i) => { setOverride({ items, i }); setHold(false); }} onClose={() => setPanel(null)} />}
      {panel === 'text' && <TextPanel override={override} setOverride={o => { setOverride(o ? { items: [o], i: 0 } : null); setHold(false); }} theme={theme} settings={settings} onClose={() => setPanel(null)} />}
      {panel === 'media' && <MediaPanel groups={groups} libGroup={libGroup} setLibGroup={setLibGroup} items={uploaded} folders={mediaFolders} reload={loadImages} settings={settings} set={set}
        liveImageId={ov?.kind === 'image' || ov?.kind === 'video' ? ov.imageId : null} liveIndex={override?.gallery ? override.i : null} liveCount={override?.gallery ? override.items.length : 0}
        onProject={(b, list = [b]) => { setOverride({ items: list.map(x => isVideoItem(x) ? { kind: 'video', imageId: x.id, name: x.original_name, play: true, muted: false, loop: false, seq: 0 } : { kind: 'image', imageId: x.id, name: x.original_name }), i: Math.max(0, list.findIndex(x => x.id === b.id)), gallery: true }); setHold(false); }}
        onClear={() => setOverride(null)} onClose={() => setPanel(null)} />}
      {panel === 'style' && <StylePanel settings={settings} raw={rawSettings} church={church} set={set} reset={() => setSettings(DEFAULT_SETTINGS)} theme={theme} uploaded={uploaded} song={cur && songs[cur.song]} openMedia={() => setPanel('media')} onCount={startCount} onClose={() => setPanel(null)} />}
      {panel === 'chat' && chatGroup && <aside className="present-panel chat-side"><ChatPanel gid={chatGroup} variant="side" songs={songs || []} onClose={() => setPanel(null)} /></aside>}
      {panel === 'more' && <aside className="present-panel more-sheet">
        <div className="pp-head"><b><MoreHorizontal size={16} /> Más opciones</b><button className="icon-btn dark" onClick={() => setPanel(null)}><X size={16} /></button></div>
        <button className="more-item" onClick={() => setPanel('style')}><Palette size={18} /><span><b>Plantilla</b><small>Fondo, letra y pantalla de espera</small></span></button>
        {songs.length > 0 && <button className="more-item" onClick={() => setPanel('edit')}><PenLine size={18} /><span><b>Editar letra</b><small>Corregir sin salir de la proyección</small></span></button>}
        <label className={`more-item ${counting ? 'on' : ''}`}><Timer size={18} /><span><b>{counting ? 'Cuenta regresiva en curso' : 'Cuenta regresiva'}</b><small>En la pantalla de espera del proyector y el TV</small></span>
          <select value="" onChange={e => { const v = e.target.value; e.target.value = ''; if (v === 'stop') stopCount(); else if (v) startCount(Number(v)); setPanel(null); }}>
            <option value="">Elegir…</option>
            {COUNT_MINUTES.map(m => <option key={m} value={m}>Empieza en {m} {m === 1 ? 'minuto' : 'minutos'}</option>)}
            {counting && <option value="stop">Detener la cuenta</option>}
          </select></label>
        <a className="more-item" href={backHref}><ArrowLeft size={18} /><span><b>Salir de la proyección</b><small>El proyector queda en la pantalla de espera</small></span></a>
      </aside>}
      {panel && <div className="pp-backdrop" onClick={() => setPanel(null)} />}
      {panel === 'output' && <OutputPanel screenOpen={screenOpen} liveGroup={liveGroup} groups={groups} onGroup={kind === 'free' ? chooseGroup : null} listeners={liveInfo?.owner ? liveInfo.listeners : null} onClose={() => setPanel(null)} />}
    </div>
    {/* Teléfono: menú de abajo, como una app. */}
    <nav className="present-tabbar">
      {[['bible', BookOpen, 'Biblia'], ['text', MessageSquareText, 'Texto'], ['media', FolderOpen, 'Archivos'], ['chat', MessageCircle, 'Chat'], ['output', Cast, live_ ? 'En vivo' : 'TV'], ['more', MoreHorizontal, 'Más']].map(([k, Icon, label]) =>
        <button key={k} className={`${panel === k || (k === 'more' && ['style', 'edit'].includes(panel)) ? 'on' : ''} ${k === 'output' && live_ ? 'live' : ''}`}
          onClick={() => { if (k === 'chat') { setChatGid(null); unread.clearPeek(); } togglePanel(k); }}>
          <span className="tb-ic"><Icon size={21} />{k === 'chat' && unread.total > 0 && panel !== 'chat' && <em>{unread.total > 99 ? '99+' : unread.total}</em>}</span>{label}</button>)}
    </nav>
  </div>;
}

/* ---------- Editar letra sin salir de la proyección ---------- */
function EditPanel({ songs, current, onSave, onClose }){
  const toast = useToast();
  const [si, setSi] = useState(current);
  const [chart, setChart] = useState(() => serializeChart(songs[current]?.lyrics_sections));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const pick = async n => { if (dirty && !(await ask('Hay cambios sin guardar. ¿Descartarlos?', { ok: 'Descartar' }))) return; setSi(n); setChart(serializeChart(songs[n].lyrics_sections)); setDirty(false); };
  const count = useMemo(() => lyricSlides(parseChart(chart).sections, 2).length, [chart]);
  async function save(){
    setBusy(true);
    try { await onSave(si, chart); setDirty(false); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }
  return <aside className="present-panel wide">
    <div className="pp-head"><b><PenLine size={16} /> Editar letra</b><button className="icon-btn dark" onClick={onClose}><X size={16} /></button></div>
    {songs.length > 1 && <label className="pp-row"><span>Canción</span><select value={si} onChange={e => pick(Number(e.target.value))}>{songs.map((s, i) => <option key={s.id} value={i}>{i + 1}. {s.title}</option>)}</select></label>}
    <p className="muted small">Corregí o agregá letra. Las líneas de acordes y los nombres de sección (<code>[Coro]</code>) <b>no</b> se proyectan. Separá secciones con una línea vacía.</p>
    <textarea className="pp-text mono" spellCheck={false} value={chart} onChange={e => { setChart(e.target.value); setDirty(true); }} />
    <div className="pp-foot"><small className="muted">{count} diapositivas de letra</small>
      <button className="btn gold sm" onClick={save} disabled={!dirty || busy}><Save size={15} /> {busy ? 'Guardando…' : 'Guardar y actualizar'}</button></div>
    <p className="muted small">Se guarda en la canción del grupo (queda la versión anterior en el historial).</p>
  </aside>;
}

/* ---------- Texto libre: versículos, avisos, mensajes ---------- */
function TextPanel({ override, setOverride, theme, settings, onClose }){
  const church = useChurch();
  const churchRef = [church?.name, church?.branch].filter(Boolean).join(' · ');
  const [t, setT] = useState({ title: '', body: '', reference: '' });
  const [recent, setRecent] = useState(() => { try { return JSON.parse(localStorage.getItem('idd_texts') || '[]'); } catch { return []; } });
  const slideOf = x => ({ kind: 'text', title: x.title?.trim() || '', lines: (x.body ?? x.lines?.join('\n') ?? '').split('\n'), reference: x.reference?.trim() || '' });
  function project(x){
    const s = slideOf(x);
    if (!s.lines.some(l => l.trim())) return;
    setOverride(s);
    const item = { title: s.title, body: s.lines.join('\n'), reference: s.reference };
    const next = [item, ...recent.filter(r => r.body !== item.body || r.reference !== item.reference)].slice(0, 10);
    setRecent(next); localStorage.setItem('idd_texts', JSON.stringify(next));
  }
  const removeRecent = i => { const next = recent.filter((_, j) => j !== i); setRecent(next); localStorage.setItem('idd_texts', JSON.stringify(next)); };
  return <aside className="present-panel">
    <div className="pp-head"><b><MessageSquareText size={16} /> Texto libre</b><button className="icon-btn dark" onClick={onClose}><X size={16} /></button></div>
    <p className="muted small">Escribí un versículo, un aviso o un mensaje y proyectalo al instante. Con <kbd>→</kbd> o <kbd>Esc</kbd> volvés a la canción.</p>
    <input className="pp-input" placeholder="Encabezado (opcional) · ej.: Versículo del día" value={t.title} onChange={e => setT({ ...t, title: e.target.value })} />
    <textarea className="pp-text" rows={5} placeholder="Texto a proyectar…" value={t.body} onChange={e => setT({ ...t, body: e.target.value })} />
    <input className="pp-input" placeholder="Referencia (opcional) · ej.: Juan 3:16" value={t.reference} onChange={e => setT({ ...t, reference: e.target.value })} />
    {t.body.trim() && <div className="mini-stage"><Stage slide={slideOf(t)} theme={theme} settings={settings} animate={false} /></div>}
    <div className="pp-foot">
      {override ? <button className="btn ghost-dark sm" onClick={() => setOverride(null)}><X size={14} /> Quitar del proyector</button> : <span />}
      <button className="btn gold sm" onClick={() => project(t)} disabled={!t.body.trim()}><Radio size={14} /> Proyectar ahora</button>
    </div>
    <h4>Mensajes rápidos</h4>
    <div className="quick-msgs">{QUICK.map((q, i) => <button key={i} className="btn ghost-dark sm" onClick={() => project({ ...q, reference: q.reference === '@iglesia' ? churchRef : q.reference, body: q.lines.join('\n') })}>{q.lines[0]}</button>)}</div>
    {recent.length > 0 && <><h4>Usados recientemente</h4><div className="recent">{recent.map((r, i) => <div key={i} className="recent-item">
      <button onClick={() => project(r)} title="Proyectar">{r.title && <small>{r.title}</small>}{r.body.split('\n')[0]}{r.reference && <small> — {r.reference}</small>}</button>
      <button className="icon-btn dark sm" onClick={() => setT(r)} title="Editar"><PenLine size={13} /></button>
      <button className="icon-btn dark sm" onClick={() => removeRecent(i)} title="Quitar"><Trash2 size={13} /></button>
    </div>)}</div></>}
  </aside>;
}

/** Pantalla completa de la pantalla de trabajo (repertorio, vista previa y paneles), no solo de lo proyectado. */
function WorkFullscreen(){
  const [fs, setFs] = useState(() => !!document.fullscreenElement);
  useEffect(() => { const f = () => setFs(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  if (!document.documentElement.requestFullscreen) return null;
  return <button className="btn ghost-dark" title={fs ? 'Salir de pantalla completa' : 'Ampliar la pantalla de trabajo'}
    onClick={() => fs ? document.exitFullscreen().catch(() => {}) : document.documentElement.requestFullscreen().catch(() => {})}>{fs ? <Minimize size={16} /> : <Maximize size={16} />}</button>;
}

/* ---------- Plantilla, texto y pantalla de espera ---------- */
function StylePanel({ settings, raw, church, set, reset, theme, uploaded, openMedia, song, onCount, onClose }){
  const toast = useToast();
  const sample = { kind: 'lyrics', lines: ['Santo, santo'] };
  const [scope, setScope] = useState('all');   // 'all' | 'song'
  const churchImgs = church?.images || [];
  const groups = ['Todas', ...new Set(THEMES.map(t => t.group)), 'Imágenes de la iglesia', 'Mis imágenes'];
  // Guardar la pantalla de espera actual como diseño de la iglesia (administración de la iglesia).
  async function saveToChurch(){
    const name = await askText('Nombre del diseño (lo verán todos en la iglesia)', { title: 'Guardar en la iglesia', value: 'Mi pantalla de espera', ok: 'Guardar' });
    if (!name?.trim()) return;
    const d = { id: Math.random().toString(36).slice(2, 10), name: name.trim(), ...designOf(raw) };
    try { setChurch(await api('/church', { method: 'PUT', body: { standby_designs: [...(church.standby_designs || []), d], ...(!church.standby_default ? { standby_default: d.id } : {}) } })); toast(`Diseño «${d.name}» guardado en la iglesia`); }
    catch (e) { toast(e.message, 'error'); }
  }
  const [cat, setCat] = useState('Todas');
  const songTheme = song && settings.songThemes?.[song.id];
  const selected = scope === 'song' && song ? songTheme : settings.theme;
  const apply = id => scope === 'song' && song ? set({ songThemes: { ...settings.songThemes, [song.id]: id } }) : set({ theme: id, overlay: null });
  const Thumb = ({ t }) => <button className={`theme-thumb ${selected === t.id ? 'on' : ''}`} onClick={() => apply(t.id)} title={t.name}>
    <Stage slide={sample} theme={t} settings={{ ...settings, overlay: null, logoCorner: false }} animate={false} /><span>{t.name}</span></button>;
  const visible = cat === 'Todas' ? THEMES : THEMES.filter(t => t.group === cat);
  return <aside className="present-panel">
    <div className="pp-head"><b><Palette size={16} /> Plantilla</b><button className="icon-btn dark" onClick={onClose}><X size={16} /></button></div>

    <h4><Coffee size={14} /> Pantalla de espera</h4>
    <StandbyEditor dark value={raw} onChange={set} church={church} uploaded={uploaded} lyricsTheme={theme} onUploadGroup={openMedia} onCount={onCount}
      designs={church?.standby_designs} defaultId={church?.standby_default} />
    {church?.can_edit && <button className="btn ghost-dark sm" onClick={saveToChurch}><Save size={14} /> Guardar como diseño de la iglesia</button>}

    <h4><Palette size={14} /> Fondo de la letra · {THEMES.length + uploaded.length} diseños</h4>
    {song && <div className="seg-toggle">
      <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>Todas las canciones</button>
      <button className={scope === 'song' ? 'on' : ''} onClick={() => setScope('song')}>Solo «{song.title}»</button>
    </div>}
    {scope === 'song' && songTheme && <button className="link-btn small" onClick={() => { const { [song.id]: _, ...rest } = settings.songThemes; set({ songThemes: rest }); }}>Quitar el fondo propio de esta canción</button>}
    <div className="cat-chips">{groups.map(g => <button key={g} className={cat === g ? 'on' : ''} onClick={() => setCat(g)}>{g}</button>)}</div>
    {cat !== 'Mis imágenes' && cat !== 'Imágenes de la iglesia' && <div className="theme-grid">{visible.map(t => <Thumb key={t.id} t={t} />)}</div>}
    {(cat === 'Todas' || cat === 'Imágenes de la iglesia') && churchImgs.length > 0 && <>
      {cat === 'Todas' && <h4>Imágenes de la iglesia</h4>}
      <div className="theme-grid">{churchImgs.map(i => <Thumb key={i.id} t={themeById(churchImageId(church, i), [], churchImgs)} />)}</div>
    </>}
    {cat === 'Imágenes de la iglesia' && !churchImgs.length && <p className="muted small">La librería de la iglesia está vacía. Se sube desde «Pantalla de espera → Fondo → Imágenes de la iglesia» o en Mi iglesia.</p>}
    {(cat === 'Todas' || cat === 'Mis imágenes') && <>
      {cat === 'Todas' && <h4>Mis imágenes</h4>}
      {uploaded.length > 0 && <div className="theme-grid">{uploaded.map(b => <Thumb key={b.id} t={themeById(mediaThemeId(b), uploaded)} />)}</div>}
      <button className="btn ghost-dark sm" onClick={openMedia}><Upload size={14} /> Subir imágenes de la computadora</button>
    </>}
    <label className="pp-row"><span>Color del texto</span><select value={settings.textColor} onChange={e => set({ textColor: e.target.value })}>{TEXT_COLORS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>

    <h4>Logo</h4>
    <label className="pp-row"><span>Logo</span><select value={settings.logoImage} onChange={e => set({ logoImage: e.target.value })}>
      <option value="">Logo de la iglesia</option>
      {uploaded.map(b => <option key={b.id} value={b.id}>Imagen: {b.original_name}</option>)}
    </select></label>
    <label className="pp-check"><input type="checkbox" checked={settings.logoCorner} onChange={e => set({ logoCorner: e.target.checked })} /> Logo chico en la esquina de cada diapositiva</label>
    <p className="muted small">Las plantillas del grupo <b>Iglesia</b> muestran el logo de fondo. Para usar tu propio logo, subilo en <b>Imágenes</b> y tocá “Logo”.</p>

    <h4><Type size={14} /> Texto</h4>
    <label className="pp-row"><span>Líneas por diapositiva</span><select value={settings.perSlide} onChange={e => set({ perSlide: Number(e.target.value) })}>{[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
    <label className="pp-row"><span>Cortar frases largas</span><select value={settings.maxChars} onChange={e => set({ maxChars: Number(e.target.value) })}><option value={0}>No</option><option value={30}>Cortas (30)</option><option value={42}>Medias (42)</option><option value={60}>Largas (60)</option></select></label>
    <label className="pp-row"><span>Tamaño</span><input type="range" min="0.6" max="1.6" step="0.05" value={settings.size} onChange={e => set({ size: Number(e.target.value) })} /></label>
    <label className="pp-row"><span>Tipografía</span><select value={settings.font} onChange={e => set({ font: e.target.value })}>{Object.entries(FONTS).map(([k, f]) => <option key={k} value={k}>{f.name}</option>)}</select></label>
    <label className="pp-row"><span>Posición</span><select value={settings.position} onChange={e => set({ position: e.target.value })}><option value="center">Centro</option><option value="bottom">Abajo (transmisión)</option><option value="top">Arriba</option></select></label>
    <label className="pp-row"><span>Oscurecer fondo</span><input type="range" min="0" max="0.8" step="0.05" value={settings.overlay ?? theme.overlay ?? 0} onChange={e => set({ overlay: Number(e.target.value) })} /></label>
    <label className="pp-check"><input type="checkbox" checked={settings.upper} onChange={e => set({ upper: e.target.checked })} /> MAYÚSCULAS</label>
    <label className="pp-check"><input type="checkbox" checked={settings.titleSlide} onChange={e => set({ titleSlide: e.target.checked })} /> Portada con el título de cada canción</label>
    <label className="pp-check"><input type="checkbox" checked={settings.label} onChange={e => set({ label: e.target.checked })} /> Mostrar nombre de la sección (Coro, Estrofa…)</label>
    <button className="btn ghost-dark sm" onClick={reset}>Restablecer todo</button>
  </aside>;
}

/** Ventana que va al proyector: solo muestra lo que está en vivo, sin controles. */
export function ScreenWindow(){
  const [state, setState] = useState(() => { const s = savedSettings(); return { slide: standbySlide(s), theme: standbyThemeOf(s, themeById(s.theme), []), settings: s }; });
  const receiver = isCastReceiver(); // dibujada por Chrome para un Chromecast / TV
  const [hint, setHint] = useState(!receiver);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    document.title = 'SION Music · Proyector';
    if (receiver) { listenAsReceiver(data => { if (data.type === 'state' && data.slide) { setState(data); setConnected(true); } }); return; }
    const ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = ({ data }) => { if (data.type === 'state' && data.slide) { setState(data); setConnected(true); } };
    ch.postMessage({ type: 'hello' });
    const k = e => { ch.postMessage({ type: 'key', key: e.key }); if ([' ', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp'].includes(e.key)) e.preventDefault(); };
    const bye = () => ch.postMessage({ type: 'bye' });
    window.addEventListener('keydown', k);
    window.addEventListener('beforeunload', bye);
    const t = setTimeout(() => setHint(false), 6000);
    return () => { bye(); ch.close(); window.removeEventListener('keydown', k); window.removeEventListener('beforeunload', bye); clearTimeout(t); };
  }, []);
  const toggleFs = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); setHint(false); };
  return <div className="screen-window" onDoubleClick={toggleFs}>
    <Stage slide={state.slide} theme={state.theme} settings={state.settings} sound />
    {hint && <div className="screen-hint">Arrastrá esta ventana al proyector y hacé <b>doble clic</b> para pantalla completa{!connected && <><br />Esperando la ventana de control…</>}</div>}
  </div>;
}
