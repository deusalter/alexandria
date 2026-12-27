// A folder of notes hangs beside its list as prints on the cloth: one for each note, in the order of the list, larger the
// longer it is and paler the later you wrote in it. A red thread runs from pin to pin where one of them links to another.
// The note you point at, or have the keyboard on, is marked. Nothing here can be pressed: the list is the way in.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';

const PART = 500, DAY = 864e5, HOLD = 0.72; // as many as the server gives at once; how wide a print is for its height
const pathOf = (row) => { const m = /#human-memory\/n\/([^?]+)/.exec(row.getAttribute('href') || ''); return m && m[1].split('/').map(decodeURIComponent).join('/'); };
const mix = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t));

/** Where the prints hang in a room of w by h: rows from left to right, as large as they all have room for. sizes: 0 to 1. */
export function hang(sizes, w, h, u) {
  const lay = (full) => {
    const gap = Math.max(3 * u, full * 0.17), rows = []; let row = null, y = 0;
    sizes.forEach((s, i) => { const wide = full * s; if (!row || row.x + wide > w + 0.5) rows.push(row = { x: 0, all: [] }); row.all.push({ i, x: row.x, w: wide, h: wide / HOLD }); row.x += wide + gap; });
    const out = [];
    for (const r of rows) { const high = Math.max(...r.all.map((p) => p.h)); for (const p of r.all) out[p.i] = { x: p.x, y: y + (high - p.h) * 0.35, w: p.w, h: p.h }; y += high + gap; }
    return { out, high: y - gap };
  };
  let low = 1, top = Math.min(w, 132 * u); if (lay(top).high <= h) return lay(top).out;
  for (let k = 0; k < 18; k++) { const at = (low + top) / 2; if (lay(at).high <= h) low = at; else top = at; }
  return lay(low).out;
}

const SIGNS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, NO_GAPS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
/** How long some words are, in letters: a sign of Chinese, Japanese or Korean says as much as three. */
const letters = (text) => [...text].length + 2 * (text.match(SIGNS)?.length || 0);
const bytes = (text) => new TextEncoder().encode(text).length;
/** How long a note is, in letters. The archive counts what stands between spaces, which says nothing where words are written without them. There it is estimated: its first paragraph, and as much more as its file is larger than that, its title and its properties. */
function length({ title = '', opening = '', words = 0, size = 0, hasFrontMatter } = {}) {
  const signs = opening.replace(/\s/g, ''), begun = letters(opening); if (!signs || (signs.match(NO_GAPS)?.length || 0) < [...signs].length * 0.3) return words * 6;
  return begun + Math.max(0, size - bytes(opening) - bytes(title) - (hasFrontMatter ? 160 : 8)) * begun / bytes(opening);
}

/** What the prints are made of: the notes of the list, how long they are, and when you wrote in them. */
async function known(folder, paths) {
  const parts = await Promise.all(Array.from({ length: Math.ceil(paths.length / PART) }, (_, i) => api('GET', '/api/notes/list?' + new URLSearchParams({ folder, recursive: false, sort: 'updated', limit: PART, offset: i * PART }))));
  const by = new Map(parts.flatMap((p) => p.notes).map((n) => [n.path, n])); return paths.map((path) => ({ path, title: by.get(path)?.title || '', opening: by.get(path)?.opening || '', long: length(by.get(path)), at: by.get(path)?.mtimeMs || 0 }));
}
/** What links to what among them, each pair once. */
async function linked(paths) {
  const here = new Set(paths), pairs = new Map(), { rows } = await api('GET', '/api/notes/rows');
  for (const r of rows) if (here.has(r.path)) for (const l of r.links) if (l !== r.path && here.has(l)) { const pair = [r.path, l].sort(); pairs.set(pair.join('\n'), pair); }
  return [...pairs.values()];
}

/** A note as its page looks from there: its title, the very words it begins with, and as many lines more as it has. What finds no room goes on under the edge. */
function written(n, x, y, wide, high, u, ink) {
  const sign = Math.max(0.55 * u, Math.min(1.75 * u, wide / 38)), pitch = sign * 2.7, foot = y + high, words = n.opening.split(/\s+/).filter(Boolean); let at = 0, d = '', top = y + pitch * 2.2;
  // So many letters, over as many lines as they need; false when the foot of the print is reached.
  const run = (long) => { for (let w = long * sign; w > 0.05;) { if (at > wide - sign) { at = 0; top += pitch; } if (top > foot) return false; const part = Math.min(w, wide - at); d += `M${(x + at).toFixed(1)} ${top.toFixed(1)}h${part.toFixed(1)}`; at += part; w -= part; } return true; };
  const word = (text) => { const long = letters(text); if (at && at + long * sign > wide && long * sign < wide) at = wide; const room = run(long); at += sign; return room; };
  if (words.every(word)) run(n.long - letters(n.opening)); // of the rest is known how much it is
  const line = (more) => kit.shape('path', { stroke: ink, fill: 'none', ...more });
  return [line({ d: `M${x.toFixed(1)} ${y.toFixed(1)}h${Math.min(wide, [...n.title].length * sign * 1.5).toFixed(1)}`, 'stroke-width': sign * 1.9 }), ...(d ? [line({ class: 'z-lines', d, 'stroke-width': sign * 0.8, opacity: 0.72 })] : [])];
}

function draw(art, notes, pairs, w, h, u) {
  const nth = new Map(notes.map((n, i) => [n.path, i])), ties = pairs.map((p) => p.map((x) => nth.get(x))).filter((t) => t.every((i) => i != null));
  const night = kit.state.light === 'night', most = Math.max(1, ...notes.map((n) => n.long)), { shape } = kit, svg = shape('svg', { width: w, height: h });
  const pin = 4.2 * u, at = hang(notes.map((n) => 0.4 + 0.6 * Math.sqrt(n.long / most)), w, h - pin, u), hole = (p) => [p.x + p.w / 2, pin + p.y + Math.min(pin * 1.3, p.h * 0.12)];
  const wires = shape('g', { class: 'z-ties', style: `--thin: ${Math.max(0.2, Math.min(1, 30 / Math.max(1, ties.length))).toFixed(2)}` }); // many threads are thin ones
  notes.forEach((n, i) => {
    const p = at[i], y = pin + p.y, rim = Math.max(0.8, p.w * 0.05), old = n.at ? Math.min(1, Math.log1p(Math.max(0, Date.now() - n.at) / DAY / 10) / Math.log1p(110)) : 1; // three years make it as dark as it gets
    const paper = mix(night ? [150, 143, 128] : [240, 233, 217], night ? [84, 78, 68] : [158, 146, 122], old), g = shape('g', { class: 'z-print' }); g.dataset.path = n.path;
    g.append(shape('rect', { x: p.x + rim * 0.5, y: y + rim, width: p.w, height: p.h, fill: '#000', opacity: 0.55 }), shape('rect', { class: 'z-paper', x: p.x, y, width: p.w, height: p.h, fill: `rgb(${paper})` }), shape('rect', { x: p.x + rim, y: y + rim, width: p.w - 2 * rim, height: p.h - 2 * rim, fill: `rgb(${mix(paper, [20, 19, 17], 0.16)})` }));
    if (p.w > 12) g.append(...written(n, p.x + rim * 2.6, y + p.h * 0.15, p.w - rim * 5.2, p.h * 0.85 - rim * 2.6, u, `rgb(${mix(paper, [20, 19, 17], 0.7)})`));
    svg.append(g);
  });
  for (const [a, b] of ties) {
    const [x, y] = hole(at[a]), [X, Y] = hole(at[b]), sag = Math.hypot(X - x, Y - y) * 0.09, t = shape('path', { class: 'z-tie', d: `M${x.toFixed(1)} ${y.toFixed(1)}Q${((x + X) / 2).toFixed(1)} ${((y + Y) / 2 + sag).toFixed(1)} ${X.toFixed(1)} ${Y.toFixed(1)}` });
    t.dataset.of = a + ' ' + b; wires.append(t);
  }
  svg.append(wires);
  const pins = shape('g', { class: 'z-pins' }); for (const p of at) { const [x, y] = hole(p), r = Math.min(pin, p.w * 0.07); pins.append(shape('circle', { cx: x, cy: y, r }), shape('circle', { class: 'shine', cx: x - r * 0.3, cy: y - r * 0.3, r: r * 0.36 })); } svg.append(pins);
  const mark = shape('path', { class: 'z-mark' }); svg.append(mark); art.replaceChildren(svg);
  return (path) => {
    const i = notes.findIndex((n) => n.path === path), p = at[i], o = 4 * u; art.classList.toggle('has-one', i >= 0); mark.setAttribute('d', i < 0 ? '' : `M${p.x - o} ${pin + p.y - o * 0.5}L${p.x + p.w + o * 1.6} ${pin + p.y - o}M${p.x + p.w + o} ${pin + p.y - o * 2}L${p.x + p.w + o * 0.5} ${pin + p.y + p.h + o * 1.4}M${p.x + p.w + o * 1.8} ${pin + p.y + p.h + o * 0.6}L${p.x - o * 1.4} ${pin + p.y + p.h + o}M${p.x - o} ${pin + p.y + p.h + o * 2}L${p.x - o * 0.7} ${pin + p.y - o * 1.6}`);
    for (const t of wires.children) t.classList.toggle('on', i >= 0 && t.dataset.of.split(' ').includes(String(i)));
  };
}

/** Hangs the folder that is open beside its list, and again when the list, or the room for it, is another. */
export function wall(page, folder) {
  const leaf = page.querySelector('.nt-leaf'), side = page.querySelector('.nt-side'), art = kit.h('div', { class: 'z-wall', 'aria-hidden': 'true' }); if (!leaf || !side) return;
  let got = null, pairs = [], of = '', drawn = '', mark = () => {};
  const rows = () => [...leaf.querySelectorAll('a.fp-row')], here = () => leaf.querySelector('a.fp-row:is(:hover, :focus-visible)');
  const point = () => { const row = here(); mark(row ? pathOf(row) : null); };
  const show = () => {
    const w = side.clientWidth, h = side.clientHeight - parseFloat(getComputedStyle(art).top || 0) - 28 * kit.scale, key = of + w + ' ' + h; if (!got || !w || h < 80 || key === drawn) return;
    drawn = key; mark = draw(art, got, pairs, w, h, kit.scale); point();
  };
  const look = async () => {
    const paths = rows().map(pathOf).filter(Boolean), name = paths.join('\n'); if (paths.length < 2 || page.querySelector('.fp.cs')) { of = ''; got = null; drawn = ''; art.replaceChildren(); return; } // portraits hang there by themselves
    of = name; const now = await known(folder, paths).catch(() => null); if (of !== name || !now || !art.isConnected) return;
    got = now; drawn = ''; show(); // the threads there were stay until the new ones come, and the prints wait for neither
    const ties = await linked(paths).catch(() => []); if (of === name && art.isConnected && ties.join('\n') !== pairs.join('\n')) { pairs = ties; drawn = ''; show(); }
  };
  side.append(art); new ResizeObserver(show).observe(side); new MutationObserver(look).observe(leaf, { childList: true, subtree: true });
  for (const e of ['pointerover', 'pointerout', 'focusin', 'focusout']) leaf.addEventListener(e, () => requestAnimationFrame(point));
  look();
}
