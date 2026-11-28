// Notificaciones push del versículo del día: permiso, suscripción, diagnóstico y estado en este dispositivo.
// Cualquier falla se informa al servidor (Registros del sitio) para poder ver qué pasa en cada teléfono.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { isIOS, isStandalone } from './pwa.js';
import { report } from './report.js';

const LATER = 'sion_push_later';
const subs = new Set();
const changed = () => subs.forEach(f => f());

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** En iPhone/iPad las notificaciones solo funcionan con la app instalada (Compartir → Agregar a inicio). */
export const pushNeedsInstall = () => isIOS() && !isStandalone();

function keyBytes(b64){
  const s = (b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
const sameKey = (buf, b64) => { if (!buf) return true; const a = new Uint8Array(buf), b = keyBytes(b64); return a.length === b.length && a.every((x, i) => x === b[i]); };
const timeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

/** El service worker activo (lo registra si hace falta y espera a que esté listo). */
async function registration(){
  let reg = await navigator.serviceWorker.getRegistration('/');
  if (!reg) reg = await navigator.serviceWorker.register('/sw.js');
  await timeout(navigator.serviceWorker.ready, 15000, 'El servicio de la app no terminó de cargar. Cerrá y abrí la app de nuevo.');
  return reg;
}

/** 'unsupported' | 'install' (iPhone sin instalar) | 'denied' | 'on' | 'off' */
export async function pushState(){
  if (pushNeedsInstall()) return 'install';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = reg && await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Pide permiso (tiene que llamarse desde un toque del usuario), suscribe este dispositivo y lo registra en el servidor. */
export async function enablePush({ fresh = false } = {}){
  let step = 'inicio';
  try {
    if (pushNeedsInstall()) throw new Error('En iPhone o iPad primero instalá la app: Compartir → Agregar a inicio, y abrila desde el ícono.');
    if (!pushSupported()) throw new Error('Este navegador no permite notificaciones. Probá con Chrome actualizado.');
    step = 'permiso';
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(perm === 'denied'
      ? 'Las notificaciones quedaron bloqueadas para este sitio. Activalas en la configuración del navegador (el candado junto a la dirección → Notificaciones → Permitir).'
      : 'No se activaron las notificaciones.');
    step = 'servicio';
    const reg = await registration();
    step = 'clave';
    const { key } = await api('/push/key');
    if (!key) throw new Error('El servidor todavía no tiene listas las notificaciones. Probá en un minuto.');
    step = 'suscripción';
    let sub = await reg.pushManager.getSubscription();
    // Una suscripción vieja o hecha con otra clave no recibe nada: se reemplaza.
    if (sub && (fresh || !sameKey(sub.options?.applicationServerKey, key))) { await sub.unsubscribe().catch(() => {}); sub = null; }
    if (!sub) sub = await timeout(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }), 20000,
      'El teléfono no respondió al suscribirse. Revisá que Chrome tenga permiso de notificaciones en los ajustes del teléfono.');
    step = 'registro';
    await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
    changed();
    return sub;
  } catch (e) {
    report('push', `No se pudo activar (${step}): ${e.message || e}`);
    changed();
    throw e;
  }
}

export async function disablePush(){
  const reg = pushSupported() && await navigator.serviceWorker.getRegistration('/');
  const sub = reg && await reg.pushManager.getSubscription();
  if (sub) { await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  changed();
}

/** Al entrar: si este dispositivo ya está suscrito, lo vuelve a asociar al usuario actual (por si cambió de cuenta o se perdió el registro). */
export async function syncPush(){
  try {
    if (!pushSupported() || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  } catch (e) { report('push', `No se pudo sincronizar: ${e.message || e}`); }
}

/** Revisa paso a paso este dispositivo: [{ label, ok, detail }] */
export async function diagnosePush(){
  const out = [];
  const add = (label, ok, detail = '') => { out.push({ label, ok, detail }); return ok; };
  if (!add('Navegador compatible', pushSupported() && !pushNeedsInstall(), pushNeedsInstall() ? 'En iPhone/iPad hay que instalar la app (Compartir → Agregar a inicio) y abrirla desde el ícono.' : pushSupported() ? '' : 'Este navegador no tiene notificaciones push.')) return out;
  const perm = Notification.permission;
  if (!add('Permiso de notificaciones', perm === 'granted', perm === 'denied' ? 'Bloqueado. Candado junto a la dirección → Notificaciones → Permitir.' : perm === 'default' ? 'Todavía no se dio el permiso.' : '')) return out;
  let reg = null;
  try { reg = await navigator.serviceWorker.getRegistration('/'); } catch { /* */ }
  if (!add('Servicio de la app activo', !!reg?.active, reg?.active ? '' : 'Cerrá y abrí la app, o tocá "Reparar".')) return out;
  const sub = await reg.pushManager.getSubscription().catch(() => null);
  if (!add('Dispositivo suscrito', !!sub, sub ? '' : 'Tocá "Reparar" para suscribirlo.')) return out;
  const key = (await api('/push/key').catch(() => ({}))).key;
  if (!add('Clave correcta', !!key && sameKey(sub.options?.applicationServerKey, key), 'La suscripción es vieja: tocá "Reparar".')) return out;
  const mine = await api('/push/mine').catch(() => ({ items: [] }));
  add('Registrado en el servidor', mine.items.some(m => m.endpoint === sub.endpoint), 'El servidor no tiene este dispositivo: tocá "Reparar".');
  return out;
}

export const pushSnoozed = () => { try { return Date.now() < Number(localStorage.getItem(LATER) || 0); } catch { return false; } };
export const snoozePush = days => { try { localStorage.setItem(LATER, String(Date.now() + days * 86400000)); } catch { /* */ } };

/** Estado de las notificaciones en este dispositivo (se actualiza al activar o desactivar). */
export function usePushState(){
  const [state, setState] = useState(null);
  useEffect(() => {
    const load = () => pushState().then(setState).catch(() => setState('unsupported'));
    load(); subs.add(load);
    return () => subs.delete(load);
  }, []);
  return state;
}
