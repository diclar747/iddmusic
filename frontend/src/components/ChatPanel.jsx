import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Send, Smile, ImagePlus, Music2, X, Reply, Trash2, Copy, BellOff, Bell, Loader2, ChevronDown, ArrowLeft, Users, Search, Plus, Zap, BellRing, Eraser } from 'lucide-react';
import { api, protectedUrl, session } from '../api.js';
import { useToast } from '../ui.jsx';
import { ask } from '../lib/dialog.jsx';
import { usePushState, enablePush } from '../lib/push.js';
import { chatMessages, chatSend, chatReact, chatDelete, chatTyping, chatMute, chatRead, chatImage, chatClear, subscribeChat, registerDevice } from '../lib/chat.js';

// Emojis por grupo (los de adoración primero).
const EMOJIS = {
  'Adoración': '🙏 🙌 ✝️ ⛪ 🕊️ 🔥 ✨ 🎵 🎶 🎤 🎸 🎹 🥁 🎺 🎻 🪕 🎧 📖 💒 👑 🌟 💫 ☀️ 🌈 🕯️ 💐'.split(' '),
  'Caras': '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤗 🤭 🤔 🤐 😐 😑 😶 🙄 😏 😬 😌 😴 😷 🤒 🥳 😎 🤓 😕 😟 🙁 😮 😯 😲 😳 🥺 😢 😭 😱 😤 😡 🥹 🫡 🫶'.split(' '),
  'Gestos': '👍 👎 👏 🙌 👐 🤲 🤝 🙏 ✌️ 🤞 🤟 🤘 👌 🤌 👈 👉 👆 👇 ☝️ ✋ 🖐️ 👋 💪 🫰 ✍️ 👀'.split(' '),
  'Corazones': '❤️ 🧡 💛 💚 💙 💜 🤍 🖤 🤎 💕 💞 💓 💗 💖 💘 💝 ❣️ 💯 ✅ ❌ ⚠️ ⏰ ⏳ 📌 📍'.split(' '),
  'Cosas': '☕ 🍞 🍕 🍰 🎂 🎉 🎊 🎁 📅 🗓️ 📝 📎 📷 🎬 💡 🔔 🔊 🔇 🎚️ 🎛️ 🪑 🚗 🏠 🌙 ⭐'.split(' ')
};
// Frases rápidas para el ensayo y el culto (un toque y se envían).
const QUICK = ['Cambiamos de canción 🔄', 'Repetimos el coro 🔁', 'Vamos a la siguiente ⏭️', 'Más lento 🐢', 'Más rápido ⚡', 'Subimos un tono ⬆️', 'Bajamos un tono ⬇️', 'Terminamos acá 🛑', 'Pantalla de espera ⏸️', 'Listos, empezamos 🙏', 'Amén 🙌'];

const COLORS = ['#e07a5f', '#3d9970', '#5b8def', '#c86bd8', '#e0a43a', '#2bb3b1', '#d8586f', '#7a8cff', '#8fb339', '#ff8f5a'];
const colorOf = id => { let h = 0; for (const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const hhmm = d => new Date(d).toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hour12: false });
function dayLabel(d){
  const x = new Date(d), t = new Date(); const y = new Date(); y.setDate(t.getDate() - 1);
  if (x.toDateString() === t.toDateString()) return 'Hoy';
  if (x.toDateString() === y.toDateString()) return 'Ayer';
  return x.toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'long' });
}
// Enlaces y saltos de línea en el texto.
function Rich({ text }){
  const parts = String(text || '').split(/(https?:\/\/[^\s]+)/g);
  return parts.map((p, i) => /^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer noopener">{p}</a> : <React.Fragment key={i}>{p}</React.Fragment>);
}
// Solo emojis (se muestran grandes). Los números y letras no cuentan, aunque Unicode los marque como parte de emojis.
const onlyEmoji = t => !!t && t.length <= 12 && /\p{Extended_Pictographic}/u.test(t) && !/[\p{L}\p{N}]/u.test(t) && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\s)+$/u.test(t);

function ChatImage({ gid, id, onOpen }){
  const [url, setUrl] = useState(null);
  useEffect(() => { let ok = true; protectedUrl(`/chat/${gid}/files/${id}`).then(u => ok && setUrl(u)).catch(() => {}); return () => { ok = false; }; }, [gid, id]);
  return url ? <img className="ch-img" src={url} alt="Foto" onClick={() => onOpen(url)} loading="lazy" /> : <div className="ch-img loading"><Loader2 className="spin" size={18} /></div>;
}

/**
 * Chat de un grupo. variant: 'page' (pantalla completa en la app), 'side' (panel en Proyectar), 'sheet' (Músicos).
 * songs: repertorio actual para compartir rápido una canción.
 */
export default function ChatPanel({ gid, variant = 'page', songs = [], onClose, onBack }){
  const toast = useToast();
  const me = session.user?.id;
  const [data, setData] = useState(null);       // { group, members, reactions, online }
  const [msgs, setMsgs] = useState([]);
  const [more, setMore] = useState(false);
  const [loadingOld, setLoadingOld] = useState(false);
  const [online, setOnline] = useState([]);
  const [typing, setTyping] = useState({});     // userId -> { name, at }
  const [text, setText] = useState('');
  const [reply, setReply] = useState(null);
  const [panel, setPanel] = useState(null);     // 'emoji' | 'quick' | 'song'
  const [menu, setMenu] = useState(null);       // id del mensaje con el menú abierto
  const [viewer, setViewer] = useState(null);
  const [sending, setSending] = useState(false);
  const [muted, setMuted] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(0);
  const [firstUnread, setFirstUnread] = useState(null);
  const [emojiTab, setEmojiTab] = useState('Adoración');
  const listRef = useRef(null), inputRef = useRef(null), fileRef = useRef(null), lastTyping = useRef(0), stick = useRef(true), rootRef = useRef(null);
  // Teléfono: el chat ocupa exactamente lo que se ve (sin el teclado). Así el encabezado queda fijo arriba y la caja
  // de texto justo encima del teclado, sin que la página se corra.
  useEffect(() => {
    const vv = window.visualViewport, el = rootRef.current;
    if (!vv || !el || variant === 'side') return;
    // Al abrir el teclado, Android «empuja» hacia arriba el contenido del chat para mostrar la caja de texto
    // (aunque tenga overflow:hidden) y el encabezado se va de la pantalla. El chat nunca se desplaza: solo la lista.
    const pin = () => { if (el.scrollTop) el.scrollTop = 0; if (el.parentElement?.scrollTop) el.parentElement.scrollTop = 0; };
    const fit = () => {
      if (window.innerWidth > 860) { el.classList.remove('vv-fit'); el.style.removeProperty('--vvh'); el.style.removeProperty('--vvt'); return; }
      el.classList.add('vv-fit');
      el.style.setProperty('--vvh', `${vv.height}px`);
      el.style.setProperty('--vvt', `${vv.offsetTop}px`);
      pin();
      if (stick.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
      requestAnimationFrame(pin);
    };
    fit();
    const late = () => setTimeout(fit, 350); // el teclado termina de abrirse un instante después del foco
    vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); window.addEventListener('resize', fit);
    el.addEventListener('scroll', pin); el.addEventListener('focusin', late);
    // Mientras el chat ocupa la pantalla del teléfono, la página de atrás no se mueve.
    const html = document.documentElement, prev = html.style.overflow;
    if (window.innerWidth <= 860) html.style.overflow = 'hidden';
    return () => {
      vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); window.removeEventListener('resize', fit);
      el.removeEventListener('scroll', pin); el.removeEventListener('focusin', late);
      el.classList.remove('vv-fit'); html.style.overflow = prev;
    };
  }, [variant]);
  const push = usePushState();

  // Carga inicial + mensajes en vivo.
  useEffect(() => {
    let alive = true;
    setData(null); setMsgs([]); setReply(null); setPanel(null);
    chatMessages(gid).then(d => {
      if (!alive) return;
      setData(d); setMsgs(d.items); setMore(d.more); setOnline(d.online || []);
      const mine = (d.reads || []).find(r => r.user_id === me);
      const fu = d.items.find(m => m.user_id !== me && (!mine || new Date(m.created_at) > new Date(mine.last_read_at)));
      setFirstUnread(fu?.id || null);
      chatList_muted(gid).then(m => alive && setMuted(m));
      chatRead(gid);
    }).catch(e => toast(e.message, 'error'));
    const stop = subscribeChat(gid, {
      message: m => {
        setMsgs(l => l.some(x => x.id === m.id) ? l : [...l, m]);
        setTyping(t => { const n = { ...t }; delete n[m.user_id]; return n; });
        if (document.visibilityState === 'visible') chatRead(gid);
        if (!stick.current && m.user_id !== me) setNewBelow(n => n + 1);
      },
      update: m => setMsgs(l => l.map(x => x.id === m.id ? m : x)),
      cleared: () => { setMsgs([]); setMore(false); setFirstUnread(null); setReply(null); },
      typing: t => { if (t.user_id !== me) setTyping(x => ({ ...x, [t.user_id]: { name: t.name, at: Date.now() } })); },
      presence: p => setOnline(p.online || []),
      hello: p => setOnline(p.online || [])
    });
    return () => { alive = false; stop(); };
  }, [gid]);
  // «Escribiendo…» se borra solo.
  useEffect(() => { const t = setInterval(() => setTyping(x => { const n = {}; for (const [k, v] of Object.entries(x)) if (Date.now() - v.at < 4500) n[k] = v; return Object.keys(n).length === Object.keys(x).length ? x : n; }), 1500); return () => clearInterval(t); }, []);
  useEffect(() => { const v = () => { if (document.visibilityState === 'visible') chatRead(gid); }; document.addEventListener('visibilitychange', v); return () => document.removeEventListener('visibilitychange', v); }, [gid]);

  // Bajar al último mensaje (si ya estaba abajo o si lo mandé yo).
  useLayoutEffect(() => {
    const el = listRef.current; if (!el) return;
    const last = msgs[msgs.length - 1];
    if (stick.current || last?.user_id === me) { el.scrollTop = el.scrollHeight; setNewBelow(0); }
  }, [msgs.length]);
  useEffect(() => { // al abrir, ir a los no leídos o al final
    const el = listRef.current; if (!el || !data) return;
    requestAnimationFrame(() => {
      const u = firstUnread && el.querySelector(`[data-id="${firstUnread}"]`);
      if (u) { u.scrollIntoView({ block: 'center' }); stick.current = false; } else el.scrollTop = el.scrollHeight;
    });
  }, [!!data]);
  const onScroll = () => {
    const el = listRef.current; if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    stick.current = bottom; setAtBottom(bottom); if (bottom) setNewBelow(0);
    if (el.scrollTop < 80 && more && !loadingOld) loadOlder();
  };
  async function loadOlder(){
    const el = listRef.current; if (!msgs.length) return;
    setLoadingOld(true);
    const h = el.scrollHeight;
    try {
      const d = await chatMessages(gid, msgs[0].created_at);
      setMsgs(l => [...d.items.filter(x => !l.some(y => y.id === x.id)), ...l]); setMore(d.more);
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - h + el.scrollTop; });
    } catch { /* */ } finally { setLoadingOld(false); }
  }
  const toBottom = () => { const el = listRef.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); stick.current = true; setNewBelow(0); };

  async function send(body = text, extra = {}){
    const t = String(body || '').trim();
    if (!t && !extra.kind) return;
    setSending(true);
    try {
      const m = await chatSend(gid, { body: t, reply_to: reply?.id || null, ...extra });
      setMsgs(l => l.some(x => x.id === m.id) ? l : [...l, m]);
      if (body === text) setText('');
      setReply(null); setPanel(null); stick.current = true;
      inputRef.current?.focus({ preventScroll: true });
    } catch (e) { toast(e.message, 'error'); } finally { setSending(false); }
  }
  async function sendPhoto(file){
    if (!file) return;
    setSending(true);
    try { const m = await chatImage(gid, file, text.trim(), reply?.id || null); setMsgs(l => l.some(x => x.id === m.id) ? l : [...l, m]); setText(''); setReply(null); stick.current = true; }
    catch (e) { toast(e.message, 'error'); } finally { setSending(false); }
  }
  const onType = v => {
    setText(v);
    if (v && Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); chatTyping(gid); }
  };
  const react = (m, e) => { setMenu(null); chatReact(gid, m.id, e).then(u => setMsgs(l => l.map(x => x.id === u.id ? u : x))).catch(err => toast(err.message, 'error')); };
  const remove = async m => { setMenu(null); if (!(await ask('¿Borrar este mensaje para todos?', { danger: true, ok: 'Borrar' }))) return; chatDelete(gid, m.id).then(u => setMsgs(l => l.map(x => x.id === u.id ? u : x))).catch(e => toast(e.message, 'error')); };
  const clearAll = async () => {
    if (!(await ask(`¿Vaciar el chat de ${data?.group?.name || 'este grupo'}? Se borran todos los mensajes y fotos para todos los integrantes, y no se pueden recuperar.`, { danger: true, ok: 'Vaciar chat' }))) return;
    chatClear(gid).then(r => { setMsgs([]); setMore(false); setFirstUnread(null); toast(`Chat vaciado (${r.deleted} ${r.deleted === 1 ? 'mensaje' : 'mensajes'})`); window.dispatchEvent(new Event('sion-chat-changed')); }).catch(e => toast(e.message, 'error'));
  };
  const toggleMute = () => chatMute(gid, !muted).then(r => { setMuted(r.muted); toast(r.muted ? 'Notificaciones de este grupo silenciadas' : 'Notificaciones de este grupo activadas'); window.dispatchEvent(new Event('sion-chat-changed')); }).catch(e => toast(e.message, 'error'));

  const members = data?.members || [];
  const nameOf = id => members.find(x => x.id === id)?.name || '';
  const typingNames = Object.values(typing).map(x => x.name).filter(Boolean);
  const isLeader = members.find(x => x.id === me)?.group_role === 'leader';
  // Quién leyó mi último mensaje.
  const lastMine = [...msgs].reverse().find(m => m.user_id === me && !m.deleted);
  const seenBy = lastMine ? (data?.reads || []).filter(r => r.user_id !== me && new Date(r.last_read_at) >= new Date(lastMine.created_at)).length : 0;

  const items = useMemo(() => {
    const out = []; let prevDay = '', prev = null;
    for (const m of msgs) {
      const day = new Date(m.created_at).toDateString();
      if (day !== prevDay) { out.push({ sep: dayLabel(m.created_at), key: 'd' + day }); prevDay = day; prev = null; }
      if (m.id === firstUnread) out.push({ unread: true, key: 'u' + m.id });
      const grouped = prev && prev.user_id === m.user_id && new Date(m.created_at) - new Date(prev.created_at) < 4 * 60000 && !m.reply;
      out.push({ m, grouped, key: m.id }); prev = m;
    }
    return out;
  }, [msgs, firstUnread]);

  return <div ref={rootRef} className={`chat chat-${variant}`} onClick={() => menu && setMenu(null)}>
    <header className="ch-head">
      {onBack && <button className="ch-ic" onClick={onBack} title="Volver"><ArrowLeft size={19} /></button>}
      <div className="ch-avatar group"><Users size={18} /></div>
      <div className="ch-title"><b>{data?.group?.name || 'Chat del grupo'}</b>
        <small>{typingNames.length ? <span className="ch-typing-txt">{typingNames.join(', ')} {typingNames.length > 1 ? 'están' : 'está'} escribiendo…</span>
          : <>{members.length} integrantes{online.length ? <> · <i className="ch-dot" /> {online.length} en el chat</> : null}</>}</small></div>
      {isLeader && msgs.length > 0 && <button className="ch-ic" onClick={clearAll} title="Vaciar el chat (borra todos los mensajes del grupo)"><Eraser size={18} /></button>}
      <button className="ch-ic" onClick={toggleMute} title={muted ? 'Activar notificaciones del grupo' : 'Silenciar notificaciones del grupo'}>{muted ? <BellOff size={18} /> : <Bell size={18} />}</button>
      {onClose && <button className="ch-ic" onClick={onClose} title="Cerrar"><X size={19} /></button>}
    </header>

    {push === 'off' && <div className="ch-push"><BellRing size={16} /><span>Activá las notificaciones para enterarte cuando escriban en el grupo.</span>
      <button onClick={() => enablePush().then(() => { registerDevice(); toast('Listo: te van a llegar los mensajes del grupo.'); }).catch(e => toast(e.message, 'error'))}>Activar</button></div>}

    <div className="ch-list" ref={listRef} onScroll={onScroll}>
      {!data && <div className="ch-empty"><Loader2 className="spin" size={22} /></div>}
      {data && !msgs.length && <div className="ch-empty"><div className="ch-hello">👋🎶</div><b>Chat de {data.group.name}</b><span>Escribile al grupo y a quien proyecta: cambios de canción, avisos del ensayo, fotos… Les llega una notificación a todos.</span></div>}
      {loadingOld && <div className="ch-more"><Loader2 className="spin" size={16} /></div>}
      {items.map(it => it.sep ? <div key={it.key} className="ch-sep"><span>{it.sep}</span></div>
        : it.unread ? <div key={it.key} className="ch-unread"><span>Mensajes nuevos</span></div>
        : <Bubble key={it.key} m={it.m} grouped={it.grouped} mine={it.m.user_id === me} gid={gid} me={me} nameOf={nameOf} reactions={data?.reactions || []}
            menuOpen={menu === it.m.id} setMenu={setMenu} onReply={() => { setReply(it.m); setMenu(null); inputRef.current?.focus({ preventScroll: true }); }}
            onReact={e => react(it.m, e)} onDelete={(it.m.user_id === me || isLeader) ? () => remove(it.m) : null}
            onCopy={() => { navigator.clipboard?.writeText(it.m.body || ''); setMenu(null); toast('Copiado'); }} onImage={setViewer}
            seen={lastMine?.id === it.m.id ? seenBy : null} />)}
      {typingNames.length > 0 && <div className="ch-typing"><span /><span /><span /></div>}
    </div>
    {!atBottom && <button className="ch-down" onClick={toBottom}>{newBelow > 0 && <b>{newBelow}</b>}<ChevronDown size={20} /></button>}

    {panel === 'emoji' && <div className="ch-tray emoji">
      <div className="ch-tabs">{Object.keys(EMOJIS).map(k => <button key={k} className={k === emojiTab ? 'on' : ''} onClick={() => setEmojiTab(k)}>{EMOJIS[k][0]} <span>{k}</span></button>)}</div>
      <div className="ch-emojis">{EMOJIS[emojiTab].map(e => <button key={e} onClick={() => { setText(t => t + e); inputRef.current?.focus({ preventScroll: true }); }}>{e}</button>)}</div>
    </div>}
    {panel === 'quick' && <div className="ch-tray quick">{QUICK.map(q => <button key={q} onClick={() => send(q)}>{q}</button>)}</div>}
    {panel === 'song' && <SongShare songs={songs} onPick={s => send(text, { kind: 'song', song_id: s.id, key: s.key })} />}

    {reply && <div className="ch-replying"><Reply size={15} /><div><b>{reply.user_id === me ? 'Vos' : reply.user_name}</b><span>{reply.kind === 'image' ? '📷 Foto' : reply.kind === 'song' ? `🎵 ${reply.meta?.title}` : reply.body}</span></div><button onClick={() => setReply(null)}><X size={16} /></button></div>}
    <div className="ch-compose">
      <button className={`ch-ic ${panel === 'emoji' ? 'on' : ''}`} onClick={() => setPanel(p => p === 'emoji' ? null : 'emoji')} title="Emojis"><Smile size={21} /></button>
      <button className={`ch-ic ${panel === 'quick' ? 'on' : ''}`} onClick={() => setPanel(p => p === 'quick' ? null : 'quick')} title="Frases rápidas"><Zap size={20} /></button>
      <textarea ref={inputRef} rows={1} value={text} placeholder="Escribí un mensaje…" maxLength={4000}
        onChange={e => onType(e.target.value)} onFocus={() => panel === 'emoji' && window.innerWidth < 700 && setPanel(null)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.innerWidth > 700) { e.preventDefault(); send(); } }}
        style={{ height: Math.min(124, 40 + 20 * Math.max(0, text.split('\n').length - 1)) + 'px' }} />
      <button className={`ch-ic ${panel === 'song' ? 'on' : ''}`} onClick={() => setPanel(p => p === 'song' ? null : 'song')} title="Compartir una canción"><Music2 size={20} /></button>
      <button className="ch-ic" onClick={() => fileRef.current?.click()} title="Enviar una foto"><ImagePlus size={20} /></button>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { sendPhoto(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="ch-send" disabled={sending || !text.trim()} onClick={() => send()} title="Enviar">{sending ? <Loader2 className="spin" size={19} /> : <Send size={19} />}</button>
    </div>
    {viewer && <div className="ch-viewer" onClick={() => setViewer(null)}><img src={viewer} alt="Foto" /><button><X size={22} /></button></div>}
  </div>;
}

// Si este grupo está silenciado para mí (viene en la lista de chats).
async function chatList_muted(gid){ try { const d = await api('/chat'); return !!d.items.find(x => x.group_id === gid)?.muted; } catch { return false; } }

const ALL_EMOJIS = [...new Set(Object.values(EMOJIS).flat())];

function Bubble({ m, grouped, mine, gid, me, nameOf, reactions, menuOpen, setMenu, onReply, onReact, onDelete, onCopy, onImage, seen }){
  const press = useRef(null), rowRef = useRef(null);
  const [up, setUp] = useState(false);       // el menú se abre hacia arriba si el mensaje está abajo de todo
  const [more, setMore] = useState(false);   // todos los emojis para reaccionar
  const big = m.kind === 'text' && onlyEmoji(m.body);
  const rx = Object.entries(m.reactions || {}).filter(([, ids]) => ids.length);
  const openMenu = e => {
    e?.stopPropagation?.();
    if (m.deleted) return;
    const list = rowRef.current?.closest('.ch-list'), r = rowRef.current?.getBoundingClientRect();
    if (list && r) setUp(r.bottom > list.getBoundingClientRect().bottom - 260);
    setMore(false);
    setMenu(menuOpen ? null : m.id);
  };
  // Tocar el mensaje abre las reacciones (salvo si se toca una foto, una canción o un enlace).
  const onTap = e => { if (e.target.closest('a,img,button')) return; openMenu(e); };
  return <div ref={rowRef} data-id={m.id} className={`ch-row ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''} ${menuOpen ? 'active' : ''}`}>
    {!mine && <div className="ch-av" style={{ background: grouped ? 'transparent' : colorOf(m.user_id) }}>{grouped ? '' : initials(m.user_name)}</div>}
    <div className="ch-col">
      <div className="ch-bwrap">
      <div className={`ch-bubble ${big ? 'big' : ''} ${m.deleted ? 'deleted' : ''} k-${m.kind}`}
        onClick={onTap} onContextMenu={e => { e.preventDefault(); openMenu(e); }}>
        {!mine && !grouped && <b className="ch-name" style={{ color: colorOf(m.user_id) }}>{m.user_name}</b>}
        {m.reply && <div className="ch-quote"><b>{m.reply.user_name}</b><span>{m.reply.deleted ? 'Mensaje borrado' : m.reply.kind === 'image' ? '📷 Foto' : m.reply.kind === 'song' ? '🎵 Canción' : m.reply.body}</span></div>}
        {m.deleted ? <i>🚫 Mensaje borrado</i> : <>
          {m.kind === 'image' && <ChatImage gid={gid} id={m.meta?.file} onOpen={onImage} />}
          {m.kind === 'song' && <a className="ch-song" href={`#/songs/${m.meta?.id}`} onClick={e => e.stopPropagation()}>
            <span className="ch-song-ic"><Music2 size={20} /></span><span><b>{m.meta?.title}</b><small>{[m.meta?.author, m.meta?.key && `Tono ${m.meta.key}`].filter(Boolean).join(' · ')}</small></span></a>}
          {m.body && <div className="ch-text"><Rich text={m.body} /></div>}
        </>}
        <span className="ch-meta">{hhmm(m.created_at)}{mine && seen != null && seen > 0 ? <em> · visto por {seen}</em> : null}</span>
      </div>
      {!m.deleted && <button className="ch-react-btn" onClick={openMenu} title="Reaccionar"><Smile size={17} /></button>}
      </div>
      {rx.length > 0 && <div className="ch-rx">{rx.map(([e, ids]) => <button key={e} className={ids.includes(me) ? 'mine' : ''} onClick={() => onReact(e)} title={ids.map(nameOf).filter(Boolean).join(', ')}>{e} {ids.length > 1 ? ids.length : ''}</button>)}</div>}
      {menuOpen && <div className={`ch-menu ${up ? 'up' : ''}`} onClick={e => e.stopPropagation()}>
        <div className="ch-menu-rx">{reactions.map(e => <button key={e} onClick={() => onReact(e)}>{e}</button>)}
          <button className={`ch-rx-more ${more ? 'on' : ''}`} onClick={() => setMore(x => !x)} title="Más emojis"><Plus size={18} /></button></div>
        {more && <div className="ch-menu-all">{ALL_EMOJIS.map(e => <button key={e} onClick={() => onReact(e)}>{e}</button>)}</div>}
        <button onClick={onReply}><Reply size={16} /> Responder</button>
        {m.body && <button onClick={onCopy}><Copy size={16} /> Copiar</button>}
        {onDelete && <button className="danger" onClick={onDelete}><Trash2 size={16} /> Borrar</button>}
      </div>}
    </div>
  </div>;
}

/** Compartir una canción: las del repertorio actual primero, o buscar en el cancionero. */
function SongShare({ songs, onPick }){
  const [q, setQ] = useState('');
  const [all, setAll] = useState(null);
  useEffect(() => { if (q.trim().length >= 2 && !all) api('/songs').then(d => setAll(d.items)).catch(() => setAll([])); }, [q]);
  const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const found = q.trim().length >= 2 ? (all || []).filter(s => norm(`${s.title} ${s.author}`).includes(norm(q))).slice(0, 20) : [];
  const list = q.trim().length >= 2 ? found.map(s => ({ id: s.id, title: s.title, author: s.author, key: s.original_key })) : songs.map(s => ({ id: s.id, title: s.title, author: s.author, key: s.original_key }));
  return <div className="ch-tray song">
    <div className="ch-song-search"><Search size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar en el cancionero…" /></div>
    {!q && songs.length > 0 && <small className="ch-tray-t">Del repertorio</small>}
    <div className="ch-song-list">{list.filter(s => !String(s.id).startsWith('local-')).map(s => <button key={s.id} onClick={() => onPick(s)}><Music2 size={15} /><span><b>{s.title}</b><small>{[s.author, s.key].filter(Boolean).join(' · ')}</small></span><Plus size={15} /></button>)}
      {!list.length && <span className="ch-tray-t">{q.trim().length >= 2 ? (all ? 'No se encontraron canciones' : 'Buscando…') : 'Escribí el nombre de una canción'}</span>}</div>
  </div>;
}
