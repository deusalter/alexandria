// What the openings of the themes have in common (themes/*/opening.js). Loaded with the first of them.
import { h } from './dom.js';

/** Numbers that are the same every time for the same chapter. */
export const rng = (seed) => { let a = 7; for (const c of String(seed)) a = Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** A canvas over a part of the opening. What is drawn on it keeps the places ctx names. */
export function sheet(el, name, x, y, w, hi) {
  const c = h('canvas', { class: name, style: { left: x + 'px', top: y + 'px', width: w + 'px', height: hi + 'px' } }), g = paper(c, x, y, w, hi); el.append(c); return g;
}
/** The same, not shown: to be laid on another. */
export const spare = (x, y, w, hi) => paper(document.createElement('canvas'), x, y, w, hi);
function paper(c, x, y, w, hi) { const dpr = Math.min(2, devicePixelRatio || 1); c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(hi * dpr)); const g = c.getContext('2d', { willReadFrequently: true }); g.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr); g.textBaseline = 'alphabetic'; g.lineCap = 'round'; g.lineJoin = 'round'; return g; }
/** Lays one of them on another of the same size and place. */
export function lay(g, over, how = 'source-over') { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = how; g.drawImage(over.canvas, 0, 0); g.restore(); }

/** On a turned page nothing reaches past the words. What runs out to both sides fades there, instead of being cut off. */
export function fade(g, ctx, x, w, hi, by) {
  if (!ctx.turned) return; g.save(); g.globalCompositeOperation = 'destination-out';
  for (const [from, to] of [[x, x + by], [x + w, x + w - by]]) { const side = g.createLinearGradient(from, 0, to, 0); side.addColorStop(0, '#000'); side.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = side; g.fillRect(Math.min(from, to), 0, by, hi); }
  g.restore();
}

export const face = (ctx, px) => { const f = ctx.title.face; return `${f.fontStyle} ${f.fontWeight} ${px}px ${f.fontFamily}`; };
/** Sets the title where it stands, in its own letters. */
export function write(g, ctx, how = 'fillText', dx = 0, dy = 0) {
  const { lines, size, face: f } = ctx.title; for (const l of lines) { g.font = face(ctx, l.used); g.letterSpacing = (parseFloat(f.letterSpacing) * l.used / size || 0) + 'px'; g[how](l.text, l.x + dx, l.base + dy); }
}
/** How high its small letters are, and its capitals. */
export function heights(g, ctx, line) { g.font = face(ctx, line.used); return { x: g.measureText('x').actualBoundingBoxAscent, cap: g.measureText('H').actualBoundingBoxAscent }; }
