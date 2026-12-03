// Transmisión a Chromecast / Google TV / Android TV (y pantallas que Chrome ofrezca en "Transmitir").
// Usa la Presentation API de Chrome/Edge: el navegador busca los dispositivos de la red (mDNS),
// muestra su propia lista para elegir y dibuja la página receptora enviándola al dispositivo.
// Hay dos salidas independientes (cada una a su propio Chromecast):
//   publicCast → #/screen   letra SIN acordes para la congregación
//   musicCast  → #/musicos  letra CON acordes para los músicos
// Las conexiones viven a nivel de la aplicación: siguen activas al cambiar de canción o de evento.
import { session } from '../api.js';
const apiSession = session;
import { report } from './report.js';

const MAX_MSG = 48 * 1024; // Chrome limita el tamaño de cada mensaje: los grandes (imágenes) se mandan en partes.
export const castSupported = () => typeof window !== 'undefined' && typeof window.PresentationRequest === 'function' && window.isSecureContext;
// Teléfonos: Chrome de Android no dibuja páginas para el TV (Presentation API «1-UA», solo en computadora);
// ahí se usa Google Cast: el teléfono elige el dispositivo y el Chromecast abre SION por su cuenta (receptor CAF).
// Las tablets Android abren Chrome en «modo computadora» (dicen Linux x86_64) y los iPad dicen Macintosh:
// se reconocen por la pantalla táctil.
const ua = () => typeof navigator !== 'undefined' ? navigator.userAgent : '';
const touch = () => typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1;
const androidTabletDesktop = () => /X11; Linux x86_64|Linux armv|Linux aarch64/.test(ua()) && !/CrOS/.test(ua()) && touch();
const isAndroid = () => /Android/i.test(ua()) || androidTabletDesktop();
const isPhone = () => /Android|iPhone|iPad|iPod/i.test(ua()) || androidTabletDesktop() || (/Macintosh/.test(ua()) && touch());
const isAndroidChrome = () => isAndroid() && /Chrome\//.test(ua()) && !/EdgA|Edg\/|SamsungBrowser|OPR|Firefox/i.test(ua());
export const deviceKind = () => /iPhone|iPad|iPod/i.test(ua()) || (/Macintosh/.test(ua()) && touch()) ? 'ios' : isAndroid() ? (/SamsungBrowser/.test(ua()) ? 'samsung' : isAndroidChrome() ? 'chrome' : 'android') : 'pc';
const isCaf = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('caf') === '1';
export const CAST_NS = 'urn:x-cast:py.com.cd.sion';
export const isCastReceiver = () => !!navigator.presentation?.receiver || isCaf();

function createCaster(route, idKey, { isDefault = false } = {}){
  let request = null, conn = null, availability = null, lastState = null, init = null, seq = 0;
  const state = { supported: castSupported(), available: null, searching: false, status: 'idle', error: '' };
  const listeners = new Set();
  const emit = () => { const s = { ...state }; listeners.forEach(f => f(s)); };
  const url = () => `${location.origin}${location.pathname}?cast=1#${route}`;

  function rawSend(msg){
    if (!conn || conn.state !== 'connected') return;
    const text = JSON.stringify(msg);
    try {
      if (text.length <= MAX_MSG) { conn.send(text); return; }
      const id = ++seq, n = Math.ceil(text.length / MAX_MSG);
      for (let i = 0; i < n; i++) conn.send(JSON.stringify({ type: 'chunk', id, i, n, data: text.slice(i * MAX_MSG, (i + 1) * MAX_MSG) }));
    } catch { /* la conexión se cerró en el medio */ }
  }
  let wait = null;
  function attach(c){
    if (conn && conn !== c && conn.state === 'connected') { try { conn.close(); } catch { /* */ } }
    conn = c;
    clearTimeout(wait);
    try { localStorage.setItem(idKey, c.id); } catch { /* */ }
    const since = Date.now();
    const secs = () => Math.round((Date.now() - since) / 1000);
    const sync = () => {
      if (conn !== c) return;
      state.status = c.state === 'connected' ? 'connected' : c.state === 'connecting' ? 'connecting' : 'idle';
      if (c.state === 'connected') { clearTimeout(wait); state.error = ''; rawSend({ type: 'auth', token: session.token }); if (init) rawSend(init); if (lastState) rawSend(lastState); }
      if (c.state === 'terminated') { localStorage.removeItem(idKey); conn = null; }
      if (c.state === 'closed') conn = null;
      emit();
    };
    c.onconnect = sync;
    // Todo corte que no pidió el usuario queda en los registros del sitio, con el motivo y cuánto duró.
    c.onterminate = () => { if (conn === c) report('cast', `Transmisión terminada por el dispositivo (${route}) a los ${secs()} s`); sync(); };
    c.onclose = e => { if (conn === c) report('cast', `Se cortó la transmisión (${route}): ${e?.reason || '?'} ${e?.message || ''} a los ${secs()} s`); sync(); };
    // Si la pantalla del TV nunca responde, no queda "Conectando…" para siempre.
    if (c.state === 'connecting') wait = setTimeout(() => {
      if (conn !== c || c.state !== 'connecting') return;
      report('cast', `La pantalla del TV no respondió en 15 s (${route})`);
      try { c.terminate(); } catch { /* */ }
      conn = null; localStorage.removeItem(idKey);
      state.status = 'idle';
      state.error = 'El dispositivo no mostró la pantalla de SION. Tocá «Buscar de nuevo» y transmití otra vez; si sigue igual, reiniciá el Chromecast.';
      emit();
    }, 15000);
    sync();
  }
  async function watchAvailability(){
    if (!request) return;
    state.searching = true; emit();
    try {
      availability = await request.getAvailability();
      state.available = availability.value;
      availability.onchange = () => { state.available = availability.value; emit(); };
    } catch { state.available = 'unknown'; } // no informa en segundo plano; igual se puede abrir la lista
    state.searching = false; emit();
  }
  function ensure(){
    if (request || !state.supported) return request;
    request = new PresentationRequest([url()]);
    // El menú de Chrome "Transmitir…" usa la pantalla pública (en vez de duplicar la pestaña).
    if (isDefault) { try { navigator.presentation.defaultRequest = request; } catch { /* */ } }
    request.addEventListener('connectionavailable', e => attach(e.connection));
    watchAvailability();
    const saved = localStorage.getItem(idKey);
    if (saved) request.reconnect(saved).then(attach).catch(() => localStorage.removeItem(idKey));
    return request;
  }
  // La sesión se renueva sola: el TV recibe el token nuevo.
  if (typeof window !== 'undefined') window.addEventListener('idd-token', () => rawSend({ type: 'auth', token: session.token }));
  return {
    /** Suscribe a cambios de estado; devuelve la función para desuscribir. */
    onState(fn){ ensure(); listeners.add(fn); fn({ ...state }); return () => listeners.delete(fn); },
    /** Abre la lista de dispositivos de Chrome (debe llamarse desde un clic). */
    async start(){
      if (!ensure()) return;
      state.status = 'connecting'; state.error = ''; emit();
      try { attach(await request.start()); }
      catch (e) {
        state.status = conn?.state === 'connected' ? 'connected' : 'idle';
        state.error = e.name === 'NotAllowedError' || e.name === 'AbortError' ? ''
          : e.name === 'NotFoundError' ? 'No se encontró ningún dispositivo. Verificá que el Chromecast/TV esté encendido y en la misma red Wi-Fi que esta computadora.'
          : `No se pudo conectar: ${e.message}`;
        if (state.error) report('cast', `No se pudo iniciar (${route}): ${e.name} ${e.message}`);
        emit();
      }
    },
    stop(){ try { conn?.terminate(); } catch { /* */ } localStorage.removeItem(idKey); conn = null; state.status = 'idle'; emit(); },
    /** Vuelve a buscar dispositivos (por ejemplo, después de encender el TV). */
    rescan(){ if (!state.supported) return; if (availability) availability.onchange = null; request = null; state.available = null; ensure(); },
    /** Envía el estado actual (y lo recuerda para cuando se conecte). */
    send(msg){ if (msg?.type === 'state') lastState = msg; rawSend(msg); },
    /** Mensaje que se manda cada vez que se conecta (por ejemplo, qué grupo seguir). */
    setInit(msg){ init = msg; rawSend(msg); }
  };
}

/* ---------- Google Cast (teléfonos Android) ---------- */
function loadScript(src){
  return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = () => fail(new Error('No se pudo cargar ' + src)); document.head.appendChild(s); });
}
let castCfg = null;
const castConfig = () => castCfg ??= fetch('/api/cast/config').then(r => r.json()).catch(() => ({ appId: null }));
let sdk = null;
function loadSender(){
  return sdk ??= new Promise((ok, fail) => {
    window.__onGCastApiAvailable = available => available ? ok(window.cast) : fail(new Error('Google Cast no está disponible en este navegador'));
    loadScript('https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1').catch(fail);
    setTimeout(() => fail(new Error('Google Cast tardó demasiado en cargar')), 15000);
  });
}

function createGoogleCaster(route, { enabled = true } = {}){
  const state = { supported: enabled && isAndroidChrome(), google: true, configured: null, available: null, searching: false, status: 'idle', error: '' };
  const listeners = new Set();
  const emit = () => { const st = { ...state }; listeners.forEach(f => f(st)); };
  let ctx = null, lastState = null, init = null, seq = 0, ready = null;
  const session = () => ctx?.getCurrentSession();
  function rawSend(msg){
    const ses = session(); if (!ses) return;
    const text = JSON.stringify(msg);
    const out = text.length <= MAX_MSG ? [msg] : Array.from({ length: Math.ceil(text.length / MAX_MSG) }, (_, i, a) => ({ type: 'chunk', id: ++seq, i, n: a.length, data: text.slice(i * MAX_MSG, (i + 1) * MAX_MSG) }));
    if (out.length > 1) { const id = seq; out.forEach(m => { m.id = id; }); }
    out.forEach(m => ses.sendMessage(CAST_NS, m).catch(() => {}));
  }
  const greet = () => { rawSend({ type: 'route', route }); rawSend({ type: 'auth', token: sessionToken() }); if (init) rawSend(init); if (lastState) rawSend(lastState); };
  const sessionToken = () => apiSession.token || '';
  function prepare(){
    if (ready || !state.supported) return ready;
    state.searching = true; emit();
    ready = (async () => {
      const cfg = await castConfig();
      state.configured = !!cfg.appId;
      if (!cfg.appId) { state.searching = false; emit(); return null; }
      const cast = await loadSender();
      ctx = cast.framework.CastContext.getInstance();
      ctx.setOptions({ receiverApplicationId: cfg.appId, autoJoinPolicy: window.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
      const sync = () => {
        const st = ctx.getSessionState(), S = cast.framework.SessionState;
        const was = state.status;
        state.status = st === S.SESSION_STARTED || st === S.SESSION_RESUMED ? 'connected' : st === S.SESSION_STARTING ? 'connecting' : 'idle';
        if (state.status === 'connected' && was !== 'connected') { state.error = ''; greet(); }
        if (st === S.SESSION_START_FAILED) { state.error = 'No se pudo abrir SION en el dispositivo. Probá de nuevo; si sigue igual, reiniciá el Chromecast.'; report('cast', `Google Cast: no se pudo iniciar (${route})`); }
        emit();
      };
      ctx.addEventListener(cast.framework.CastContextEventType.SESSION_STATE_CHANGED, sync);
      ctx.addEventListener(cast.framework.CastContextEventType.CAST_STATE_CHANGED, e => { state.available = e.castState !== cast.framework.CastState.NO_DEVICES_AVAILABLE; emit(); });
      state.available = ctx.getCastState() !== cast.framework.CastState.NO_DEVICES_AVAILABLE;
      state.searching = false; sync();
      return ctx;
    })().catch(e => { state.searching = false; state.error = e.message; emit(); ready = null; return null; });
    return ready;
  }
  if (typeof window !== 'undefined') window.addEventListener('idd-token', () => rawSend({ type: 'auth', token: sessionToken() }));
  return {
    onState(fn){ prepare(); listeners.add(fn); fn({ ...state }); return () => listeners.delete(fn); },
    async start(){
      const c = await prepare();
      if (!c) { if (state.configured === false) { state.error = ''; emit(); } return; }
      state.error = ''; emit();
      try { await c.requestSession(); }
      catch (e) { const code = e?.code || e; if (code !== 'cancel') { state.error = code === 'receiver_unavailable' || state.available === false ? 'No apareció ningún Chromecast que pueda abrir SION. Mirá la ayuda de abajo.' : `No se pudo conectar (${e?.code || e?.message || e}).`; report('cast', `Google Cast: ${e?.code || e?.message || e}`); emit(); } }
    },
    stop(){ try { ctx?.endCurrentSession(true); } catch { /* */ } state.status = 'idle'; emit(); },
    rescan(){ ready = null; castCfg = null; prepare(); },
    send(msg){ if (msg?.type === 'state') lastState = msg; rawSend(msg); },
    setInit(msg){ init = msg; rawSend(msg); }
  };
}

// Computadora: la Presentation API de Chrome/Edge (como hasta ahora). Teléfono: Google Cast.
export const publicCast = typeof window !== 'undefined' && isPhone() ? createGoogleCaster('/screen') : createCaster('/screen', 'idd_cast_id', { isDefault: true });
// En el teléfono hay una sola transmisión de Google Cast a la vez: la pública (los músicos usan su tablet).
export const musicCast = typeof window !== 'undefined' && isPhone() ? createGoogleCaster('/musicos', { enabled: false }) : createCaster('/musicos', 'idd_cast_music_id');

// Compatibilidad con la salida pública.
export const onCastState = fn => publicCast.onState(fn);
export const startCast = () => publicCast.start();
export const stopCast = () => publicCast.stop();
export const rescan = () => publicCast.rescan();
export const castSend = msg => publicCast.send(msg);

/* ---------- Lado receptor (la página que se dibuja para el TV) ---------- */
const caf = { started: false, handler: null, last: { auth: null, live: null, state: null } };
export function listenAsReceiver(onMessage){
  const parts = new Map();
  const handle = raw => {
    let d = raw;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
    if (!d || typeof d !== 'object') return;
    if (d.type === 'chunk') {
      const p = parts.get(d.id) || []; p[d.i] = d.data; parts.set(d.id, p);
      if (p.filter(x => x !== undefined).length < d.n) return;
      parts.delete(d.id);
      try { d = JSON.parse(p.join('')); } catch { return; }
    }
    if (isCaf() && caf.last[d.type] !== undefined) caf.last[d.type] = d;
    if (d.type === 'auth' && d.token) { try { localStorage.setItem('idd_token', d.token); } catch { /* */ } }
    // Google Cast abre siempre la misma dirección: el teléfono indica qué pantalla mostrar (pública o músicos).
    if (d.type === 'route' && d.route && location.hash !== '#' + d.route) { location.hash = '#' + d.route; }
    onMessage(d);
  };
  if (isCaf()) {
    // Receptor de Google Cast (el Chromecast abrió ?cast=1&caf=1): mensajes por el canal propio de SION.
    // Se inicia una sola vez; si la pantalla cambia (pública ↔ músicos) la nueva recibe la sesión y el último estado.
    caf.handler = handle;
    for (const m of [caf.last.auth, caf.last.live, caf.last.state]) if (m) onMessage(m);
    if (!caf.started) {
      caf.started = true;
      loadScript('https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js').then(() => {
        const ctx = window.cast.framework.CastReceiverContext.getInstance();
        ctx.addCustomMessageListener(CAST_NS, e => {
          let d = e.data; if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
          if (d && d.type !== 'chunk' && caf.last[d.type] !== undefined) caf.last[d.type] = d;
          caf.handler?.(d);
        });
        const o = new window.cast.framework.CastReceiverOptions();
        o.disableIdleTimeout = true; o.skipPlayersLoad = true; o.statusText = 'SION Music';
        ctx.start(o);
      }).catch(e => report('cast', `Receptor Google Cast: ${e.message}`));
    }
    return;
  }
  const add = c => {
    c.onmessage = e => {
      let d; try { d = JSON.parse(e.data); } catch { return; }
      if (d.type === 'chunk') {
        const p = parts.get(d.id) || []; p[d.i] = d.data; parts.set(d.id, p);
        if (p.filter(x => x !== undefined).length < d.n) return;
        parts.delete(d.id);
        try { d = JSON.parse(p.join('')); } catch { return; }
      }
      if (d.type === 'auth' && d.token) { try { localStorage.setItem('idd_token', d.token); } catch { /* */ } }
      onMessage(d);
    };
  };
  navigator.presentation.receiver.connectionList.then(list => {
    list.connections.forEach(add);
    list.onconnectionavailable = e => add(e.connection);
  });
}
