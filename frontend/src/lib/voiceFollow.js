// Modo «Auto» de los músicos: escucha lo que se canta (reconocimiento de voz del navegador) y sigue la letra
// sola, línea por línea. Si se vuelve a empezar la canción o se repite un coro, salta a esa parte.

const Rec = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
export const voiceSupported = () => !!Rec;

const words = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/).filter(Boolean);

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

// Palabras escuchadas que aparecen en el mismo orden dentro de la línea (subsecuencia común más larga).
function common(heard, target){
  const m = heard.length, n = target.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    dp[i][j] = same(heard[i - 1], target[j - 1]) ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[m][n];
}

/** Las líneas con letra de la canción, en orden: [{ sec, line, words }]. */
export function lyricLines(sections){
  const out = [];
  (sections || []).forEach((s, sec) => (s.lines || []).forEach((l, line) => { const w = words(l.text); if (w.length) out.push({ sec, line, words: w }); }));
  return out;
}

/**
 * La línea que se está cantando según las últimas palabras escuchadas. Prefiere la actual y las que siguen
 * (un coro repetido sigue en orden), pero si lo cantado coincide claramente con otra parte, salta ahí.
 * Devuelve el índice en `lines` o -1.
 */
export function findLine(lines, heardText, cur = -1){
  const heard = words(heardText).slice(-7);
  if (heard.length < 2 || !lines.length) return -1;
  let best = -1, bestScore = 0;
  lines.forEach((l, i) => {
    // La línea más el final de la anterior: lo escuchado suele empezar en una y terminar en la otra.
    const target = [...(lines[i - 1]?.words.slice(-3) || []), ...l.words];
    const hit = common(heard, target);
    const lastOk = l.words.some(w => same(w, heard[heard.length - 1])) || l.words.some(w => same(w, heard[heard.length - 2]));
    if (!lastOk || hit < Math.min(3, l.words.length)) return;
    let score = hit / Math.min(heard.length, target.length);
    if (cur >= 0) { const d = i - cur; score += d >= 0 && d <= 2 ? 0.25 - d * 0.05 : d < 0 && d >= -1 ? 0.1 : -Math.min(0.2, Math.abs(d) * 0.01); }
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return bestScore >= 0.6 ? best : -1;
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
