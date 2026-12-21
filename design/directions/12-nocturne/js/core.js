// Lucubration — shared helpers: DOM, the grammar of light (seals), afterglow colour, rich text.
export const A = window.ALEXANDRIA;
export const TODAY = A.meta.today; // 2026-12-14

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'glow') { e.dataset.glow = v; e.style.color = afterglow(v); }
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const md = s => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
export const fmt = iso => A.formatDate(iso);
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export const AGENTS = {
  claude: { name: 'Claude Code', handle: '@claude', light: 'reflected', cls: 'claude', key: 'c' },
  codex: { name: 'Codex', handle: '@codex', light: 'transmitted', cls: 'codex', key: 'x' },
  antigravity: { name: 'Antigravity', handle: '@antigravity', light: 'phosphorescent', cls: 'anti', key: 'a' },
};
export const voiceClass = p => ({ book: 'v-book', human: 'v-ines', claude: 'v-claude', codex: 'v-codex', antigravity: 'v-anti', correspondent: 'v-corr' }[p] || 'v-book');

/* ---------- seals: the greyscale-safe marks of each kind of light ---------- */
// Claude: moon phase (lit fraction = confidence). Codex: five spectral lines in a slit.
// Antigravity: nine phosphor grains. Ines: a flame. Correspondent: a hollow flame.
export function seal(who, conf = 1, size = 14, extra = '') {
  const s = size, r = s / 2 - 1, c = s / 2;
  let body = '';
  if (who === 'claude') {
    const f = clamp(conf, 0, 1), rx = Math.abs(2 * f - 1) * r, sweep = f > .5 ? 1 : 0;
    body = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="currentColor" stroke-opacity=".38" stroke-width="1"/>` +
      (f > .01 ? `<path d="M${c} ${c - r} A${r} ${r} 0 0 1 ${c} ${c + r} A${rx} ${r} 0 0 ${sweep} ${c} ${c - r}Z" fill="currentColor"/>` : '');
  } else if (who === 'codex') {
    const n = Math.round(clamp(conf, 0, 1) * 5);
    body = `<rect x="1" y="${c - r * .78}" width="${s - 2}" height="${r * 1.56}" fill="none" stroke="currentColor" stroke-opacity=".38" stroke-width="1"/>`;
    for (let i = 0; i < 5; i++) { const x = 2.6 + i * (s - 5.2) / 4; body += `<line x1="${x}" x2="${x}" y1="${c - r * .55}" y2="${c + r * .55}" stroke="currentColor" stroke-width="1.3" stroke-opacity="${i < n ? 1 : .22}"/>`; }
  } else if (who === 'antigravity') {
    const n = Math.round(clamp(conf, 0, 1) * 9), pts = [[0, 0], [-1, -.6], [1, -.5], [-.4, .9], [.6, .8], [-1.1, .5], [.1, -1.1], [1.15, .35], [-.55, -1.05]];
    pts.forEach(([x, y], i) => body += `<circle cx="${c + x * r * .72}" cy="${c + y * r * .72}" r="${s / 13}" fill="currentColor" fill-opacity="${i < n ? 1 : .22}"/>`);
  } else if (who === 'human' || who === 'ines' || who === 'correspondent') {
    const hol = who === 'correspondent';
    body = `<path d="M${c} ${c - r} C${c + r * .2} ${c - r * .35} ${c + r * .78} ${c - r * .05} ${c + r * .7} ${c + r * .38} C${c + r * .62} ${c + r * .82} ${c + r * .3} ${c + r} ${c} ${c + r} C${c - r * .3} ${c + r} ${c - r * .62} ${c + r * .82} ${c - r * .7} ${c + r * .38} C${c - r * .78} ${c - r * .05} ${c - r * .2} ${c - r * .35} ${c} ${c - r}Z" ${hol ? 'fill="none" stroke="currentColor" stroke-width="1.1"' : 'fill="currentColor"'}/>`;
  } else if (who === 'book') {
    body = `<rect x="${c - r * .6}" y="${c - r * .6}" width="${r * 1.2}" height="${r * 1.2}" fill="none" stroke="currentColor" stroke-width="1" stroke-opacity=".7"/>`;
  }
  return `<svg class="seal seal-${who} ${extra}" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" aria-hidden="true">${body}</svg>`;
}
export const sealEl = (...a) => { const t = document.createElement('template'); t.innerHTML = seal(...a); return t.content.firstChild; };

/* ---------- afterglow: blackbody colour by age ---------- */
function kelvin(k) { // Tanner Helland's fit
  const t = k / 100; let r, g, b;
  r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map(v => clamp(v, 0, 255));
}
const yearsAgo = iso => (Date.parse(TODAY) - Date.parse(iso)) / 3.15576e10;
export function tempOf(iso) { return 4200 - clamp(yearsAgo(iso) / 16, 0, 1) * 2900; }
export function afterglow(iso, day = document.body.classList.contains('day')) {
  const y = clamp(yearsAgo(iso) / 16, 0, 1);
  let [r, g, b] = kelvin(tempOf(iso));
  if (day) { const k = .42 - y * .06; return `rgb(${r * k | 0},${g * k | 0},${b * k | 0})`; } // embers read as burnt ink by day
  const k = .92 - y * .22;
  return `rgb(${r * k | 0},${g * k | 0},${b * k | 0})`;
}

/* ---------- rich text: em ranges + marked spans ---------- */
// marks: [{start,end,cls,attrs}]  em: [[s,e],...]
export function rich(text, em = [], marks = []) {
  const cuts = new Set([0, text.length]);
  em.forEach(([s, e]) => { cuts.add(s); cuts.add(e); });
  marks.forEach(m => { cuts.add(m.start); cuts.add(m.end); });
  const pts = [...cuts].filter(x => x >= 0 && x <= text.length).sort((a, b) => a - b);
  let out = '';
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]; if (a === b) continue;
    let seg = esc(text.slice(a, b));
    if (em.some(([s, e]) => a >= s && b <= e)) seg = `<em>${seg}</em>`;
    for (const m of marks) if (a >= m.start && b <= m.end) {
      const at = Object.entries(m.attrs || {}).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
      seg = `<span class="${m.cls}"${at}>${seg}</span>`;
    }
    out += seg;
  }
  return out;
}

export function wordsIn(s) { return (s.match(/[\p{L}’'-]+/gu) || []).length; }

/* simple global bus */
const subs = {};
export const bus = { on(n, f) { (subs[n] ||= []).push(f); }, emit(n, d) { (subs[n] || []).forEach(f => f(d)); } };
