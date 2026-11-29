import React from 'react';
import { words as wordKeys } from '../lib/voiceFollow.js';

/** Divide una línea en segmentos [{chord, text}] según la posición de cada acorde. */
function segments(line){
  const text = line.text || '';
  const chords = [...(line.chords || [])].sort((a, b) => a.position - b.position);
  if (!chords.length) return [{ chord: null, text }];
  const out = [];
  if (chords[0].position > 0) out.push({ chord: null, text: text.slice(0, chords[0].position) });
  chords.forEach((c, i) => {
    const end = i + 1 < chords.length ? chords[i + 1].position : text.length;
    out.push({ chord: c.name, text: text.slice(c.position, Math.max(end, c.position)) });
  });
  return out;
}

/**
 * Agrupa los segmentos por palabra para que, en pantallas angostas, la línea baje entre palabras y nunca en
 * medio de una (antes «ADORAND» quedaba arriba y «O FRENTE…» abajo cuando el acorde caía dentro de la palabra).
 */
function words(segs){
  const pieces = [];
  for (const seg of segs) {
    const parts = seg.text ? seg.text.match(/\S*\s+|\S+/g) : [''];
    parts.forEach((t, i) => pieces.push({ chord: i === 0 ? seg.chord : null, text: t }));
  }
  const out = []; let cur = [];
  for (const p of pieces) {
    cur.push(p);
    if (!p.text || /\s$/.test(p.text)) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Muestra letra con acordes encima (o solo letra si showChords=false). */
export default function ChartView({ sections, showChords = true, fontSize = 17, activeSec = -1, activeLine = null }){
  if (!sections?.length) return <div className="empty small">Todavía no hay letra cargada.</div>;
  return <div className="chart" style={{ fontSize }}>
    {sections.map((s, i) => <section key={i} className={`chart-sec t-${s.type} ${i === activeSec ? 'live' : ''}`}>
      {s.label && <div className="sec-label">{s.label}</div>}
      {(s.lines || []).map((l, j) => {
        const onlyChords = !(l.text || '').trim();
        const sung = activeLine && activeLine.sec === i && activeLine.line === j ? 'sung' : '';
        // En la línea que se canta (modo Auto) se marcan las palabras ya cantadas y la actual, como karaoke.
        let n = 0;
        const mark = text => { if (!sung) return ''; const c = wordKeys(text).length; if (!c) return ''; const at = n; n += c; return at < activeLine.k ? 'done' : at === activeLine.k ? 'now' : ''; };
        if (!showChords) return onlyChords ? null : <div key={j} className={`cl ${sung}`}>{sung ? (l.text || '').split(/(\s+)/).map((t, k) => <span key={k} className={`pw ${mark(t)}`}>{t}</span>) : l.text}</div>;
        const has = l.chords?.length > 0;
        return <div key={j} className={`cl ${onlyChords ? 'only-chords' : ''} ${has ? 'has-chords' : ''} ${sung}`}>
          {words(segments(l)).map((w, k) => <span key={k} className={`wd ${mark(w.map(x => x.text).join(''))}`}>{w.map((seg, m) => <span key={m} className="seg">
            {has && <b className="chord">{seg.chord || ' '}</b>}
            <span className="lyr">{seg.text || (seg.chord ? '  ' : '')}</span>
          </span>)}</span>)}
        </div>;
      })}
    </section>)}
  </div>;
}
