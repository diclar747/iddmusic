import React, { useEffect, useState } from 'react';
import Stage from '../components/Stage.jsx';
import { themeById, savedSettings } from '../lib/themes.js';
import { standbySlide } from '../lib/standby.js';
import { standbyThemeOf } from '../components/StandbyEditor.jsx';
import { tvRegister } from '../lib/tv.js';
import { hideSplash } from '../lib/pwa.js';

/** sion.cd.com.py/tv — Smart TV sin Chromecast: muestra un código y después proyecta lo que manda el teléfono. */
export default function TvScreen(){
  const [info, setInfo] = useState(null);   // { code, paired, by }
  const [err, setErr] = useState('');
  const [state, setState] = useState(null);
  useEffect(() => {
    document.title = 'SION Music · TV';
    hideSplash();
    let es = null, stop = false, retry = 2000, timer = null;
    const start = async () => {
      if (stop) return;
      try {
        const d = await tvRegister();
        setErr(''); setInfo(x => ({ ...x, code: d.code, paired: d.paired }));
        es = new EventSource(`/api/tv/${d.id}/stream?s=${encodeURIComponent(d.secret)}`);
        es.addEventListener('hello', e => { const h = JSON.parse(e.data); setInfo({ code: h.code, paired: h.paired, by: h.by }); retry = 2000; });
        es.addEventListener('paired', e => setInfo({ paired: true, by: JSON.parse(e.data).by }));
        es.addEventListener('unpaired', e => { setInfo({ paired: false, code: JSON.parse(e.data).code }); setState(null); });
        es.addEventListener('state', e => { const m = JSON.parse(e.data); if (m.slide) setState(m); });
        es.onerror = () => { if (es.readyState === 2) { es.close(); timer = setTimeout(start, retry); retry = Math.min(retry * 2, 20000); } };
      } catch (e) { setErr(e.message); timer = setTimeout(start, retry); retry = Math.min(retry * 2, 20000); }
    };
    start();
    return () => { stop = true; es?.close(); clearTimeout(timer); };
  }, []);
  const toggleFs = () => { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => {}); };

  if (info?.paired) {
    const s = savedSettings();
    const st = state || { slide: standbySlide(s), theme: standbyThemeOf(s, themeById(s.theme), []), settings: s };
    return <div className="screen-window tv-screen" onDoubleClick={toggleFs} onClick={() => { if (!document.fullscreenElement) toggleFs(); }}>
      <Stage slide={st.slide} theme={st.theme} settings={st.settings} sound />
      {!state && <div className="screen-hint">Conectado{info.by ? ` con ${info.by}` : ''}. Esperando la proyección…</div>}
    </div>;
  }
  return <div className="tv-pair">
    <div className="tv-pair-box">
      <img src="/icons/sion-mark.png" alt="" className="tv-logo" />
      <h1>SION Music</h1>
      {info?.code ? <>
        <p>En el teléfono o la computadora: <b>Proyectar → Proyector / TV → Smart TV</b> y escribí este código:</p>
        <div className="tv-code">{info.code.slice(0, 3)} {info.code.slice(3)}</div>
        <small>El código cambia si se desconecta. No hace falta iniciar sesión en el TV.</small>
      </> : <p>{err || 'Conectando…'}</p>}
    </div>
  </div>;
}
