// Panel de SION → Notificaciones push: dispositivos suscritos, pruebas, campañas (ya o programadas) y entrega por dispositivo.
import React, { useEffect, useMemo, useState } from 'react';
import { BellRing, Send, Smartphone, Monitor, Tablet, Trash2, RefreshCw, Megaphone, CheckCircle2, XCircle, Clock, Eye, MousePointerClick, Users, Church as ChurchIcon,
  CalendarClock, Sunrise, Search, Plus, Repeat, Info, BookOpen, Globe } from 'lucide-react';
import { api } from '../api.js';
import { useApi, Spinner, ErrorBox, Empty, Modal, Field, Busy, Tabs, useToast } from '../ui.jsx';
import { ask } from '../lib/dialog.jsx';

const when = d => d ? new Date(d).toLocaleString('es-PY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const ago = d => {
  if (!d) return 'nunca';
  const s = (Date.now() - new Date(d)) / 1000;
  return s < 60 ? 'recién' : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : when(d);
};
const DevIcon = ({ device = '', size = 18 }) => /iPad|Tablet/.test(device) ? <Tablet size={size} /> : /Android|iPhone/.test(device) ? <Smartphone size={size} /> : <Monitor size={size} />;
const STATUS = {
  pending: ['soft', 'Enviando…', Clock],
  sent: ['warn', 'Enviada · sin confirmar', Clock],
  shown: ['ok', 'Llegó', CheckCircle2],
  clicked: ['ok', 'Llegó y la abrió', MousePointerClick],
  failed: ['bad', 'Falló', XCircle]
};
const KIND = { campaign: ['Campaña', Megaphone], daily: ['Versículo del día', Sunrise], test: ['Prueba', BellRing] };
const LINKS = [['/#/', 'Inicio'], ['/#/versiculo', 'Versículo del día'], ['/#/agenda', 'Agenda'], ['/#/songs', 'Cancionero'], ['/#/groups', 'Mis grupos'], ['/#/musicos', 'Músicos (acordes)']];

function StatusPill({ status, error }){
  const [cls, label, Icon] = STATUS[status] || STATUS.pending;
  return <span className={`pill ${cls}`} title={error || ''}><Icon size={12} /> {label}{status === 'failed' && error ? `: ${error}` : ''}</span>;
}

export default function PushAdmin(){
  const toast = useToast();
  const [tab, setTab] = useState('devices');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState('');
  const overview = useApi('/push/admin/overview');
  const subs = useApi('/push/admin/subscriptions');
  const camps = useApi('/push/admin/campaigns');
  // Actualiza solo mientras la pantalla está abierta (para ver llegar las confirmaciones).
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') { subs.reload(); camps.reload(); overview.reload(); } }, 6000);
    return () => clearInterval(t);
  }, []);
  const o = overview.data;
  const rate = o?.week?.sent ? Math.round(o.week.shown / o.week.sent * 100) : null;

  async function dailyNow(){
    if (!(await ask(`Se envía el versículo del día ahora a los ${o?.devices ?? ''} dispositivos suscritos (2 versículos distintos para cada persona). El envío automático de las ${o?.daily.hour}:00 sigue igual.`, { title: '¿Enviar el versículo del día a todos?', ok: 'Enviar ahora', danger: false }))) return;
    setBusy('daily');
    try { const r = await api('/push/admin/daily-now', { method: 'POST' }); toast(`Enviando a ${r.devices} dispositivos…`); setTab('campaigns'); camps.reload(); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  }

  return <>
    <div className="admin-stats push-stats">
      <div><small><Smartphone size={13} /> Dispositivos suscritos</small><b>{o?.devices ?? '…'}</b>{o?.new_week > 0 && <em>+{o.new_week} esta semana</em>}</div>
      <div><small><Users size={13} /> Personas con cuenta</small><b>{o?.people ?? '…'}</b>{o && <em>de {o.users} usuarios · {o.visitors} visitante{o.visitors === 1 ? '' : 's'}</em>}</div>
      <div><small><ChurchIcon size={13} /> Iglesias</small><b>{o?.churches ?? '…'}</b></div>
      <div><small><CheckCircle2 size={13} /> Llegaron (7 días)</small><b>{rate == null ? '—' : `${rate}%`}</b>{o?.week && <em>{o.week.shown} de {o.week.sent} enviadas</em>}</div>
      <div><small><Sunrise size={13} /> Versículo del día</small><b>{o ? `${o.daily.hour}:00` : '…'}</b>{o && <em>{o.daily.last_date === o.daily.today ? 'Hoy ya se envió' : o.daily.last_date ? `Último: ${o.daily.last_date.split('-').reverse().join('/')}` : 'Todavía no se envió'}</em>}</div>
    </div>

    <div className="push-toolbar">
      <Tabs value={tab} onChange={setTab} tabs={[['devices', 'Dispositivos', Smartphone, o?.devices], ['campaigns', 'Campañas y envíos', Megaphone, camps.data?.items.length]]} />
      <span className="grow" />
      <Busy busy={busy === 'daily'} className="btn" onClick={dailyNow}><Sunrise size={16} /> Versículo del día ahora</Busy>
      <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> Nueva campaña</button>
    </div>

    {tab === 'devices' ? <Devices state={subs} onSent={() => { camps.reload(); overview.reload(); }} /> : <Campaigns state={camps} onChanged={() => { camps.reload(); overview.reload(); }} />}

    <p className="muted small push-help"><Info size={14} /><span><b>Llegó</b> = el teléfono confirmó que mostró la notificación. <b>Sin confirmar</b> = el servicio de Google, Apple o Microsoft la aceptó, pero el dispositivo todavía no la mostró (puede estar apagado, sin internet, con Chrome cerrado en la computadora o con una versión vieja de la app: abrirla una vez la actualiza).</span></p>

    {creating && <NewCampaign onClose={() => setCreating(false)} onCreated={r => { setCreating(false); setTab('campaigns'); camps.reload(); overview.reload(); toast(r.scheduled ? 'Campaña programada' : `Enviando a ${r.devices} dispositivos…`); }} />}
  </>;
}

/* ---------- Dispositivos suscritos ---------- */
function Devices({ state, onSent }){
  const toast = useToast();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const { data, loading, error, reload } = state;
  const items = (data?.items || []).filter(s => !q || `${s.full_name} ${s.email} ${s.church_name || ''} ${s.device}`.toLowerCase().includes(q.toLowerCase()));
  async function test(s, kind){
    setBusy(s.id + kind);
    try {
      const r = await api(`/push/admin/subscriptions/${s.id}/test`, { method: 'POST', body: { kind } });
      toast(r.sent ? `Enviada a ${s.full_name || 'el visitante'}. Esperando que el dispositivo confirme…` : 'No se pudo enviar: mirá el estado del dispositivo', r.sent ? 'ok' : 'error');
      reload(); onSent();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  }
  async function remove(s){
    if (!(await ask(`¿Quitar el dispositivo ${s.device} de ${s.full_name || 'un visitante'}? Deja de recibir notificaciones hasta que las vuelva a activar.`, { ok: 'Quitar' }))) return;
    try { await api(`/push/admin/subscriptions/${s.id}`, { method: 'DELETE' }); reload(); onSent(); } catch (e) { toast(e.message, 'error'); }
  }
  return <section className="panel">
    <div className="lc-search" style={{ marginBottom: 14 }}><Search size={17} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar persona, correo, iglesia o dispositivo…" /></div>
    {loading && !data && <Spinner />}<ErrorBox error={error} />
    {data && !items.length && <Empty icon={BellRing} title={q ? 'Sin resultados' : 'Todavía nadie activó las notificaciones'}>{!q && 'Cuando alguien acepta “¿Querés recibir el versículo del día?” al entrar al sistema, aparece acá.'}</Empty>}
    <div className="push-devs">
      {items.map(s => <div key={s.id} className="push-dev">
        <span className={`pd-icon ${s.last_status || ''}`}><DevIcon device={s.device} /></span>
        <div className="pd-main">
          <b>{s.full_name || 'Visitante sin cuenta'}</b>
          <small>{s.user_id ? <>{s.email}{s.church_name && ` · ${s.church_name}`}</> : 'Se suscribió desde la página pública (sion.cd.com.py)'}</small>
          <div className="cr-meta">
            <span className="pill soft"><DevIcon device={s.device} size={12} /> {s.device}</span>
            <span className="pill soft" title={when(s.created_at)}>Desde {when(s.created_at)}</span>
            {s.last_status ? <StatusPill status={s.last_status} error={s.last_error} /> : <span className="pill soft">Sin envíos todavía</span>}
            {s.last_shown_at && <span className="pill soft"><Eye size={12} /> Última confirmada {ago(s.last_shown_at)}</span>}
          </div>
        </div>
        <div className="cr-acts">
          <Busy busy={busy === s.id + 'test'} className="btn sm" onClick={() => test(s, 'test')} title="Enviar una notificación de prueba a este dispositivo"><Send size={14} /> Probar</Busy>
          <Busy busy={busy === s.id + 'verse'} className="btn sm" onClick={() => test(s, 'verse')} title="Enviarle su versículo del día ahora"><BookOpen size={14} /> Versículo</Busy>
          <button className="btn sm danger" onClick={() => remove(s)} title="Quitar este dispositivo"><Trash2 size={14} /></button>
        </div>
      </div>)}
    </div>
  </section>;
}

/* ---------- Campañas ---------- */
const audienceText = (a, targets) => a?.type === 'church' ? `Iglesia: ${targets?.churches.find(c => c.id === a.id)?.name || 'una iglesia'}`
  : a?.type === 'user' ? `Persona: ${targets?.people.find(p => p.id === a.id)?.full_name || 'una persona'}`
  : a?.type === 'subscription' ? 'Un dispositivo' : a?.type === 'visitors' ? 'Visitantes sin cuenta' : 'Todos los suscritos';

function Bar({ c }){
  const pct = n => c.total ? `${Math.round(n / c.total * 100)}%` : '0%';
  return <div className="push-bar" title={`${c.shown} llegaron · ${c.sent - c.shown} sin confirmar · ${c.failed} fallaron`}>
    <i className="ok" style={{ width: pct(c.shown) }} /><i className="warn" style={{ width: pct(c.sent - c.shown) }} /><i className="bad" style={{ width: pct(c.failed) }} />
  </div>;
}

function Campaigns({ state, onChanged }){
  const toast = useToast();
  const targets = useApi('/push/admin/targets');
  const [open, setOpen] = useState(null);
  const { data, loading, error } = state;
  async function resend(c){
    if (!(await ask(`Se vuelve a enviar "${c.title}" a: ${audienceText(c.audience, targets.data).toLowerCase()}.`, { title: '¿Reenviar esta campaña?', ok: 'Reenviar', danger: false }))) return;
    try { const r = await api(`/push/admin/campaigns/${c.id}/resend`, { method: 'POST' }); toast(`Enviando a ${r.devices} dispositivos…`); onChanged(); } catch (e) { toast(e.message, 'error'); }
  }
  async function remove(c){
    if (!(await ask(c.started_at ? `¿Borrar "${c.title}" del historial?` : `¿Cancelar la campaña programada "${c.title}"?`, { ok: c.started_at ? 'Borrar' : 'Cancelar campaña', danger: true, cancel: 'Volver' }))) return;
    try { await api(`/push/admin/campaigns/${c.id}`, { method: 'DELETE' }); onChanged(); } catch (e) { toast(e.message, 'error'); }
  }
  return <section className="panel">
    {loading && !data && <Spinner />}<ErrorBox error={error} />
    {data && !data.items.length && <Empty icon={Megaphone} title="Todavía no hay envíos">Creá una con “Nueva campaña” o probá un dispositivo desde la lista.</Empty>}
    <div className="push-camps">
      {data?.items.map(c => { const [kl, KI] = KIND[c.kind] || KIND.campaign; const sending = c.started_at && !c.finished_at; return <div key={c.id} className="push-camp">
        <span className={`pc-icon ${c.kind}`}><KI size={19} /></span>
        <div className="pc-main" onClick={() => c.started_at && setOpen(c.id)} role="button" tabIndex={0}>
          <div className="pc-top"><b>{c.title}</b>
            <span className="pill soft">{kl}</span>
            {!c.started_at ? <span className="pill warn"><CalendarClock size={12} /> Programada: {when(c.scheduled_at)}</span>
              : sending ? <span className="pill soft"><RefreshCw size={12} className="spin" /> Enviando…</span> : null}
          </div>
          {c.kind === 'campaign' && c.body && <p>{c.body}</p>}
          <small className="muted">{audienceText(c.audience, targets.data)} · {when(c.started_at || c.created_at)}{c.created_by_name && ` · por ${c.created_by_name}`}</small>
          {c.started_at && <>
            <Bar c={c} />
            <div className="pc-nums">
              <span><b>{c.total}</b> dispositivos</span>
              <span className="ok"><CheckCircle2 size={13} /> <b>{c.shown}</b> llegaron</span>
              <span className="warn"><Clock size={13} /> <b>{Math.max(0, c.sent - c.shown)}</b> sin confirmar</span>
              <span><MousePointerClick size={13} /> <b>{c.clicked}</b> abiertas</span>
              {c.failed > 0 && <span className="bad"><XCircle size={13} /> <b>{c.failed}</b> fallaron</span>}
            </div>
          </>}
        </div>
        <div className="cr-acts">
          {c.started_at && <button className="btn sm" onClick={() => setOpen(c.id)} title="Ver cada dispositivo"><Eye size={14} /> Detalle</button>}
          {c.finished_at && <button className="btn sm" onClick={() => resend(c)} title="Enviar de nuevo"><Repeat size={14} /></button>}
          {!sending && <button className="btn sm danger" onClick={() => remove(c)} title={c.started_at ? 'Borrar del historial' : 'Cancelar'}><Trash2 size={14} /></button>}
        </div>
      </div>; })}
    </div>
    {open && <CampaignDetail id={open} onClose={() => setOpen(null)} />}
  </section>;
}

function CampaignDetail({ id, onClose }){
  const { data, loading, error, reload } = useApi(`/push/admin/campaigns/${id}`);
  useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t); }, []);
  return <Modal title={data ? data.title : 'Campaña'} onClose={onClose} wide>
    {loading && !data && <Spinner />}<ErrorBox error={error} />
    {data && <>
      {data.body && data.kind === 'campaign' && <p className="muted" style={{ marginTop: 0 }}>{data.body}</p>}
      <Bar c={data} />
      <div className="pc-nums" style={{ marginBottom: 14 }}>
        <span><b>{data.total}</b> dispositivos</span><span className="ok"><b>{data.shown}</b> llegaron</span>
        <span className="warn"><b>{Math.max(0, data.sent - data.shown)}</b> sin confirmar</span><span><b>{data.clicked}</b> abiertas</span><span className="bad"><b>{data.failed}</b> fallaron</span>
      </div>
      <div className="push-table">
        {data.items.map(d => <div key={d.id} className="pt-row">
          <span className="pd-icon sm"><DevIcon device={d.device || ''} size={15} /></span>
          <span className="grow"><b>{d.full_name || (d.device ? 'Visitante sin cuenta' : 'Dispositivo quitado')}</b><small>{d.church_name || d.email}{d.device ? ` · ${d.device}` : ' · dispositivo quitado'}</small></span>
          <StatusPill status={d.status} error={d.error} />
          <small className="muted pt-time">{d.clicked_at ? `Abierta ${when(d.clicked_at)}` : d.shown_at ? `Llegó ${when(d.shown_at)}` : when(d.sent_at)}</small>
        </div>)}
      </div>
    </>}
  </Modal>;
}

/* ---------- Nueva campaña ---------- */
function NewCampaign({ onClose, onCreated }){
  const toast = useToast();
  const targets = useApi('/push/admin/targets');
  const [f, setF] = useState({ title: '', body: '', url: '/#/', type: 'all', id: '', when: 'now', at: '' });
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  useEffect(() => {
    if ((f.type === 'church' || f.type === 'user') && !f.id) { setCount(null); return; }
    api(`/push/admin/audience?type=${f.type}${f.id ? `&id=${encodeURIComponent(f.id)}` : ''}`).then(setCount).catch(() => setCount(null));
  }, [f.type, f.id]);
  const minAt = useMemo(() => { const d = new Date(Date.now() + 5 * 60000); d.setSeconds(0, 0); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }, []);
  async function submit(e){
    e.preventDefault();
    if (f.when === 'later' && !f.at) { toast('Elegí la fecha y hora del envío', 'error'); return; }
    if (f.when === 'now' && !(await ask(`Se envía ya a ${count?.devices ?? 0} dispositivos de ${count?.people ?? 0} personas.`, { title: `¿Enviar "${f.title}"?`, ok: 'Enviar ahora', danger: false }))) return;
    setBusy(true);
    try {
      const r = await api('/push/admin/campaigns', { method: 'POST', body: { title: f.title, body: f.body, url: f.url, audience: { type: f.type, id: f.id }, scheduled_at: f.when === 'later' ? new Date(f.at).toISOString() : null } });
      onCreated(r);
    } catch (err) { toast(err.message, 'error'); } finally { setBusy(false); }
  }
  const t = targets.data;
  return <Modal title="Nueva campaña de notificaciones" onClose={onClose} wide>
    <form className="push-new" onSubmit={submit}>
      <div className="pn-form">
        <Field label="Título"><input value={f.title} onChange={e => set('title', e.target.value)} maxLength={80} placeholder="Ej.: ¡Culto especial este domingo!" required autoFocus /></Field>
        <Field label="Mensaje" hint={`${f.body.length}/400`}><textarea rows={3} value={f.body} onChange={e => set('body', e.target.value)} maxLength={400} placeholder="Ej.: Te esperamos a las 19:00. Traé a tu familia 🙌" /></Field>
        <Field label="Al tocarla, abre">
          <select value={LINKS.some(l => l[0] === f.url) ? f.url : 'otro'} onChange={e => set('url', e.target.value === 'otro' ? '/#/' : e.target.value)}>
            {LINKS.map(([u, l]) => <option key={u} value={u}>{l}</option>)}
          </select>
        </Field>
        <Field label="¿A quién?">
          <div className="pn-seg">
            {[['all', 'Todos', Users], ['church', 'Una iglesia', ChurchIcon], ['user', 'Una persona', Smartphone], ['visitors', 'Visitantes', Globe]].map(([v, l, I]) =>
              <button type="button" key={v} className={f.type === v ? 'on' : ''} onClick={() => setF(x => ({ ...x, type: v, id: '' }))}><I size={15} /> {l}</button>)}
          </div>
        </Field>
        {f.type === 'church' && <Field label="Iglesia"><select value={f.id} onChange={e => set('id', e.target.value)} required>
          <option value="">Elegí una iglesia…</option>{t?.churches.map(c => <option key={c.id} value={c.id}>{c.name} ({c.devices} disp.)</option>)}</select></Field>}
        {f.type === 'user' && <Field label="Persona"><select value={f.id} onChange={e => set('id', e.target.value)} required>
          <option value="">Elegí una persona…</option>{t?.people.map(p => <option key={p.id} value={p.id}>{p.full_name}{p.church_name ? ` · ${p.church_name}` : ''} ({p.devices} disp.)</option>)}</select></Field>}
        <Field label="¿Cuándo?">
          <div className="pn-seg">
            <button type="button" className={f.when === 'now' ? 'on' : ''} onClick={() => set('when', 'now')}><Send size={15} /> Ahora</button>
            <button type="button" className={f.when === 'later' ? 'on' : ''} onClick={() => set('when', 'later')}><CalendarClock size={15} /> Programar</button>
          </div>
        </Field>
        {f.when === 'later' && <Field label="Fecha y hora (hora de Paraguay)"><input type="datetime-local" min={minAt} value={f.at} onChange={e => set('at', e.target.value)} required /></Field>}
      </div>
      <aside className="pn-side">
        <small className="muted">Así se ve en el teléfono</small>
        <div className="pn-phone">
          <div className="pn-notif">
            <img src="/icons/icon-192.png" width="34" height="34" alt="" className="notif-ico" />
            <span><b>{f.title || 'Título de la notificación'}</b><small>{f.body || 'El mensaje aparece acá.'}</small></span>
            <em>ahora</em>
          </div>
        </div>
        <div className="pn-count">{count ? <><b>{count.devices}</b> dispositivos · <b>{count.people}</b> personas</> : f.type === 'church' || f.type === 'user' ? 'Elegí a quién enviarla' : 'Calculando…'}</div>
        <Busy busy={busy} type="submit" className="btn primary" disabled={!f.title.trim() || (f.when === 'now' && !count?.devices)}>
          {f.when === 'later' ? <><CalendarClock size={16} /> Programar envío</> : <><Send size={16} /> Enviar ahora</>}
        </Busy>
      </aside>
    </form>
  </Modal>;
}
