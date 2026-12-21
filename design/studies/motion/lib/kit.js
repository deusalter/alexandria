// kit.js — small DOM, colour, text and time helpers shared by the studies.

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const inv = (a, b, x) => clamp((x - a) / (b - a));

export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function el(parent, tag = 'div', cls = '', text = null, style = null) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (style) Object.assign(e.style, style);
  if (parent) parent.appendChild(e);
  return e;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function svg(parent, tag = 'svg', attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

// light Markdown: *italic* only (the corpus convention). Escapes HTML.
export function md(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\*([^*]+)\*/g, '<em>$1</em>');
}
export const plain = (s) => String(s).replace(/\*/g, '');

// Wrap every character (or word) of an element's text in spans. Keeps <em> structure.
export function split(root, mode = 'char', cls = 'g') {
  const out = [];
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) {
        const frag = document.createDocumentFragment();
        const parts = mode === 'word' ? child.textContent.split(/(\s+)/) : [...child.textContent];
        for (const p of parts) {
          if (!p) continue;
          if (mode === 'word' && /^\s+$/.test(p)) { frag.appendChild(document.createTextNode(p)); continue; }
          const s = document.createElement('span'); s.className = cls; s.textContent = p; frag.appendChild(s); out.push(s);
        }
        node.replaceChild(frag, child);
      } else if (child.nodeType === 1) walk(child);
    }
  };
  walk(root);
  return out;
}

// Rect of an element in stage coordinates (the stage is a 1600×1000 box scaled to fit).
export function rectIn(e, stage) {
  const s = stage.getBoundingClientRect(); const k = s.width / stage.offsetWidth || 1;
  const r = e.getBoundingClientRect();
  return { x: (r.left - s.left) / k, y: (r.top - s.top) / k, w: r.width / k, h: r.height / k, cx: (r.left - s.left + r.width / 2) / k, cy: (r.top - s.top + r.height / 2) / k };
}

// Colours: '#rrggbb' mix.
const hex = (c) => { c = c.replace('#', ''); if (c.length === 3) c = [...c].map((x) => x + x).join(''); return [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)); };
export function mix(a, b, t) {
  const A = hex(a), B = hex(b);
  return '#' + A.map((v, i) => Math.round(lerp(v, B[i], clamp(t))).toString(16).padStart(2, '0')).join('');
}
export function rgba(c, a) { const [r, g, b] = hex(c); return `rgba(${r},${g},${b},${a})`; }

// Quadratic bezier point
export function qpt(x0, y0, cx, cy, x1, y1, t) {
  const u = 1 - t; return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
}

// Set transform + opacity cheaply
export function put(e, x, y, s = 1, o = null, extra = '') {
  e.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)${s !== 1 ? ` scale(${s.toFixed(4)})` : ''}${extra}`;
  if (o != null) e.style.opacity = o.toFixed(3);
}
export function op(e, o) { const v = clamp(o).toFixed(3); if (e._o !== v) { e.style.opacity = v; e._o = v; } }

// Draw a path progressively (pathLength normalised to 1 on the element).
export function drawPath(p, k) { p.style.strokeDasharray = '1 1'; p.style.strokeDashoffset = String(1 - clamp(k)); }

// Wait for the faces a study uses; never measure text before this.
export async function fonts(list) {
  await Promise.all(list.map((f) => document.fonts.load(f).catch(() => null)));
  await document.fonts.ready;
}

// The provenance inks. One per voice, consistent across every study so the language is learnable.
export const INK = {
  paper: '#efe8da', paper2: '#e6dece', ink: '#2a2621', ink2: '#5c554b', faint: '#a79f90',
  night: '#121110', night2: '#1b1a17', nink: '#d8d0c1', nink2: '#8f887b',
  book: '#2a2621',
  human: '#9a3b1f', humanN: '#e0906c',      // Ines: iron-gall red-brown
  claude: '#a5671a', claudeN: '#dba45a',    // Claude: ochre
  codex: '#2b4c84', codexN: '#93b3e6',      // Codex: blue-black
  antigravity: '#2c7564', antigravityN: '#73c4ab', // Antigravity: verdigris
};
export const FACE = {
  book: '"Literata", serif',
  human: '"Alegreya", serif',
  claude: '"Source Serif 4", serif',
  codex: '"IBM Plex Mono", monospace',
  antigravity: '"Bricolage Grotesque", sans-serif',
  label: '"EB Garamond", serif',
  mono: '"Departure Mono", monospace',
  display: '"Instrument Serif", serif',
};
