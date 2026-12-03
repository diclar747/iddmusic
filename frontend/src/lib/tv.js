// Smart TV sin Chromecast (ver backend/src/routes/tv.js): el TV abre sion.cd.com.py/tv y muestra un código;
// quien proyecta lo vincula y desde ahí le manda cada cambio por el servidor.
import { api, session } from '../api.js';

const listeners = new Set();
let tvs = [];
let loaded = false;
let sentSettings = '';
let pending = null, busy = false;

const emit = () => listeners.forEach(f => f(tvs));
export function refreshTvs(){
  if (!session.token) return Promise.resolve([]);
  return api('/tv/mine').then(d => { const had = tvs.length; tvs = d.items || []; loaded = true; emit(); if (tvs.length && !had && lastMsg) tvSend(lastMsg); return tvs; }).catch(() => tvs);
}
/** Lista de mis TV vinculados (se actualiza sola). */
export function onTvs(fn){
  listeners.add(fn); fn(tvs);
  if (!loaded) refreshTvs();
  const t = setInterval(() => { if (document.visibilityState === 'visible' && tvs.length) refreshTvs(); }, 20000);
  return () => { listeners.delete(fn); clearInterval(t); };
}
export async function claimTv(code, name){
  const d = await api('/tv/claim', { method: 'POST', body: { code, name } });
  sentSettings = ''; // el TV nuevo necesita los ajustes completos
  await refreshTvs();
  if (lastMsg) tvSend(lastMsg);
  return d.tv;
}
export async function unpairTv(id){ await api(`/tv/${id}`, { method: 'DELETE' }); await refreshTvs(); }

let lastMsg = null;
/** Manda al TV lo que muestra el proyector. Los ajustes (pueden pesar) solo cuando cambian. */
export function tvSend(msg){
  if (!msg || msg.type !== 'state') return;
  lastMsg = msg;
  if (!loaded) { loaded = true; refreshTvs(); return; }
  if (!tvs.length) return;
  pending = msg;
  if (!busy) flush();
}
async function flush(){
  busy = true;
  while (pending) {
    const m = pending; pending = null;
    const s = JSON.stringify(m.settings || null);
    const body = { slide: m.slide, theme: m.theme };
    if (s !== sentSettings) body.settings = m.settings;
    try {
      const d = await api('/tv/state', { method: 'PUT', body });
      if (body.settings) sentSettings = s;
      if (d.needSettings) { sentSettings = ''; if (!pending) pending = m; }
    } catch { /* sin conexión: se manda con el próximo cambio */ }
  }
  busy = false;
}

/* ---------- Lado del TV ---------- */
const KEY = 'idd_tv';
export const tvCreds = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
export async function tvRegister(){
  const prev = tvCreds();
  const res = await fetch('/api/tv', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(prev || {}) });
  if (!res.ok) throw new Error('No se pudo conectar con SION');
  const d = await res.json();
  try { localStorage.setItem(KEY, JSON.stringify({ id: d.id, secret: d.secret })); } catch { /* */ }
  window.__sionTv = { id: d.id, secret: d.secret };
  return d;
}
