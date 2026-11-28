// Algunos navegadores (cookies bloqueadas, vistas web de otras apps) no dejan usar localStorage y la app se caía al abrir.
// En ese caso se usa un almacenamiento en memoria: la app funciona igual (la sesión dura mientras la página esté abierta).
function memoryStorage(){
  const m = new Map();
  return {
    get length(){ return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: k => { m.delete(String(k)); },
    clear: () => m.clear()
  };
}
for (const name of ['localStorage', 'sessionStorage']) {
  let ok = false;
  try { const s = window[name]; s.setItem('__sion', '1'); s.removeItem('__sion'); ok = true; } catch { /* bloqueado */ }
  if (!ok) try { Object.defineProperty(window, name, { configurable: true, value: memoryStorage() }); } catch { /* */ }
}
