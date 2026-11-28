// Ventanas de confirmación, aviso y dato con el estilo de SION (reemplazan confirm, alert y prompt del navegador).
//   if (!(await ask('¿Quitar "X"?', { danger: true, ok: 'Quitar' }))) return;
//   await notice('El navegador bloqueó la ventana…');
//   const v = await askText('Nueva contraseña', { placeholder: '…' });   // null si cancela
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, Info, PenLine, Trash2 } from 'lucide-react';

let show = null;
const queue = [];
function open(d){
  return new Promise(resolve => {
    const item = { ...d, resolve };
    if (show) show(item); else queue.push(item);
  });
}

/** Pregunta Sí/No. Devuelve true si acepta. opts: { title, ok, cancel, danger } */
export const ask = (message, opts = {}) => open({ kind: 'confirm', message, ...opts });
/** Aviso con un solo botón. opts: { title, ok } */
export const notice = (message, opts = {}) => open({ kind: 'alert', message, ...opts });
/** Pide un dato. Devuelve el texto o null si cancela. opts: { title, value, placeholder, ok, type, hint } */
export const askText = (message, opts = {}) => open({ kind: 'prompt', message, ...opts });

const DANGER = /eliminar|borrar|quitar|descartar|desactivar|salir/i;

export function DialogHost(){
  const [d, setD] = useState(null);
  const [value, setValue] = useState('');
  const okRef = useRef(null), inputRef = useRef(null), cur = useRef(null);
  cur.current = d;
  useEffect(() => {
    show = item => { if (cur.current) { queue.push(item); return; } cur.current = item; setValue(item.value ?? ''); setD(item); };
    if (queue.length) show(queue.shift());
    return () => { show = null; };
  }, []);
  useEffect(() => {
    if (!d) return;
    const t = setTimeout(() => (d.kind === 'prompt' ? inputRef.current : okRef.current)?.focus(), 30);
    const k = e => { if (e.key === 'Escape') { e.preventDefault(); close(false); } };
    document.addEventListener('keydown', k);
    return () => { clearTimeout(t); document.removeEventListener('keydown', k); };
  }, [d]);
  if (!d) return null;
  function close(ok){
    d.resolve(d.kind === 'prompt' ? (ok ? value : null) : d.kind === 'alert' ? undefined : ok);
    const next = queue.shift();
    cur.current = next || null;
    if (next) { setValue(next.value ?? ''); setD(next); } else setD(null);
  }
  const danger = d.kind === 'confirm' && (d.danger ?? DANGER.test(d.ok || d.message));
  const Icon = d.kind === 'prompt' ? PenLine : d.kind === 'alert' ? Info : danger ? (/eliminar|borrar|quitar/i.test(d.ok || d.message) ? Trash2 : AlertTriangle) : HelpCircle;
  // "¿Quitar X? Explicación" → título "¿Quitar X?" y la explicación abajo.
  const q = !d.title && d.kind === 'confirm' && String(d.message).match(/^(¿[^?]*\?)\s*([\s\S]*)$/);
  const title = d.title || (q ? q[1] : d.kind === 'alert' ? 'Aviso' : d.kind === 'prompt' ? 'Completá el dato' : danger ? 'Confirmá la acción' : 'Confirmar');
  const message = q ? q[2].replace(/^\((.*)\)$/, '$1') : d.message;
  // "¿Quitar …?" → botón "Quitar"; "¿Eliminar …?" → "Eliminar", etc.
  const verb = d.kind === 'confirm' && String(d.message).match(/^¿(Quitar|Eliminar|Borrar|Restaurar|Salir|Desactivar|Descartar)\b/);
  const okLabel = d.ok || (verb ? verb[1] : d.kind === 'alert' ? 'Entendido' : d.kind === 'prompt' ? 'Guardar' : 'Aceptar');
  return <div className="sdlg-back" onMouseDown={e => { if (e.target === e.currentTarget) close(false); }}>
    <form className={`sdlg ${danger ? 'danger' : ''}`} role={d.kind === 'confirm' ? 'alertdialog' : 'dialog'} aria-labelledby="sdlg-t" aria-describedby="sdlg-m"
      onSubmit={e => { e.preventDefault(); close(true); }}>
      <span className="sdlg-icon"><Icon size={26} /></span>
      <h3 id="sdlg-t">{title}</h3>
      {message ? <p id="sdlg-m">{message}</p> : <div className="sdlg-gap" />}
      {d.kind === 'prompt' && <>
        <input ref={inputRef} className="sdlg-input" type={d.type || 'text'} value={value} placeholder={d.placeholder || ''} onChange={e => setValue(e.target.value)} autoComplete="off" />
        {d.hint && <small className="sdlg-hint">{d.hint}</small>}
      </>}
      <div className="sdlg-actions">
        {d.kind !== 'alert' && <button type="button" className="btn" onClick={() => close(false)}>{d.cancel || 'Cancelar'}</button>}
        <button ref={okRef} type="submit" className={`btn ${danger ? 'danger-solid' : 'primary'}`}>{okLabel}</button>
      </div>
    </form>
  </div>;
}
