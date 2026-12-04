import React, { useEffect, useRef, useState } from 'react';
import { protectedUrl } from '../api.js';
import { videoUrl } from '../lib/media.js';
import { FONTS } from '../lib/themes.js';
import { markColorOf, LAYOUT_TEXT, LAYOUT_REF, layoutOf, timeTarget } from '../lib/standby.js';

function useImage(imageId){
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let alive = true; setUrl(null);
    if (imageId) protectedUrl(`/files/backgrounds/${imageId}`).then(u => alive && setUrl(u)).catch(() => alive && setUrl(null));
    return () => { alive = false; };
  }, [imageId]);
  return url;
}

/** Logo en el escenario: una imagen propia del grupo, el logo de la iglesia o el de SION Music. */
export function Logo({ size, imageId, src }){
  const url = useImage(imageId);
  const img = imageId ? url : (src || '/icons/sion-mark.png');
  return <div className="stage-logo custom" style={{ width: size, height: size, backgroundImage: img ? `url(${img})` : 'none' }} />;
}

/**
 * Logo de la iglesia con forma y color: 'logo' (la imagen original) o la silueta pintada
 * ('circulo' como el logo original, 'silueta' solo las llamas, 'anillo' llamas dentro de un aro).
 */
export function Mark({ settings, size, shape, color }){
  const s = shape || settings.standbyMark || 'logo';
  if (s === 'logo' || !settings.markMask) return <Logo size={size} imageId={settings.logoImage || undefined} src={settings.churchLogo} />;
  const c = markColorOf(color || settings.standbyMarkColor, settings);
  const mask = `url(${settings.markMask})`;
  const disc = 'radial-gradient(circle, #000 69.4%, transparent 70%)';
  const flames = s === 'circulo' ? { WebkitMaskImage: `${mask}, ${disc}`, maskImage: `${mask}, ${disc}` } : { WebkitMaskImage: mask, maskImage: mask };
  return <div className={`mark mark-${s} ${c.glow ? 'glow' : ''}`} style={{ width: size, height: size, '--paint': c.paint, '--glow': c.glow || 'transparent' }}>
    {s === 'anillo' && <i className="mark-ring" />}
    <b style={flames} />
  </div>;
}

/** Decoración con la silueta del logo (fondos del grupo «Iglesia»). */
function Deco({ deco, settings }){
  if (!deco || !settings.markMask) return null;
  const c = markColorOf(deco.paint, settings);
  const st = { '--paint': c.paint, opacity: deco.opacity, WebkitMaskImage: `url(${settings.markMask})`, maskImage: `url(${settings.markMask})` };
  if (deco.kind === 'pair') return <><div className="stage-deco deco-left" style={st} /><div className="stage-deco deco-right" style={st} /></>;
  return <div className={`stage-deco deco-${deco.kind} ${c.glow ? 'glow' : ''}`} style={st} />;
}

/** Imagen proyectada a pantalla completa: se ve entera, con la misma imagen difuminada de fondo. */
function MediaSlide({ imageId }){
  const url = useImage(imageId);
  if (!url) return null;
  return <div className="stage-media"><div className="sm-back" style={{ backgroundImage: `url(${url})` }} /><img src={url} alt="" /></div>;
}

function useVideoUrl(id){
  const [url, setUrl] = useState(null);
  useEffect(() => { let ok = true; setUrl(null); if (id) videoUrl(id).then(u => ok && setUrl(u)).catch(() => {}); return () => { ok = false; }; }, [id]);
  return url;
}

/**
 * Video proyectado. slide: { imageId, play, muted, loop, seq }. Con `sound` (proyector, TV) suena; la vista previa
 * va muda. `still` (miniaturas, músicos) muestra solo un cuadro, sin descargar el video.
 * Si el navegador no deja arrancar con sonido, arranca mudo y avisa: un toque en la pantalla lo activa.
 */
function VideoSlide({ slide, sound, still }){
  const url = useVideoUrl(slide.imageId);
  const ref = useRef(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => { const v = ref.current; if (v && url && !still) { try { v.currentTime = 0; } catch { /* */ } } }, [slide.seq, url, still]);
  useEffect(() => {
    const v = ref.current; if (!v || !url || still) return;
    v.loop = !!slide.loop;
    v.muted = !sound || !!slide.muted;
    if (slide.play === false) { v.pause(); return; }
    v.play().catch(() => { if (!v.muted) { v.muted = true; setBlocked(true); v.play().catch(() => {}); } });
  }, [url, slide.play, slide.muted, slide.loop, slide.seq, sound, still]);
  if (!url) return null;
  const unmute = () => { const v = ref.current; if (v) { v.muted = !!slide.muted; v.play().catch(() => {}); } setBlocked(false); };
  return <div className="stage-media stage-video">
    <video ref={ref} src={still ? `${url}#t=1` : url} playsInline muted preload={still ? 'metadata' : 'auto'} />
    {blocked && sound && <button className="stage-unmute" onClick={unmute}>🔇 Tocá acá para activar el sonido</button>}
  </div>;
}

/** Video de fondo (plantilla vid:…): mudo, en bucle; quieto en las miniaturas. */
function BgVideo({ id, still }){
  const url = useVideoUrl(id);
  if (!url) return null;
  return still ? <video className="stage-bgvideo" src={`${url}#t=1`} muted playsInline preload="metadata" />
    : <video className="stage-bgvideo" src={url} muted playsInline autoPlay loop preload="auto" />;
}

/** Reloj que se actualiza cada medio segundo (cada pantalla usa su propio reloj). */
function useNow(){
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  return now;
}
const pad = n => String(n).padStart(2, '0');
/** Tiempo que falta hasta `until`; `frac` = parte que queda (para el anillo y la barra). */
function useCount(until, from){
  const now = useNow();
  const left = until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
  const total = from && until > from ? (until - from) / 1000 : 0;
  const frac = total ? Math.min(1, left / total) : (s || 60) / 60;
  return { left, h, m, s, frac, done: !!until && left <= 0, valid: !!until, txt: h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}` };
}

/** Cuenta regresiva con su estilo (grande, anillo, tarjetas, barra, minimalista). */
function CountView({ count, settings, M, title, sub, rule }){
  const c = useCount(count.until, count.from);
  const kicker = settings.countText || 'Comenzamos en';
  const end = settings.countEnd || '¡Comenzamos!';
  const clock = !c.valid ? <span className="sb-clock">--:--</span> : c.done ? <span className="sb-clock done">{end}</span> : <span className="sb-clock">{c.txt}</span>;
  switch (settings.countStyle) {
    case 'anillo':
      return <><div className="sb-ring"><svg viewBox="0 0 100 100"><circle className="bg" cx="50" cy="50" r="45" /><circle className="fg" cx="50" cy="50" r="45" style={{ strokeDashoffset: 282.7 * (1 - (c.done ? 0 : c.frac)) }} /></svg>
        <div className="sb-ring-in">{!c.done && <div className="sb-kicker small">{kicker}</div>}{clock}</div></div>{title(0.55)}{sub(0.7)}</>;
    case 'tarjetas':
      return <>{M('12cqh')}{!c.done && <div className="sb-kicker">{kicker}</div>}
        {c.done || !c.valid ? clock : <div className="sb-flip">
          {c.h > 0 && <><div><b>{c.h}</b><small>horas</small></div><i>:</i></>}
          <div><b>{pad(c.m)}</b><small>minutos</small></div><i>:</i><div><b>{pad(c.s)}</b><small>segundos</small></div>
        </div>}{rule}{title(0.55)}</>;
    case 'barra':
      return <>{M('13cqh')}{!c.done && <div className="sb-kicker">{kicker}</div>}{clock}<div className="sb-bar"><i style={{ width: `${(c.done ? 0 : c.frac) * 100}%` }} /></div>{title(0.6)}{sub(0.75)}</>;
    case 'minimal':
      return <>{!c.done && <div className="sb-kicker small">{kicker}</div>}<span className={`sb-clock thin ${c.done ? 'done' : ''}`}>{c.done ? end : c.valid ? c.txt : '--:--'}</span>{title(0.5)}</>;
    default:
      return <>{M('14cqh')}{!c.done && <div className="sb-kicker">{kicker}</div>}{clock}{rule}{title(0.6)}{sub(0.75)}</>;
  }
}
/** Cuenta chica en la esquina, encima del diseño de siempre. */
function CountBadge({ count, settings }){
  const c = useCount(count.until, count.from);
  return <div className="sb-badge">{c.done ? <b>{settings.countEnd || '¡Comenzamos!'}</b> : <><small>{settings.countText || 'Comenzamos en'}</small><b>{c.valid ? c.txt : '--:--'}</b></>}</div>;
}

/** Pantalla de espera según el modelo elegido. */
function Standby({ slide, settings, animate, light }){
  const layout = slide.layout || layoutOf({ standbyMode: slide.mode });
  // Cuenta regresiva: la iniciada desde Proyectar (5, 10, 15 min…) o el modelo «Cuenta regresiva» a una hora fija.
  const count = slide.count?.until ? slide.count : layout === 'cuenta' ? { until: timeTarget(slide.time), from: 0 } : null;
  const corner = count && settings.countStyle === 'esquina';
  if ((layout === 'fondo' || layout === 'negro') && !count) return null;
  const font = FONTS[settings.standbyFont] || FONTS.titular;
  // En fondos claros el acento (dorado, celeste…) se oscurece para que los números y detalles se lean.
  const solid = markColorOf(settings.standbyMarkColor, settings).solid;
  const accent = light && solid !== '#121212' ? `color-mix(in srgb, ${solid} 45%, #2a1d08)` : solid;
  const show = slide.logo !== false;
  const text = slide.text || LAYOUT_TEXT[layout] || '';
  const ref = slide.ref || (slide.text ? '' : LAYOUT_REF[layout] || '');
  const M = size => show ? <Mark settings={settings} size={size} /> : null;
  const title = k => slide.title ? <div className="sb-title" style={{ fontSize: `${7 * k}cqh` }}>{slide.title}</div> : null;
  const sub = k => slide.sub ? <div className="sb-sub" style={{ fontSize: `${3.1 * k}cqh` }}>{slide.sub}</div> : null;
  const rule = <div className="sb-rule"><i /><span>✦</span><i /></div>;
  const schedule = (settings.churchSchedule || '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 6);
  let body;
  if (count && !corner) body = <CountView count={count} settings={settings} M={M} title={title} sub={sub} rule={rule} />;
  else if (corner && ['fondo', 'negro', 'cuenta'].includes(layout)) body = <>{M('30cqh')}{title(0.95)}{sub(1)}</>;
  else switch (layout) {
    case 'bienvenida':
      body = <>{M('15cqh')}<div className="sb-big" style={{ fontSize: `${Math.min(15, 150 / Math.max(6, text.length))}cqh` }}>{text}</div>{rule}{title(0.62)}{sub(0.85)}</>; break;
    case 'versiculo':
      body = <>{M('11cqh')}<div className="sb-verse" style={{ fontSize: `${Math.max(4, Math.min(7.2, 520 / Math.max(40, text.length)))}cqh` }}>“{text}”</div>{ref && <div className="sb-ref">{ref}</div>}{rule}{title(0.45)}</>; break;
    case 'marca':
      body = <div className="sb-row">{M('50cqh')}<div className="sb-col">{title(1.05)}<div className="sb-line" />{sub(0.9)}{settings.churchSlogan && <div className="sb-slogan">{settings.churchSlogan}</div>}</div></div>; break;
    case 'simbolo':
      body = <>{show && <div className="sb-hero">{M('58cqh')}</div>}{title(0.62)}{sub(0.75)}</>; break;
    case 'marco':
      body = <><div className="sb-frame"><i /></div>{M('20cqh')}{title(0.95)}{rule}{sub(1)}{slide.text && <div className="sb-msg">{slide.text}</div>}</>; break;
    case 'banda':
      body = <>{slide.text && <div className="sb-msg top">{slide.text}</div>}<div className="sb-band">{M('13cqh')}<div className="sb-col left">{title(0.7)}{sub(0.8)}</div></div></>; break;
    case 'horario':
      body = <>{M('13cqh')}{title(0.75)}<div className="sb-card">{schedule.length ? <><div className="sb-card-h">Horarios de culto</div>{schedule.map((l, i) => <div key={i} className="sb-sched">{l}</div>)}</>
        : <div className="sb-sched">Cargá los horarios en «Mi iglesia» para mostrarlos acá.</div>}</div>{sub(0.8)}</>; break;
    default:
      body = <>{M('34cqh')}{title(0.95)}{sub(1)}</>;
  }
  const cls = count && !corner ? `sb-cuenta sb-c-${settings.countStyle || 'grande'}` : `sb-${layout}`;
  return <div className={`sb ${cls} ${animate ? 'fade' : ''}`} style={{ fontFamily: font.css, fontWeight: font.weight, '--accent': accent }}>{body}{corner && <CountBadge count={count} settings={settings} />}</div>;
}

/**
 * Diapositiva proyectada. Escala con el contenedor (unidades cqh), igual en la vista previa y en el proyector.
 * slide.kind: 'title' | 'lyrics' | 'text' | 'standby' | 'image' | 'blank'
 */
export default function Stage({ slide, theme, settings, black, className = '', animate = true, sound = false }){
  const still = !animate;
  const img = useImage(theme.imageId);
  const font = FONTS[settings.font] || FONTS.moderna;
  const overlay = settings.overlay ?? theme.overlay ?? 0;
  const size = 7.4 * (settings.size || 1);
  const key = slide ? JSON.stringify(slide) : 'empty';
  const isStandby = slide?.kind === 'standby';
  const layout = isStandby ? (slide.layout || layoutOf({ standbyMode: slide.mode })) : null;
  const isVideo = slide?.kind === 'video';
  const isImage = slide?.kind === 'image' || isVideo;
  const textLines = slide?.kind === 'text' ? slide.lines.filter(l => l.trim()) : [];
  // Texto libre / versículos: se achica según la cantidad de líneas y de caracteres para que siempre entre.
  const chars = textLines.join(' ').length;
  const textSize = slide?.kind === 'text' ? size * Math.max(0.42, Math.min(1, 4.2 / Math.max(1, textLines.length), Math.sqrt(105 / Math.max(1, chars)))) : size;
  // Marca de agua del logo (plantillas «Logo…»): no se duplica con el logo de la pantalla de espera.
  const showLogoBg = theme.watermark && !isImage && !(isStandby && layout !== 'fondo' && slide.logo !== false);
  const showCorner = settings.logoCorner && slide && !isStandby && !isImage && slide.kind !== 'blank';
  const isColor = /^#|^rgb/.test(theme.bg || '');
  const textColor = settings.textColor && !isStandby ? settings.textColor : theme.color;
  const light = isStandby ? theme.light : (theme.light && !settings.textColor) || ['#111111', '#1b2a3d'].includes(settings.textColor);
  const imgUrl = theme.imageSrc || img;
  return <div className={`stage ${theme.anim ? 'anim' : ''} ${light ? 'light' : ''} ${className}`} style={{ backgroundColor: isColor ? theme.bg : '#000', backgroundImage: isColor ? 'none' : theme.bg, backgroundSize: theme.anim ? '300% 300%' : 'cover', backgroundPosition: 'center', color: textColor }}>
    {imgUrl && <div className="stage-img" style={{ backgroundImage: `url(${imgUrl})` }} />}
    {theme.videoId && !isImage && <BgVideo id={theme.videoId} still={still} />}
    {(isStandby ? (theme.overlay ?? 0) : overlay) > 0 && <div className="stage-overlay" style={{ background: `rgba(0,0,0,${isStandby ? theme.overlay : overlay})` }} />}
    {!isImage && <Deco deco={theme.deco} settings={settings} />}
    {showLogoBg && <div className="stage-wm"><Mark size="86cqh" settings={settings} /></div>}
    {isImage && !black && !isVideo && <MediaSlide key={slide.imageId} imageId={slide.imageId} />}
    {isVideo && !black && <VideoSlide key={slide.imageId} slide={slide} sound={sound} still={still} />}
    {isStandby && !black && <Standby key={key} slide={slide} settings={settings} animate={animate} light={!!theme.light} />}
    {slide && !black && !isImage && !isStandby && <div key={key} className={`stage-text pos-${settings.position} ${animate ? 'fade' : ''}`} style={{ fontFamily: font.css, fontWeight: font.weight }}>
      {slide.kind === 'title' ? <>
        <div className="st-title" style={{ fontSize: `${size * 1.35}cqh` }}>{slide.title}</div>
        {slide.author && <div className="st-author" style={{ fontSize: `${size * 0.48}cqh` }}>{slide.author}</div>}
      </> : slide.kind === 'lyrics' ? <>
        {settings.label && slide.label && <div className="st-label" style={{ fontSize: `${size * 0.4}cqh` }}>{slide.label}</div>}
        <div className="st-lines" style={{ fontSize: `${size}cqh`, textTransform: settings.upper ? 'uppercase' : 'none' }}>{slide.lines.map((l, i) => <div key={i}>{l}</div>)}</div>
      </> : slide.kind === 'text' ? <>
        {slide.title && <div className="st-label" style={{ fontSize: `${size * 0.42}cqh` }}>{slide.title}</div>}
        <div className="st-lines" style={{ fontSize: `${textSize}cqh` }}>{textLines.map((l, i) => <div key={i}>{l}</div>)}</div>
        {slide.reference && <div className="st-ref" style={{ fontSize: `${size * 0.5}cqh` }}>{slide.reference}</div>}
      </> : null}
    </div>}
    {showCorner && !black && <div className="stage-corner"><Mark size="11cqh" settings={settings} /></div>}
    {(black || (isStandby && layout === 'negro' && !slide.count)) && <div className="stage-black" />}
  </div>;
}
