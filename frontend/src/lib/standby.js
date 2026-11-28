// Pantalla de espera: modelos (cómo se acomoda), colores del logo, diseños listos y datos de la iglesia para dibujarla.
import { SION_MARK, APP_NAME, paletteById } from './brand.js';

/** Modelos de pantalla de espera. */
export const LAYOUTS = [
  { id: 'clasico', name: 'Clásico', desc: 'Logo, nombre y sede' },
  { id: 'bienvenida', name: 'Bienvenida', desc: 'Un mensaje grande' },
  { id: 'versiculo', name: 'Versículo', desc: 'Un versículo con su cita' },
  { id: 'marca', name: 'Logo al costado', desc: 'Logo grande y el nombre al lado' },
  { id: 'simbolo', name: 'Símbolo grande', desc: 'El logo grande y luminoso' },
  { id: 'marco', name: 'Marco elegante', desc: 'Bordes finos y adorno' },
  { id: 'banda', name: 'Banda inferior', desc: 'Como en una transmisión' },
  { id: 'horario', name: 'Horarios', desc: 'Los horarios de culto' },
  { id: 'cuenta', name: 'Cuenta regresiva', desc: 'Comenzamos en… mm:ss' },
  { id: 'fondo', name: 'Solo el fondo', desc: 'Sin textos' },
  { id: 'negro', name: 'Negro total', desc: 'Pantalla apagada' }
];
/** Texto que se usa si no se escribió otro. */
export const LAYOUT_TEXT = { bienvenida: 'Bienvenidos', versiculo: 'Yo me alegré con los que me decían: A la casa de Jehová iremos.', cuenta: 'Comenzamos en' };
export const LAYOUT_REF = { versiculo: 'Salmos 122:1' };

/** Versículos cortos para elegir rápido. */
export const VERSES = [
  ['Yo me alegré con los que me decían: A la casa de Jehová iremos.', 'Salmos 122:1'],
  ['Entrad por sus puertas con acción de gracias, por sus atrios con alabanza.', 'Salmos 100:4'],
  ['Dios es Espíritu; y los que le adoran, en espíritu y en verdad es necesario que adoren.', 'Juan 4:24'],
  ['Todo lo que respira alabe a JAH. Aleluya.', 'Salmos 150:6'],
  ['Estad quietos, y conoced que yo soy Dios.', 'Salmos 46:10'],
  ['Porque donde están dos o tres congregados en mi nombre, allí estoy yo en medio de ellos.', 'Mateo 18:20'],
  ['Y se les aparecieron lenguas repartidas, como de fuego.', 'Hechos 2:3'],
  ['Jehová es mi pastor; nada me faltará.', 'Salmos 23:1']
];

/** Forma del logo: el original o la silueta pintada de un color. */
export const MARK_STYLES = [
  { id: 'logo', name: 'Original' },
  { id: 'circulo', name: 'Círculo' },
  { id: 'silueta', name: 'Silueta' },
  { id: 'anillo', name: 'Con anillo' }
];

/** Colores para pintar el logo (y los detalles de la pantalla). solid = color de los textos de acento. */
export const MARK_COLORS = [
  { id: 'dorado', name: 'Dorado', paint: 'linear-gradient(165deg,#fff3c9 0%,#f2cc6b 38%,#c89434 72%,#9a6a1f 100%)', solid: '#f2cc6b' },
  { id: 'fuego', name: 'Fuego', paint: 'linear-gradient(0deg,#b3170f 0%,#ec4a17 30%,#ff8f1f 62%,#ffd36b 92%)', solid: '#ff9a3d' },
  { id: 'brasa', name: 'Brasa encendida', paint: 'linear-gradient(0deg,#c41d0e 0%,#ff5a1a 35%,#ffab2e 68%,#fff0a8 96%)', solid: '#ffab2e', glow: '#ff6a1a' },
  { id: 'blanco', name: 'Blanco', paint: '#ffffff', solid: '#ffffff' },
  { id: 'crema', name: 'Crema', paint: 'linear-gradient(165deg,#fffaf0,#efdcb6)', solid: '#f3e3c3' },
  { id: 'plata', name: 'Plata', paint: 'linear-gradient(165deg,#ffffff 0%,#d7dee6 45%,#8e9aa7 100%)', solid: '#d7dee6' },
  { id: 'celeste', name: 'Celeste', paint: 'linear-gradient(165deg,#e6f5ff,#8fd0ff 50%,#3d8fe0)', solid: '#8fd0ff' },
  { id: 'azul', name: 'Azul real', paint: 'linear-gradient(165deg,#9cc0ff,#3a6be0 55%,#1b3a8a)', solid: '#7da6ff' },
  { id: 'bordo', name: 'Bordó', paint: 'linear-gradient(165deg,#ff9a9a,#c0283d 50%,#6e0d1d)', solid: '#ff7d8e' },
  { id: 'esmeralda', name: 'Esmeralda', paint: 'linear-gradient(165deg,#d4ffe9,#4fd1a1 50%,#147a5a)', solid: '#6fe0b4' },
  { id: 'violeta', name: 'Violeta', paint: 'linear-gradient(165deg,#f0dcff,#b07cf0 50%,#5b2aa0)', solid: '#c9a2ff' },
  { id: 'negro', name: 'Negro', paint: '#121212', solid: '#121212' },
  { id: 'iglesia', name: 'Colores de la iglesia', paint: '', solid: '' }
];
export const markColorOf = (id, settings = {}) => {
  const c = MARK_COLORS.find(x => x.id === id) || MARK_COLORS[0];
  if (c.id !== 'iglesia') return c;
  const [g1, g2] = settings.churchAccent || ['#b58a36', '#e7c77a'];
  return { ...c, paint: `linear-gradient(165deg,${g2},${g1})`, solid: g2 };
};

/** Diseños listos para usar (combinan modelo, fondo, logo y colores). */
export const PRESETS = [
  { id: 'fuego-santo', name: 'Fuego santo', standbyLayout: 'simbolo', standbyTheme: 'idd-fuego', standbyMark: 'silueta', standbyMarkColor: 'brasa', standbyFont: 'titular' },
  { id: 'azul-dorado', name: 'Azul y dorado', standbyLayout: 'clasico', standbyTheme: 'idd-patron', standbyMark: 'circulo', standbyMarkColor: 'dorado', standbyFont: 'titular' },
  { id: 'bienvenida', name: 'Bienvenida', standbyLayout: 'bienvenida', standbyTheme: 'amanecer', standbyMark: 'silueta', standbyMarkColor: 'blanco', standbyFont: 'titular' },
  { id: 'versiculo', name: 'Versículo', standbyLayout: 'versiculo', standbyTheme: 'sb-0', standbyMark: 'silueta', standbyMarkColor: 'dorado', standbyFont: 'clasica' },
  { id: 'marca', name: 'Marca de la iglesia', standbyLayout: 'marca', standbyTheme: 'idd-azul-fuego', standbyMark: 'circulo', standbyMarkColor: 'fuego', standbyFont: 'titular' },
  { id: 'pentecostes', name: 'Pentecostés', standbyLayout: 'clasico', standbyTheme: 'idd-pentecostes', standbyMark: 'silueta', standbyMarkColor: 'crema', standbyFont: 'titular' },
  { id: 'marco', name: 'Marco dorado', standbyLayout: 'marco', standbyTheme: 'k-0', standbyMark: 'anillo', standbyMarkColor: 'dorado', standbyFont: 'clasica' },
  { id: 'banda', name: 'Transmisión', standbyLayout: 'banda', standbyTheme: 'adoracion', standbyMark: 'circulo', standbyMarkColor: 'blanco', standbyFont: 'titular' },
  { id: 'cuenta', name: 'Cuenta regresiva', standbyLayout: 'cuenta', standbyTheme: 'idd-brasas', standbyMark: 'silueta', standbyMarkColor: 'fuego', standbyFont: 'titular', standbyTime: '19:00' },
  { id: 'horarios', name: 'Horarios de culto', standbyLayout: 'horario', standbyTheme: 'idd-noche', standbyMark: 'anillo', standbyMarkColor: 'dorado', standbyFont: 'titular' },
  { id: 'claro', name: 'Claro y dorado', standbyLayout: 'clasico', standbyTheme: 'idd-claro', standbyMark: 'circulo', standbyMarkColor: 'dorado', standbyFont: 'titular' },
  { id: 'vitral', name: 'Vitral', standbyLayout: 'simbolo', standbyTheme: 'v-0', standbyMark: 'circulo', standbyMarkColor: 'crema', standbyFont: 'clasica' },
  { id: 'adoracion', name: 'Noche de adoración', standbyLayout: 'bienvenida', standbyTheme: 'a-1', standbyMark: 'silueta', standbyMarkColor: 'celeste', standbyFont: 'titular', standbyText: 'Tiempo de adoración' },
  { id: 'vino', name: 'Vino y dorado', standbyLayout: 'marco', standbyTheme: 'idd-vino', standbyMark: 'anillo', standbyMarkColor: 'dorado', standbyFont: 'clasica' },
  { id: 'marmol', name: 'Mármol negro', standbyLayout: 'marca', standbyTheme: 't-4', standbyMark: 'circulo', standbyMarkColor: 'dorado', standbyFont: 'titular' },
  { id: 'original', name: 'Logo original', standbyLayout: 'clasico', standbyTheme: 'logo-estrellas', standbyMark: 'logo', standbyMarkColor: 'dorado', standbyFont: 'moderna' }
];

/** Campos que forman un diseño (se guardan en la iglesia y en el proyector). */
export const DESIGN_KEYS = ['standbyLayout', 'standbyTheme', 'standbyMark', 'standbyMarkColor', 'standbyFont', 'standbyTitle', 'standbySub', 'standbyText', 'standbyRef', 'standbyTime', 'standbyLogo', 'countStyle', 'countText', 'countEnd'];
/** Al aplicar un diseño: lo que no trae vuelve al valor por defecto (los textos vacíos usan los de la iglesia). */
export const DESIGN_BLANK = { standbyTitle: '', standbySub: '', standbyText: '', standbyRef: '', standbyTime: '', standbyLogo: true, standbyMark: 'logo', standbyMarkColor: 'dorado', standbyFont: 'titular', countStyle: 'grande', countText: '', countEnd: '' };

/* ---------- Cuenta regresiva ---------- */
export const COUNT_STYLES = [
  { id: 'grande', name: 'Grande' }, { id: 'anillo', name: 'Anillo' }, { id: 'tarjetas', name: 'Tarjetas' },
  { id: 'barra', name: 'Con barra' }, { id: 'minimal', name: 'Minimalista' }, { id: 'esquina', name: 'En la esquina' }
];
export const COUNT_MINUTES = [1, 3, 5, 10, 15, 20, 30];
/** Hora HH:MM de hoy en milisegundos (0 si no es válida). */
export function timeTarget(t){
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
  if (!m) return 0;
  const d = new Date(); d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d.getTime();
}
/** Cuenta iniciada desde Proyectar: sigue activa hasta 10 minutos después de llegar a cero o hasta detenerla. */
export const countActive = s => !!s.countUntil && s.countUntil > Date.now() - 10 * 60000;
export const designOf = s => Object.fromEntries(DESIGN_KEYS.filter(k => s[k] !== undefined).map(k => [k, s[k]]));
export const applyDesign = d => {
  const { id, name, ...rest } = d || {};
  return { ...DESIGN_BLANK, ...rest, standbyMode: ['fondo', 'negro'].includes(rest.standbyLayout) ? rest.standbyLayout : 'logo' };
};

/** Modelo de una pantalla de espera (las configuraciones viejas solo tenían standbyMode). */
export const layoutOf = s => s.standbyLayout || ({ fondo: 'fondo', negro: 'negro' }[s.standbyMode]) || 'clasico';

export const standbySlide = s => ({
  kind: 'standby', mode: s.standbyMode, layout: layoutOf(s), title: s.standbyTitle, sub: s.standbySub, logo: s.standbyLogo !== false,
  text: s.standbyText || '', ref: s.standbyRef || '', time: s.standbyTime || '',
  // Cuenta regresiva en curso (la calcula cada pantalla con su reloj hasta `until`).
  count: countActive(s) ? { until: s.countUntil, from: s.countFrom || 0 } : null
});

/** Datos de la iglesia que necesita el escenario (también viajan al TV en cada mensaje). */
export function churchStage(church){
  const logo = church?.logo_src || '';
  const p = paletteById(church?.theme);
  return {
    churchLogo: logo || SION_MARK,
    // Silueta para pintar el logo de colores: las llamas de Iglesia de Dios o el logo propio (mejor PNG transparente).
    markMask: /idd-logo/.test(logo) || (!logo && /iglesia de dios/i.test(church?.name || '')) ? '/icons/flames-gold.png' : (logo || SION_MARK),
    churchAccent: [p.gold, p.gold2],
    churchSchedule: church?.schedule || '',
    churchName: church?.name || APP_NAME,
    churchBranch: church?.branch || '',
    churchSlogan: church?.slogan || ''
  };
}
/** Título y subtítulo: los escritos o, si están vacíos, los de la iglesia. */
export const withChurchTexts = (s, church) => ({ ...s, standbyTitle: s.standbyTitle || church?.name || APP_NAME, standbySub: s.standbySub || church?.branch || '' });

/** Imágenes de la librería de la iglesia: el id lleva la iglesia para que el TV arme la dirección sin sesión. */
export const churchImageId = (church, img) => `cimg:${church.id}:${img.id}`;
export const churchImageSrc = id => { const [, c, i] = id.split(':'); return `/api/church/${c}/images/${i}`; };
