// The trash: beside the list is the wall the prints were taken from. The cloth has faded in the light, and where a print
// hung it is as black as it was, with the hole of its pin: one such place for each thing in the trash, in the order of
// the list, a wide one for a folder. The longer ago it was taken down, the more the place has faded like the rest.
// Put back, it has no place here any more. Nothing here can be pressed.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';

const DAY = 864e5, HIGH = 1.36; // how high a place is for its width
/** How much of the black is left: all of it today, a sixth after a year and longer. */
export const left = (at) => (at ? 1 - 0.84 * Math.min(1, Math.log1p(Math.max(0, Date.now() - at) / DAY / 4) / Math.log1p(365 / 4)) : 0.16);

/** Where they were, in rows, as large as all of them have room for. wide: whether each is a folder. */
export function places(wide, w, h, u) {
  const lay = (one) => {
    const gap = Math.max(2 * u, one * 0.24), out = []; let x = 0, y = 0;
    for (const two of wide) { const long = Math.min(w, two ? one * 2 + gap : one); if (x && x + long > w + 0.5) { x = 0; y += one * HIGH + gap; } out.push({ x, y, w: long, h: one * HIGH }); x += long + gap; }
    return { out, high: y + one * HIGH };
  };
  let low = 1, top = Math.min(w, 96 * u); if (lay(top).high <= h) return lay(top).out;
  for (let k = 0; k < 18; k++) { const at = (low + top) / 2; if (lay(at).high <= h) low = at; else top = at; }
  return lay(low).out;
}

function draw(art, things, w, h, edge, u) {
  const { shape } = kit, svg = shape('svg', { width: w, height: h }), thread = Math.max(2, Math.round(3 * u)), side = 24 * u; // it goes on to the edge of the window, and the places keep as clear of that as the page does
  const weave = shape('pattern', { id: 'z-weave', width: thread * 2, height: thread * 2, patternUnits: 'userSpaceOnUse' }); weave.append(shape('rect', { class: 'z-cloth', width: thread * 2, height: thread * 2 }), shape('path', { class: 'z-weft', d: `M0 ${thread / 2}H${thread}M${thread} ${thread * 1.5}H${thread * 2}` }), shape('path', { class: 'z-warp', d: `M${thread * 1.5} 0V${thread}M${thread / 2} ${thread}V${thread * 2}` }));
  const defs = shape('defs'); defs.append(weave); svg.append(defs, shape('rect', { width: w, height: h, fill: 'url(#z-weave)' }));
  const at = places(things.map((t) => t.isDir), w - side - edge, h - 2 * side, u);
  things.forEach((t, i) => {
    const p = at[i], black = left(t.at).toFixed(3), g = shape('g', { class: 'z-bare-place' }), box = { x: side + p.x, y: side + p.y, width: p.w, height: p.h }, r = Math.max(0.7, Math.min(1.7 * u, p.w * 0.03)), hole = Math.min(9 * u, p.h * 0.09); p.box = box; g.dataset.id = t.id; g.dataset.left = black;
    g.append(shape('rect', { ...box, class: 'z-black', opacity: black }), shape('path', { class: 'z-dust', d: `M${box.x} ${box.y + p.h}h${p.w}`, opacity: black })); // dust lay along its lower edge
    for (const x of t.isDir ? [hole, p.w - hole] : [p.w / 2]) g.append(shape('circle', { class: 'z-hole', cx: box.x + x, cy: box.y + hole, r }));
    svg.append(g);
  });
  const mark = shape('path', { class: 'z-crop' }); svg.append(mark); art.replaceChildren(svg);
  return (i) => {
    const b = at[i]?.box, o = 5 * u, a = b && Math.min(b.width, b.height) * 0.28; // red at its corners, as a picture is marked for its place
    mark.setAttribute('d', !b ? '' : [[b.x - o, b.y - o, 1, 1], [b.x + b.width + o, b.y - o, -1, 1], [b.x + b.width + o, b.y + b.height + o, -1, -1], [b.x - o, b.y + b.height + o, 1, -1]].map(([x, y, over, down]) => `M${x + over * a} ${y}H${x}V${y + down * a}`).join(''));
  };
}

const seen = new WeakSet(); // the room may be drawn again around a page that stays
/** Shows the wall beside the list of the trash that is open. */
export function bare(page) {
  const leaf = page.querySelector('.nt-leaf'), side = page.querySelector('.nt-side'); if (!leaf || !side || seen.has(page)) return; seen.add(page);
  const art = kit.h('div', { class: 'z-bare', 'aria-hidden': 'true' }); let things = null, drawn = '', mark = () => {};
  const rows = () => [...leaf.querySelectorAll('.tr-row')], point = () => mark(rows().findIndex((r) => r.matches(':hover') || r.querySelector(':focus-visible')));
  const show = () => { const w = side.clientWidth && art.clientWidth, h = art.clientHeight, key = w + ' ' + h; if (!things || !w || h < 80 || key === drawn) return; drawn = key; mark = draw(art, things, w, h, w - side.clientWidth, kit.scale); point(); };
  // Each row says what it is and where it was. When and whether it is a folder has to be asked for, and may be newer than the list: a place belongs to its own row, or there is no wall.
  const said = (r) => [r.querySelector('b')?.textContent, r.querySelector('.fp-in > span')?.textContent || ''].join('\n'), stem = (p) => p.split('/').pop().replace(/\.(md|markdown|txt)$/i, '');
  const look = async () => {
    const [notes, sheets] = await Promise.all(['notes', 'templates'].map((x) => api('GET', `/api/${x}/trash`).catch(() => ({ items: [] })))), found = new Map(), keep = (key, t) => found.set(key, [...(found.get(key) || []), t]);
    for (const t of notes.items) keep([t.title || stem(t.originalPath), t.originalPath.split('/').slice(0, -1).join(' › ')].join('\n'), { id: t.id, isDir: !!t.isDir, at: Date.parse(t.trashedAt) || +t.trashedAt || 0 });
    for (const t of sheets.items) keep([t.title || t.name, 'Templates'].join('\n'), { id: t.id, isDir: false, at: t.trashedAt });
    for (const of of found.values()) of.sort((a, b) => b.at - a.at);
    const all = rows().map((r) => found.get(said(r))?.shift()); if (!page.isConnected || !all.length || !all.every(Boolean)) return;
    things = all; side.append(art); new ResizeObserver(show).observe(side); show();
  };
  for (const e of ['pointerover', 'pointerout', 'focusin', 'focusout']) leaf.addEventListener(e, () => requestAnimationFrame(point));
  if (rows().length) look(); else { const wait = new MutationObserver(() => { if (rows().length) { wait.disconnect(); look(); } }); wait.observe(leaf, { childList: true }); }
}
