// Versículo del día: los 2 versículos de hoy para el usuario y el control de las notificaciones de este dispositivo.
import React, { useEffect, useState } from 'react';
import { BellRing, BellOff, Send, Share2, Sunrise, Smartphone, Wrench, CheckCircle2, XCircle, Stethoscope, Monitor } from 'lucide-react';
import { api } from '../api.js';
import { useApi, Spinner, ErrorBox, Busy, useToast } from '../ui.jsx';
import { usePushState, enablePush, disablePush, diagnosePush } from '../lib/push.js';

const fmtDay = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'long' }) : '';

export default function Verse(){
  const toast = useToast();
  const { data, loading, error } = useApi('/push/today');
  const state = usePushState();
  const [busy, setBusy] = useState('');
  const run = (k, fn) => async () => { setBusy(k); try { await fn(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); } };
  const share = v => {
    const text = `«${v.text}»\n${v.reference} (${v.version})\n\nVersículo del día · SION Music`;
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };
  return <>
    <header className="page-head">
      <div><span className="eyebrow">Para vos, hoy</span><h1>Versículo del día</h1><p className="muted">{data ? fmtDay(data.date) : 'Dos versículos elegidos para empezar el día con la Palabra.'}</p></div>
    </header>
    <ErrorBox error={error} />
    {loading && <Spinner />}
    <div className="verses">
      {data?.items.map((v, i) => <article key={v.reference} className="verse-card">
        <span className="verse-n">{i + 1}</span>
        <blockquote>{v.text}</blockquote>
        <footer><b>{v.reference}</b><small>{v.version}</small>
          <button className="btn sm" onClick={() => share(v)}><Share2 size={15} /> Compartir</button></footer>
      </article>)}
    </div>
    <section className="panel push-panel">
      <span className="push-icon sm">{state === 'on' ? <BellRing size={22} /> : <Sunrise size={22} />}</span>
      <div className="grow">
        <h3>Notificación todas las mañanas</h3>
        {state === 'on' && <p className="muted">Activada en este dispositivo: a las 6:00 te llegan 2 versículos nuevos.</p>}
        {state === 'off' && <p className="muted">Recibí estos versículos cada mañana a las 6:00 como notificación en este dispositivo.</p>}
        {state === 'denied' && <p className="muted">Las notificaciones están bloqueadas en este navegador. Tocá el candado junto a la dirección → Notificaciones → Permitir, y volvé a esta pantalla.</p>}
        {state === 'install' && <p className="muted"><Smartphone size={14} /> En iPhone o iPad primero instalá la app: tocá Compartir → <b>Agregar a inicio</b>, abrila desde el ícono y activá las notificaciones acá.</p>}
        {state === 'unsupported' && <p className="muted">Este navegador no permite notificaciones. Probá con Chrome, Edge o Safari actualizados.</p>}
      </div>
      <div className="push-actions">
        {state === 'off' && <Busy busy={busy === 'on'} onClick={run('on', async () => { await enablePush(); toast('¡Listo! Mañana a las 6:00 te llega tu versículo del día.'); })}><BellRing size={16} /> Activar</Busy>}
        {state === 'on' && <>
          <Busy busy={busy === 'test'} className="btn" onClick={run('test', async () => { const r = await api('/push/test', { method: 'POST' }); toast(r.failed ? `Enviado a ${r.sent} de ${r.devices} dispositivos (${r.failed} con error: tocá "Revisar")` : `Enviado a ${r.sent} dispositivo${r.sent === 1 ? '' : 's'}: en unos segundos te llega.`, r.failed ? 'error' : 'ok'); })}><Send size={15} /> Enviarme uno ahora</Busy>
          <Busy busy={busy === 'off'} className="btn ghost" onClick={run('off', async () => { await disablePush(); toast('Ya no vas a recibir notificaciones en este dispositivo.'); })}><BellOff size={15} /> Desactivar</Busy>
        </>}
      </div>
    </section>
    {state && state !== 'unsupported' && <Diagnose />}
  </>;
}

/** Diagnóstico de este dispositivo y lista de mis dispositivos con notificaciones. */
function Diagnose(){
  const toast = useToast();
  const [checks, setChecks] = useState(null);
  const [busy, setBusy] = useState('');
  const mine = useApi('/push/mine');
  const check = async () => { setBusy('check'); try { setChecks(await diagnosePush()); mine.reload(); } finally { setBusy(''); } };
  useEffect(() => { check(); }, []);
  async function repair(){
    setBusy('fix');
    try { await enablePush({ fresh: true }); toast('Listo: este dispositivo quedó suscrito de nuevo. Probá con "Enviarme uno ahora".'); }
    catch (e) { toast(e.message, 'error'); }
    finally { setBusy(''); check(); }
  }
  const bad = checks?.some(c => !c.ok);
  return <section className="panel push-diag">
    <header><span className="push-icon sm"><Stethoscope size={21} /></span><div className="grow"><h3>¿No te llegan? Revisá este dispositivo</h3><p className="muted">Se revisa cada paso. Si algo está mal, tocá <b>Reparar</b>.</p></div>
      <div className="push-actions"><Busy busy={busy === 'check'} className="btn" onClick={check}><Stethoscope size={15} /> Revisar</Busy><Busy busy={busy === 'fix'} className={`btn ${bad ? 'primary' : ''}`} onClick={repair}><Wrench size={15} /> Reparar</Busy></div></header>
    {checks && <ul className="diag-list">{checks.map(c => <li key={c.label} className={c.ok ? 'ok' : 'bad'}>{c.ok ? <CheckCircle2 size={17} /> : <XCircle size={17} />}<span><b>{c.label}</b>{!c.ok && c.detail && <small>{c.detail}</small>}</span></li>)}</ul>}
    {checks && !bad && <p className="muted small">Todo bien en este dispositivo. Si igual no ves la notificación, revisá en los <b>ajustes del teléfono</b> que Chrome (o la app SION Music) tenga las notificaciones permitidas y que no esté activo el modo "No molestar" o el ahorro de batería extremo.</p>}
    {mine.data?.items.length > 0 && <>
      <h4>Tus dispositivos con notificaciones ({mine.data.items.length})</h4>
      <ul className="diag-devs">{mine.data.items.map(d => <li key={d.id}>{/Android|iPhone|iPad/.test(d.device || '') ? <Smartphone size={16} /> : <Monitor size={16} />}<span><b>{d.device || 'Dispositivo'}</b><small>{d.last_shown_at ? `Última notificación recibida: ${new Date(d.last_shown_at).toLocaleString('es-PY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : d.last_error ? `Error: ${d.last_error}` : 'Todavía no confirmó ninguna'}</small></span></li>)}</ul>
    </>}
  </section>;
}
