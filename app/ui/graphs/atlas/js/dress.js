/* What the Atlas looks like in each theme. The lands, the ways and how you move are the same everywhere: a theme gives the
   ground, the inks, the letters and how a land is laid down. `lay`: 0 a chart with its coast and its heights, 1 a printer's
   screen, 2 sheets of paper cut and stacked, 3 engraved lines that rise with the land, 4 light, 5 cloth, 6 stone grained by hand. */
const LAY = { chart: 0, screen: 1, paper: 2, engraved: 3, light: 4, cloth: 5, stone: 6 };
/* The colours of the lands, the largest first, by day and by night; how strongly a land is laid down, by day and by night. */
const LOOKS = {
  mordant: { lay: 'engraved', day: ['#8C3A1E', '#2F5673', '#4B6B3C', '#8A6A1F', '#6B3F63', '#3F7570', '#9A5A2E'], night: ['#E9A36B', '#8FB0D0', '#A8BF7E', '#DCC27A', '#C99BC0', '#86BDB6', '#D98A6A'], land: [0.5, 0.42] },
  zwischenraum: { lay: 'light', day: ['#E4D3AE', '#9FC6D6', '#E5836B', '#C2B8D4', '#B7CFA0', '#E0CB92', '#A9B6C9'], night: ['#E4D3AE', '#9FC6D6', '#E5836B', '#C2B8D4', '#B7CFA0', '#E0CB92', '#A9B6C9'], land: [0.4, 0.4] },
  proof: { lay: 'screen', day: ['#2B3BD9', '#C2410C', '#0B7A68', '#8A6A00', '#A3277A', '#3B7CA8', '#5C7A1E'], night: ['#8C9AFF', '#F2C94C', '#5FD0E6', '#FF9AA8', '#B7DB6B', '#E8B487', '#9BE3C3'], land: [0.62, 0.6] },
  habitus: { lay: 'stone', day: ['#A8102F', '#1E4C8F', '#5E6B22', '#8B5A12', '#4C3C7A', '#2B6E66', '#7A3B2A'], night: ['#FF6A84', '#8FB0FF', '#C6CF7A', '#E8BE77', '#BBA8EE', '#7FCBBE', '#EBA08A'], land: [0.5, 0.42] },
  engine: { lay: 'paper', day: ['#B9472F', '#3F6C9C', '#6E8B45', '#C79A3A', '#8A5E8E', '#4E8F8A', '#B0703F'], night: ['#E8806A', '#86ADE2', '#A9C57C', '#D8B75E', '#C09BC6', '#7DBDB6', '#D79A6C'], land: [0.62, 0.5] },
  legenda: { lay: 'chart', day: ['#2438C8', '#B3245F', '#077052', '#A64607', '#6A3FB0', '#1F7F9C', '#8A7A12'], night: ['#93A1FF', '#FF85B4', '#56D6A9', '#FFB061', '#C79BFF', '#6CCBE6', '#E2D06A'], land: [0.3, 0.3] },
  glossa: { lay: 'chart', day: ['#A5321B', '#1D4B8F', '#1F6B49', '#7A5A0C', '#6C3A78', '#2F7580', '#8C4A2A'], night: ['#EF8068', '#93B6F5', '#76D3AA', '#E5BF63', '#CFA0DC', '#83CBD6', '#E2A27C'], land: [0.24, 0.24] },
  fairsheet: { lay: 'chart', day: ['#2A6C86', '#B0713A', '#5C7F4F', '#A3417A', '#7A6A2A', '#4F6FA8', '#8A5648'], night: ['#6FB8D2', '#E0A66C', '#9BC08B', '#E08BB6', '#CFC072', '#93ADE0', '#D29A8B'], land: [0.42, 0.36] },
  selvedge: { lay: 'cloth', day: ['#AD174E', '#214AC1', '#096554', '#C46F00', '#7737A7', '#23808F', '#7C6A1C'], night: ['#FF85AA', '#A1BBFF', '#69DAB8', '#F2B04A', '#DCABFF', '#7BD3E2', '#D9CB79'], land: [0.5, 0.42] },
  tacet: { lay: 'chart', day: ['#B32A12', '#2443CF', '#00745C', '#8A5E00', '#7A2E8E', '#2C7C93', '#57614A'], night: ['#FF7E5C', '#8BA6FF', '#4FD3A5', '#F3C255', '#D69BEA', '#77CBE0', '#B9C49F'], land: [0.24, 0.26] },
  lucubration: { lay: 'light', day: ['#7C3D10', '#2C4360', '#1B5A44', '#6B5A12', '#5A3C78', '#28666F', '#8A3B3B'], night: ['#F0B468', '#A9C3E6', '#A6D3B4', '#E9D28C', '#CDBDF0', '#93D0D2', '#EFA48E'], land: [0.34, 0.5] },
};
const PLAIN = { lay: 'chart', day: ['#8C3A1E', '#2F5673', '#4B6B3C', '#8A6A1F', '#6B3F63', '#3F7570', '#9A5A2E'], night: ['#E9A36B', '#8FB0D0', '#A8BF7E', '#DCC27A', '#C99BC0', '#86BDB6', '#D98A6A'], land: [0.34, 0.34] };

const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
/** Any colour the page knows, as three numbers from 0 to 1. */
export function rgb(colour) {
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = colour;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a ? [r / 255, g / 255, b / 255] : [0, 0, 0];
}
function rgbOpaque(colour) {
  if (!colour) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = 'rgba(0,0,0,0)';
  probe.fillStyle = colour;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a >= 250 ? [r / 255, g / 255, b / 255] : null;
}
export const hex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const bright = c => 0.2126 * c[0] ** 2.2 + 0.7152 * c[1] ** 2.2 + 0.0722 * c[2] ** 2.2;
const contrast = (a, b) => {
  const la = bright(a), lb = bright(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Derive the seven land hues from the theme's own live inks first, then its companion palette. */
function themeHues(token, ground, ink, fallback) {
  const out = [];
  const accept = c => {
    if (!c) return;
    let col = c;
    if (contrast(col, ground) < 2.2) col = mix(col, ink, 0.36);
    if (out.some(o => dist(o, col) < 0.14)) return;
    out.push(col);
  };
  for (const name of ['--accent', '--p-claude', '--p-codex', '--p-antigravity', '--p-correspondent', '--p-you']) {
    const raw = token(name, '');
    if (raw) accept(rgbOpaque(raw));
  }
  for (const raw of fallback) {
    if (out.length >= 7) break;
    accept(rgb(raw));
  }
  for (const raw of fallback) {
    if (out.length >= 7) break;
    out.push(rgb(raw));
  }
  return out.slice(0, 7);
}

/** The theme the app wears now, read from the page this one stands in. */
export function readDress() {
  let page = document.documentElement;
  let body = document.body;
  try {
    if (window.parent !== window && window.parent.document.documentElement.dataset.theme) {
      page = window.parent.document.documentElement;
      body = window.parent.document.body;
    }
  } catch { /* it stands alone */ }
  const q = new URLSearchParams(location.search),
    theme = page.dataset.theme || q.get('theme') || 'mordant',
    view = page.ownerDocument.defaultView,
    said = view.getComputedStyle(page),
    token = (name, or) => said.getPropertyValue(name).trim() || or;
  const bodyBg = body ? rgbOpaque(view.getComputedStyle(body).backgroundColor) : null;
  const ground = bodyBg || rgb(token('--ground', '#F3EDDD')),
    ink = rgb(token('--ground-ink', token('--ink', '#24201C'))),
    night = bright(ground) < 0.2,
    look = LOOKS[theme] || PLAIN,
    hues = themeHues(token, ground, ink, look[night ? 'night' : 'day']);
  return {
    theme, night, ground, ink,
    soft: rgb(token('--ground-soft', token('--ink-soft', '#6e5e4c'))),
    accent: rgb(token('--accent', '#A93E19')),
    hues,
    lay: LAY[look.lay],
    land: look.land[night ? 1 : 0],
    fine: ['legenda', 'habitus', 'tacet'].includes(theme), // titles in letters with hairlines
    faces: { land: token('--f-display', 'serif'), note: token('--f-you', 'serif'), book: token('--f-text', 'serif'), label: token('--f-label', 'serif') },
    sheets: page === document.documentElement ? [] : [...page.ownerDocument.querySelectorAll('link[rel=stylesheet][href*="fonts"]')].map(l => l.href),
    key: theme + (night ? ':night' : ':day'),
  };
}
