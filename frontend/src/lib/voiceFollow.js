// Modo «Auto» de los músicos: escucha lo que se canta (reconocimiento de voz del navegador) y sigue la letra
// sola, línea por línea. Si se vuelve a empezar la canción o se repite un coro, salta a esa parte.

import { api } from '../api.js';

const Rec = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
export const voiceSupported = () => !!Rec;

// Palabras normalizadas: sin tildes ni signos; «pos-tra-re» (sílabas separadas para cantar) es una sola palabra.
export const words = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[-'’]/g, '').replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/).filter(Boolean);

// Dos palabras «suenan igual» si son iguales, una empieza con la otra (≥4 letras) o difieren en una letra.
function same(a, b){
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Escucha el micrófono sin cortar: el navegador corta solo tras un silencio y se vuelve a encender.
 * onText recibe lo último que se escuchó (también lo provisorio, para ir rápido).
 */
export function listen({ onText, onState }){
  if (!Rec) { onState?.('unsupported'); return () => {}; }
  let stopped = false, rec = null, fails = 0;
  const start = () => {
    rec = new Rec();
    rec.lang = /^es/i.test(navigator.language) ? navigator.language : 'es-419';
    rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    rec.onstart = () => { fails = 0; onState?.('listening'); };
    rec.onresult = e => {
      let text = '';
      for (let i = Math.max(0, e.results.length - 2); i < e.results.length; i++) text += ' ' + e.results[i][0].transcript;
      onText(text);
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopped = true; onState?.('denied'); }
      else if (e.error !== 'no-speech' && e.error !== 'aborted') fails++;
    };
    rec.onend = () => {
      if (stopped) { onState?.('off'); return; }
      if (fails > 5) { stopped = true; onState?.('error'); return; }
      setTimeout(() => { if (!stopped) try { start(); } catch { /* */ } }, fails ? 800 : 150);
    };
    try { rec.start(); } catch { onState?.('error'); }
  };
  start();
  return () => { stopped = true; try { rec?.abort(); } catch { /* */ } };
}

/** Todas las palabras de la canción en orden, con su sección, línea y número de palabra dentro de la línea. */
export function songWords(sections){
  const out = [];
  (sections || []).forEach((s, sec) => (s.lines || []).forEach((l, line) => words(l.text).forEach((w, k) => out.push({ w, sec, line, k }))));
  return out;
}

// Palabras cortas y muy comunes: solas no alcanzan para saber dónde se está cantando.
const WEAK = new Set('a al de del la las el lo los y e o u en que me te se mi tu su yo es un una por con para no ya oh ah'.split(' '));

// Lo escuchado contra la letra terminando en la palabra `e`, en orden (se permiten palabras salteadas o mal
// reconocidas). Devuelve { score, strong }: strong = palabras «de verdad» (no comunes) que coinciden.
function alignAt(flat, heard, e){
  const from = Math.max(0, e - heard.length - 3);
  const target = flat.slice(from, e + 1).map(x => x.w);
  const m = heard.length, n = target.length;
  const sc = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  const st = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    if (same(heard[i - 1], target[j - 1])) {
      const weak = WEAK.has(target[j - 1]);
      sc[i][j] = sc[i - 1][j - 1] + (weak ? 0.4 : 1); st[i][j] = st[i - 1][j - 1] + (weak ? 0 : 1);
    } else if (sc[i - 1][j] >= sc[i][j - 1]) { sc[i][j] = sc[i - 1][j]; st[i][j] = st[i - 1][j]; }
    else { sc[i][j] = sc[i][j - 1]; st[i][j] = st[i][j - 1]; }
  }
  return { score: sc[m][n], strong: st[m][n] };
}

/**
 * Seguimiento de lo que se canta (palabras ya reconocidas, nunca adelantándose). Desde la posición actual `p`
 * (índice en `flat`, -1 al empezar) devuelve la nueva posición: la última palabra cantada. Reglas:
 * - solo avanza, y como mucho unas 3 líneas, con al menos 2 palabras de la letra reconocidas (1 si es la que sigue);
 * - vuelve atrás o salta lejos (se empezó de nuevo, se repite un coro) solo con 3 o más palabras claras;
 * - lo que no es de la canción (charla, ruido, texto inventado sobre la música) no la mueve.
 */
export function followWords(flat, heardText, p = -1){
  const heard = words(heardText).slice(-8);
  if (!flat.length || heard.length < 1) return p;
  const last = heard[heard.length - 1], prev = heard[heard.length - 2];
  const anchors = e => same(flat[e].w, last) || (!!prev && same(flat[e].w, prev));
  let best = p, bestScore = 0, bestHit = 0;
  const lo = p + 1, hi = Math.min(flat.length - 1, p < 0 ? 30 : p + 22);
  for (let e = Math.max(0, lo); e <= hi; e++) {
    if (!anchors(e) || WEAK.has(flat[e].w) && !(prev && same(flat[e].w, last) && alignAt(flat, heard, e).strong >= 2)) continue;
    const { score, strong } = alignAt(flat, heard, e);
    const ok = strong >= 2 || (strong >= 1 && p >= 0 && e - p <= 3);
    if (!ok) continue;
    const s = score * 10 - (e - Math.max(p, 0)) * 0.6;
    if (s > bestScore) { bestScore = s; best = e; bestHit = score; }
  }
  // Atrás o lejos: solo con una coincidencia clara (3+ palabras de la letra) y mejor que la de adelante.
  for (let e = 0; e < flat.length; e++) {
    if (e >= lo && e <= hi) continue;
    if (!anchors(e)) continue;
    const { score, strong } = alignAt(flat, heard, e);
    if (strong >= 3 && score >= bestHit + 1 && score > 3) { best = e; bestHit = score; bestScore = 1; }
  }
  return bestScore > 0 ? best : p;
}

/** Registro en el servidor (Registros del sitio → [navegador]) para verificar el modo Auto en los teléfonos. */
export function voiceLog(message){
  try { fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'voz', message, where: location.hash, ua: navigator.userAgent }) }); } catch { /* */ }
}

export const recorderSupported = () => !!(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined');
let aiStatus = null;
/** ¿El servidor tiene Niro IA para reconocer la voz? (se consulta una vez) */
export const aiAvailable = () => aiStatus ??= api('/voice/status').then(d => !!d?.ai).catch(() => false);

/**
 * Reconocimiento con Niro IA: graba de a trozos de ~2,5 s (solo los que tienen sonido) y los manda al servidor,
 * que los transcribe con Niro. Sirve con música de fondo y canto, donde el reconocimiento del navegador falla.
 * onText(texto, momentoEnQueTerminóElTrozo) llega en orden; los trozos atrasados se descartan.
 */
export function listenAI({ onText, onState }){
  let stopped = false, stream = null, ctx = null, meter = null, timer = null, rec = null, fails = 0, seq = 0, applied = 0, peak = 0;
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  const ext = /mp4/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm';
  const cleanup = () => {
    clearTimeout(timer); clearInterval(meter);
    try { if (rec && rec.state !== 'inactive') rec.stop(); } catch { /* */ }
    stream?.getTracks().forEach(t => t.stop()); ctx?.close().catch(() => {});
  };
  const fail = st => { if (stopped) return; stopped = true; cleanup(); onState?.(st); };
  (async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); }
    catch (e) { voiceLog(`Auto IA: sin micrófono (${e.name})`); fail('denied'); return; }
    if (stopped) { cleanup(); return; }
    // Nivel de sonido: los trozos en silencio no se mandan (no gastan créditos).
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume?.();
      const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      meter = setInterval(() => { an.getFloatTimeDomainData(buf); let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]; peak = Math.max(peak, Math.sqrt(sum / buf.length)); }, 120);
    } catch { peak = 1; }
    voiceLog(`Auto IA iniciado (${type || 'formato por defecto'})`);
    onState?.('listening');
    const chunk = () => {
      if (stopped) return;
      const parts = [];
      try { rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch (e) { voiceLog(`Auto IA: no se puede grabar (${e.message})`); fail('error'); return; }
      const r = rec; peak = meter ? 0 : 1;
      r.ondataavailable = e => { if (e.data?.size) parts.push(e.data); };
      r.onstop = async () => {
        const endedAt = Date.now(), loud = peak > 0.012, n = ++seq;
        chunk();                                  // el próximo trozo ya empieza a grabarse
        if (!loud || !parts.length) return;
        const form = new FormData();
        form.append('file', new Blob(parts, { type: r.mimeType || type || 'audio/webm' }), `canto.${ext}`);
        try {
          const d = await api('/voice/transcribe', { method: 'POST', form });
          fails = 0;
          if (n > applied) { applied = n; if (d?.text) onText(d.text, endedAt); }
        } catch (e) {
          if (stopped) return;
          voiceLog(`Auto IA: error ${e.status || ''} ${e.message}`);
          if (e.status === 503 || e.status === 401 || e.status === 403) fail('unavailable');
          else if (++fails >= 4) fail('error');
        }
      };
      r.start();
      timer = setTimeout(() => { try { if (r.state !== 'inactive') r.stop(); } catch { /* */ } }, 2500);
    };
    chunk();
  })();
  return () => { stopped = true; cleanup(); };
}
