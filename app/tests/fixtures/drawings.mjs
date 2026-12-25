// Excalidraw drawings as Obsidian's plugin keeps them. All of it is made up. writeDrawings(dir) writes the files.
import fs from 'node:fs';
import path from 'node:path';
import { png } from './vault-of-everything.mjs';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
/** Pressed together as lz-string does it, in base64. */
export function pressed(s) {
  const bits = [], put = (v, n) => { for (let i = 0; i < n; i++) bits.push((v >> i) & 1); };
  const known = new Map(), fresh = new Set();
  let size = 2, room = 2, w = '';
  const grow = () => { if (--room === 0) room = 2 ** size++; };
  const say = (w) => {
    if (fresh.delete(w)) { const c = w.charCodeAt(0), wide = c > 255; put(wide ? 1 : 0, size); put(c, wide ? 16 : 8); grow(); }
    else put(known.get(w), size);
    grow();
  };
  for (const c of s) for (const x of c.split('')) {
    if (!known.has(x)) { known.set(x, known.size + 3); fresh.add(x); }
    if (known.has(w + x)) { w += x; continue; }
    say(w); known.set(w + x, known.size + 3); w = x;
  }
  if (w) say(w);
  put(2, size);
  while (bits.length % 6) bits.push(0);
  let out = '';
  for (let i = 0; i < bits.length; i += 6) out += LETTERS[parseInt(bits.slice(i, i + 6).join(''), 2)];
  return out + '='.repeat((4 - (out.length % 4)) % 4);
}

let seed = 7;
const it = (id, type, x, y, width, height, more = {}) => ({
  id, type, x, y, width, height, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: (seed = (seed * 48271) % 2147483647), isDeleted: false, boundElements: [], link: null, locked: false, ...more,
});
/** Words, by themselves or in a shape. */
const say = (id, x, y, text, { size = 20, width, rows = text.split('\n').length, ...more } = {}) =>
  it(id, 'text', x, y, width ?? Math.max(...text.split('\n').map((r) => r.length)) * size * 0.5, rows * size * 1.25, { text, rawText: text, originalText: text, fontSize: size, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null, lineHeight: 1.25, ...more });
const inside = (id, box, text, more = {}) => {
  const size = more.size || 20, rows = text.split('\n').length, high = rows * size * 1.25, width = more.width ?? Math.max(...text.split('\n').map((r) => r.length)) * size * 0.5;
  box.boundElements.push({ id, type: 'text' });
  return say(id, box.x + (box.width - width) / 2, box.y + (box.height - high) / 2, text, { textAlign: 'center', verticalAlign: 'middle', containerId: box.id, width, ...more });
};
const line = (id, type, x, y, points, more = {}) => it(id, type, x, y, Math.max(...points.map((p) => p[0])) - Math.min(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1])) - Math.min(...points.map((p) => p[1])), { points, startArrowhead: null, endArrowhead: type === 'arrow' ? 'arrow' : null, ...more });

/** The island and what everybody there is looking for. */
function island() {
  const coast = Array.from({ length: 90 }, (_, i) => [i * 9 + Math.sin(i / 3) * 7, Math.sin(i / 9) * 46 + Math.sin(i / 2.3) * 5]);
  const mara = it('maraboxAAA', 'rectangle', 60, 120, 190, 92, { backgroundColor: '#ffec99', roundness: { type: 3 }, groupIds: ['peopleAAAA'] }),
    ledger = it('ledgerbox1', 'ellipse', 420, 96, 220, 130, { backgroundColor: '#a5d8ff', fillStyle: 'hachure' }),
    light = it('lightboxAA', 'diamond', 760, 80, 210, 160, { backgroundColor: '#ffc9c9', fillStyle: 'cross-hatch' }),
    keeper = it('keeperboxA', 'rectangle', 90, 330, 200, 84, { strokeColor: '#2f9e44', strokeStyle: 'dashed', roundness: { type: 3 } }),
    owes = line('owesarrow1', 'arrow', 254, 166, [[0, 0], [80, -26], [162, -8]], { roundness: { type: 2 } }),
    hides = line('hidesarrow', 'arrow', 642, 162, [[0, 0], [114, 0]], { strokeColor: '#e03131' });
  return [
    say('titletext1', 60, 30, 'What everybody wants', { size: 36, width: 340 }),
    mara, inside('maratextAA', mara, 'Mara\nwants [[The ledger|the ledger]]', { width: 168 }),
    ledger, inside('ledgertext', ledger, 'The ledger', { size: 28, width: 132 }),
    light, inside('lighttextA', light, 'The light', { width: 82 }),
    keeper, inside('keepertext', keeper, 'The keeper, who\nsays nothing', { strokeColor: '#2f9e44', width: 150 }),
    owes, inside('owestextAA', owes, 'steals', { size: 16, width: 42 }),
    hides, it('dotline111', 'line', 190, 330, 10, 116, { points: [[0, 0], [-10, -116]], strokeStyle: 'dotted', roundness: { type: 2 } }),
    line('elbowarrow', 'arrow', 292, 372, [[0, 0], [240, 0], [240, -142]], { elbowed: true, endArrowhead: 'triangle', strokeColor: '#1971c2' }),
    it('coastdraw1', 'freedraw', 60, 520, 815, 110, { points: coast, pressures: [], simulatePressure: true, strokeColor: '#1971c2' }),
    say('coasttext1', 420, 580, 'the north shore', { size: 20, fontFamily: 2, strokeColor: '#868e96', width: 140 }),
    it('picture111', 'image', 700, 330, 240, 150, { fileId: 'f1a2b3c4d5e6f70811223344', scale: [1, 1], status: 'saved' }),
    say('codetext11', 430, 420, 'tide = 6 h 12 min', { fontFamily: 3, size: 16, width: 163 }),
    it('deletedone', 'rectangle', -4000, -4000, 90, 90, { isDeleted: true }),
  ];
}

/** A drawing as the plugin writes it: words of yours, the words in it, the files it shows, and the drawing pressed together. */
export function asNote(elements, { before = '', files = {}, links = {}, ground = '#ffffff', plain = false, tags = '[excalidraw]' } = {}) {
  const text = JSON.stringify({ type: 'excalidraw', version: 2, source: 'https://github.com/zsviczian/obsidian-excalidraw-plugin', elements, appState: { theme: 'light', viewBackgroundColor: ground, gridSize: null }, files: {} }, null, plain ? '\t' : 0);
  const code = plain ? '```json\n' + text + '\n```' : '```compressed-json\n' + pressed(text).replace(/(.{256})/g, '$1\n\n') + '\n```';
  return `---\n\nexcalidraw-plugin: parsed\ntags: ${tags}\n\n---\n==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. For more info check in plugin settings under 'Saving'\n\n${before}\n\n# Excalidraw Data\n\n## Text Elements\n${elements.filter((e) => e.type === 'text' && !e.isDeleted).map((e) => `${e.rawText} ^${e.id}\n\n`).join('')}${Object.keys(links).length ? `## Element Links\n${Object.entries(links).map(([id, to]) => `${id}: ${to}\n\n`).join('')}` : ''}${Object.keys(files).length ? `## Embedded Files\n${Object.entries(files).map(([id, to]) => `${id}: ${to}\n\n`).join('')}` : ''}%%\n## Drawing\n${code}\n%%`;
}

export const DRAWINGS = () => ({
  'Drawings/What everybody wants.excalidraw.md': asNote(island(), { files: { f1a2b3c4d5e6f70811223344: '[[harbour.png]]' }, links: { ledgerbox1: '[[The ledger]]' } }),
  'Drawings/Rope.excalidraw.md': asNote([it('ropebox111', 'rectangle', 0, 0, 200, 80), say('ropetext11', 20, 26, 'Coiled to the left', { width: 160 })], { before: 'Rope is coiled with the sun. See [[The ledger]].', plain: true }),
  'Drawings/Old way.excalidraw': JSON.stringify({ type: 'excalidraw', version: 2, elements: [it('oldboxAAAA', 'ellipse', 0, 0, 260, 120, { backgroundColor: '#b2f2bb', fillStyle: 'zigzag' }), say('oldtextAAA', 70, 48, 'The old way in', { width: 124 })], appState: { viewBackgroundColor: '#fff9db' }, files: {} }),
  'Drawings/Torn.excalidraw.md': '---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n\n## Text Elements\nHalf of it ^tornAAAA\n\n%%\n## Drawing\n```compressed-json\nN4KAkARALgngDgUwgLgAQQQDwMYEMA2AlgCYBOu\n```\n%%',
  'The ledger.md': '# The ledger\n\nEverybody wants it, and nobody has read it.\n\n![[What everybody wants.excalidraw]]\n\nMara and hers alone:\n\n![[What everybody wants.excalidraw#^group=maraboxAAA|300]]\n',
});
export function writeDrawings(dir) {
  for (const [name, text] of Object.entries(DRAWINGS())) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  fs.writeFileSync(path.join(dir, 'harbour.png'), png(480, 300));
  return dir;
}
