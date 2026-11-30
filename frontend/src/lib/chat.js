// Chat interno de los grupos: pedidos al servidor, mensajes en vivo (SSE) y contador de no leídos.
import { useEffect, useRef, useState } from 'react';
import { api, session } from '../api.js';

// Identificador de este teléfono/computadora: los mensajes que escribo acá cuentan como nuevos (y avisan) en
// mis otros dispositivos, aunque sea la misma cuenta (la computadora del proyector y un teléfono).
export function deviceId(){
  try {
    let d = localStorage.getItem('idd_device');
    if (!d) { d = 'd' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4); localStorage.setItem('idd_device', d); }
    return d;
  } catch { return null; }
}
let deviceSent = false;
/** Avisa al servidor qué suscripción push es la de este dispositivo (una vez por carga). */
export async function registerDevice(){
  if (deviceSent || !('serviceWorker' in navigator) || !session.token) return;
  deviceSent = true;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager?.getSubscription();
    if (sub?.endpoint) await api('/chat/device', { method: 'POST', body: { device: deviceId(), endpoint: sub.endpoint } });
    else deviceSent = false; // todavía sin notificaciones: se vuelve a intentar más tarde
  } catch { deviceSent = false; }
}
export const chatList = () => api(`/chat?device=${encodeURIComponent(deviceId() || '')}`);
export const chatMessages = (gid, before) => api(`/chat/${gid}/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`);
export const chatSend = (gid, body) => api(`/chat/${gid}/messages`, { method: 'POST', body: { ...body, device: deviceId() } });
export const chatReact = (gid, id, emoji) => api(`/chat/${gid}/messages/${id}/react`, { method: 'POST', body: { emoji } });
export const chatDelete = (gid, id) => api(`/chat/${gid}/messages/${id}`, { method: 'DELETE' });
export const chatTyping = gid => api(`/chat/${gid}/typing`, { method: 'POST', body: {} }).catch(() => {});
export const chatClear = gid => api(`/chat/${gid}/messages`, { method: 'DELETE' });
export const chatMute = (gid, muted) => api(`/chat/${gid}/mute`, { method: 'POST', body: { muted } });
export function chatRead(gid){
  return api(`/chat/${gid}/read`, { method: 'POST', body: { device: deviceId() } }).then(() => window.dispatchEvent(new Event('sion-chat-changed'))).catch(() => {});
}

/** Achica la foto antes de subirla (los teléfonos sacan fotos de 5 MB). */
async function shrink(file, max = 1600){
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 900 * 1024) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], (file.name || 'foto').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
export async function chatImage(gid, file, body = '', replyTo = null){
  const form = new FormData();
  form.append('file', await shrink(file));
  form.append('device', deviceId() || '');
  if (body) form.append('body', body);
  if (replyTo) form.append('reply_to', replyTo);
  return api(`/chat/${gid}/images`, { method: 'POST', form });
}

/** Mensajes en vivo del grupo. Reconecta solo. Devuelve la función para cortar. */
export function subscribeChat(gid, on, { watch = false } = {}){
  let stopped = false, ctrl = null, retry = 1000;
  (async () => {
    while (!stopped) {
      ctrl = new AbortController();
      try {
        const res = await fetch(`/api/chat/${gid}/stream?device=${encodeURIComponent(deviceId() || '')}${watch ? '&watch=1' : ''}`, { headers: { Authorization: `Bearer ${session.token}` }, signal: ctrl.signal, cache: 'no-store' });
        if (res.status === 401 || res.status === 403 || res.status === 404) { on.status?.('denied'); return; }
        if (!res.ok || !res.body) throw new Error('stream');
        on.status?.('live'); retry = 1000;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let i;
          while ((i = buf.indexOf('\n\n')) > -1) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            let event = 'message', data = '';
            for (const line of block.split('\n')) {
              if (line.startsWith('event: ')) event = line.slice(7);
              else if (line.startsWith('data: ')) data += line.slice(6);
            }
            if (!data) continue;
            try { on[event]?.(JSON.parse(data)); } catch { /* */ }
          }
        }
      } catch (e) { if (stopped || e.name === 'AbortError') return; }
      if (stopped) return;
      on.status?.('offline');
      await new Promise(r => setTimeout(r, retry));
      retry = Math.min(retry * 2, 10000);
    }
  })();
  return () => { stopped = true; ctrl?.abort(); };
}

/**
 * Mensajes sin leer de mis grupos: { total, byGroup:{gid:n}, items, peek }. Se actualiza solo.
 * Con watchGid (Proyectar, Músicos) escucha ese grupo en vivo: el contador sube al instante y `peek` trae el
 * último mensaje de otro integrante (para mostrar un adelanto junto al botón del chat).
 */
export function useChatUnread(watchGid = null, { paused = false } = {}){
  const [state, setState] = useState({ total: 0, byGroup: {}, items: [] });
  const [peek, setPeek] = useState(null);
  const pausedRef = useRef(paused); pausedRef.current = paused;
  useEffect(() => {
    if (!watchGid || !session.token) return;
    const me = session.user?.id, dev = deviceId();
    return subscribeChat(watchGid, {
      message: m => {
        if (m.user_id === me && (!m.device_id || m.device_id === dev)) return; // lo escribí en este mismo dispositivo
        window.dispatchEvent(new Event('sion-chat-changed'));
        if (!pausedRef.current) setPeek({ ...m, at: Date.now() });
      }
    }, { watch: true });
  }, [watchGid]);
  useEffect(() => { if (!peek) return; const t = setTimeout(() => setPeek(null), 8000); return () => clearTimeout(t); }, [peek]);
  useEffect(() => { if (paused) setPeek(null); }, [paused]);
  useEffect(() => {
    if (!session.token) return;
    registerDevice();
    let alive = true;
    const load = () => { registerDevice(); return chatList().then(d => {
      if (!alive) return;
      const byGroup = {}; let total = 0;
      for (const x of d.items || []) { byGroup[x.group_id] = x.unread; if (!x.muted) total += x.unread; }
      setState({ total, byGroup, items: d.items || [] });
    }).catch(() => {}); };
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    const onSw = e => { if (e.data?.type === 'chat-push') load(); };
    navigator.serviceWorker?.addEventListener('message', onSw);
    window.addEventListener('sion-chat-changed', load);
    document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(t); navigator.serviceWorker?.removeEventListener('message', onSw); window.removeEventListener('sion-chat-changed', load); document.removeEventListener('visibilitychange', load); };
  }, []);
  return { ...state, peek, clearPeek: () => setPeek(null) };
}

/** El aviso push del chat pide abrirlo: Proyectar y Músicos lo abren encima; el resto de la app navega. */
export function useOpenChatRequest(handler){
  const ref = useRef(handler); ref.current = handler;
  useEffect(() => {
    const onSw = e => { if (e.data?.type === 'open-chat' && e.data.gid) ref.current(e.data.gid); };
    const onWin = e => ref.current(e.detail);
    navigator.serviceWorker?.addEventListener('message', onSw);
    window.addEventListener('sion-open-chat', onWin);
    return () => { navigator.serviceWorker?.removeEventListener('message', onSw); window.removeEventListener('sion-open-chat', onWin); };
  }, []);
}
