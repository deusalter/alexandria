// What you wrote on each day: the manuscript as an open book, a leaf for every page you wrote, in the order you wrote them.
// The arrows go from day to day and from month to month, Enter opens the manuscript as that day began.
import { calm, closeButton, registerOverlay } from '../js/overlay.js';
import { h } from '../reader/set.js';
import { around, bind, dayAt, held, leafAt } from './book.js';
import { api } from '../js/archive.js';
import { formatCitationText, getCachedSourcesIndex, loadSourcesIndex } from '../js/cite-plain.js';
import { pieces } from './inline.js';

const SVG = 'http://www.w3.org/2000/svg', s = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const BANDS = 48, STUB = .3, LID = 2.6, CAME = { pasted: 'pasted', quoted: 'quoted', suggested: 'suggested', restored: 'brought back' };
const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const OPEN_TAG = /^<(u|mark|i|em|b|strong|s|span)(?:\s[^<>\n]*)?>/i, CLOSE_TAG = /^<\/(u|mark|i|em|b|strong|s|span)\s*>/i;
const wrapWord = (kind, kids) => kind === 'both' ? h('strong', null, h('em', null, ...kids)) : kind === 'sc' ? h('span', { class: 'sc' }, ...kids) : h({ em: 'em', strong: 'strong', u: 'u', mark: 'mark', strike: 's' }[kind], null, ...kids);
// If an excerpt was cut mid-span, close any open inline tags or signs so no raw sign appears in Days.
function closeCut(text) {
  if (!text) return '';
  const ell = text.endsWith('…'); let s = ell ? text.slice(0, -1) : text;
  const stack = [];
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) { i += 2; continue; }
    if (ch === '<') {
      const cl = CLOSE_TAG.exec(s.slice(i));
      if (cl) {
        const tag = cl[1].toLowerCase(); let k = stack.length - 1;
        while (k >= 0 && stack[k].tag !== tag) k--;
        if (k >= 0) stack.length = k;
        i += cl[0].length; continue;
      }
      const op = OPEN_TAG.exec(s.slice(i));
      if (op) { stack.push({ tag: op[1].toLowerCase(), close: `</${op[1].toLowerCase()}>` }); i += op[0].length; continue; }
    }
    if ((ch === '=' || ch === '~') && s[i + 1] === ch && s[i + 2] !== ch) {
      const k = stack.findLastIndex((x) => x.sig === ch + ch);
      if (k >= 0) stack.length = k; else if (/\S/.test(s[i + 2] || '')) stack.push({ sig: ch + ch, close: ch + ch });
      i += 2; continue;
    }
    if (ch === '*') {
      let n = 1; while (s[i + n] === '*' && n < 3) n++;
      const sig = '*'.repeat(n), k = stack.findLastIndex((x) => x.sig === sig);
      if (k >= 0 && /\S/.test(s[i - 1] || '')) stack.length = k;
      else if (/\S/.test(s[i + n] || '')) stack.push({ sig, close: sig });
      i += n; continue;
    }
    i++;
  }
  while (stack.length) s += stack.pop().close;
  return ell ? s + '…' : s;
}
function renderDressed(text, open = true) {
  if (!text) return [];
  const out = [], signs = pieces(text, 0, [], { open }).sort((a, b) => a.from - b.from || b.to - a.to);
  let i = 0;
  for (const p of signs) {
    if (p.from < i) continue;
    if (p.kind === 'esc') { out.push(text.slice(i, p.from), text.slice(p.from + 1, p.to)); i = p.to; continue; }
    if (p.kind === 'note' || p.kind === 'ref') { out.push(text.slice(i, p.from)); i = p.to; continue; }
    if (p.kind === 'cite') { out.push(text.slice(i, p.from), formatCitationText(p.text)); i = p.to; continue; }
    if (!p.a && !p.b) continue;
    out.push(text.slice(i, p.from));
    const inner = renderDressed(text.slice(p.from + p.a, p.to - p.b), false);
    if (p.kind === 'link') out.push(...inner); else out.push(wrapWord(p.kind, inner));
    i = p.to;
  }
  if (i < text.length) out.push(text.slice(i));
  return out;
}
const dressNodes = (text) => renderDressed(closeCut(text), true);
const plainWords = (text) => {
  const flat = (nodes) => nodes.map((n) => typeof n === 'string' ? n : n.textContent || '').join('');
  return flat(dressNodes(text));
};

// o: { host, id, load(), foot(name, numbers) or foot() to give it back, num(n), scale(), open(day, chapter), onClose(from) }
export function makeDays(o) {
  let open = false, from = null, data = null, book = null, place = null, on = -1, moved = false, asked = 0, going = 0, spread = 1, colours = null, marks = [];
  const leaves = h('canvas', { class: 'days-leaves', 'aria-hidden': 'true' }), over = s('svg', { class: 'days-over', 'aria-hidden': 'true' }), words = h('p', { class: 'days-words', 'aria-hidden': 'true' }), said = h('p', { class: 'days-words days-said', 'aria-hidden': 'true' }), list = h('div', { class: 'days-list', role: 'listbox', tabindex: '0', 'aria-label': 'Days', 'aria-orientation': 'horizontal' });
  const closeBtn = closeButton(() => close(), { label: 'Close' });
  const el = calm(h('div', { class: 'desk-days', role: 'region', 'aria-label': 'What you wrote on each day', hidden: true }, leaves, over, words, said, list, closeBtn), { fadeOnly: true }); o.host.append(el);

  // ---- a day in words ----
  const long = (day) => new Date(day + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...((data.days[0].day.slice(0, 4) !== data.today.slice(0, 4)) && { year: 'numeric' }) });
  function told(d) {
    const out = [], put = (n, what) => { if (n) out.push(`${o.num(n)} ${what}`); };
    put(d.written, 'written'); put(d.untold?.added, 'added'); for (const k in CAME) put(d.came?.[k], CAME[k]); put(d.elsewhere, 'from elsewhere'); put(d.out + (d.untold?.out || 0), 'taken out'); return out;
  }

  // ---- drawing ----
  // A leaf runs all the way to the spine only where there is room for it: nearer the middle fewer do, as in a real book.
  function ink() {
    const css = getComputedStyle(el), get = (n) => css.getPropertyValue(n).trim(), pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), rgb = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data]; };
    const off = (a, b) => Math.hypot(...[0, 1, 2].map((i) => rgb(a)[i] - rgb(b)[i])), you = get('--ink-you') || get('--ink'), accent = get('--accent');
    return { you: off(you, accent) > 70 ? you : get('--ink'), cut: get('--ink'), came: get('--ink-soft') };     // the chosen day has a colour of its own
  }
  function draw() {
    if (!open) return; const W = el.clientWidth, H = el.clientHeight; if (!W || !H) return;
    const k = o.scale() * Math.min(1.25, Math.max(.8, Math.min(W / 1280, H / 740))), slim = W < 1000 * o.scale(), R = Math.max(90, Math.min(W * (slim ? .4 : .43) - 34 * k, H - 172 * k)); const css = getComputedStyle(el), own = (n) => Number(css.getPropertyValue(n)) || undefined; place = { x: W / 2, y: H - 92 * k, R, k, slim, under: W < 1200 * o.scale() || !!el.closest('.desk-host.only'), bend: own('--leaf-bend'), pen: own('--leaf-pen') || 1 };
    colours = ink(); el.style.setProperty('--k', k); over.setAttribute('viewBox', `0 0 ${W} ${H}`); words.style.top = place.y + 26 * k + 'px'; said.style.top = place.y + 56 * k + 'px'; el.classList.toggle('under', place.under); frame();
  }
  function frame() { paint(); edge(el.clientWidth); choose(on); }
  const turn = (a) => 90 + (a - 90) * spread;
  function paint() {
    const W = el.clientWidth, H = el.clientHeight, sharp = Math.min(3, devicePixelRatio || 1), g = leaves.getContext('2d'), { k } = place; if (leaves.width !== Math.round(W * sharp) || leaves.height !== Math.round(H * sharp)) { leaves.width = Math.round(W * sharp); leaves.height = Math.round(H * sharp); }
    g.setTransform(leaves.width / W, 0, 0, leaves.height / H, 0, 0); g.clearRect(0, 0, W, H); if (!book) return;
    const kinds = { before: { r: .985, w: .7, o: .5, room: 4.2, c: colours.came }, came: { r: .985, w: 1, o: .8, room: 3.4, c: colours.came, dash: [2 * k, 3 * k] }, hand: { r: .985, w: .7, o: .55, room: 3.2, c: colours.you }, first: { r: 1, w: 1, o: .95, room: 4.6, c: colours.you }, cut: { r: .985, w: 1.1, o: .9, room: 3.4, c: colours.cut, to: STUB } };
    for (const [kind, how] of Object.entries(kinds)) {
      const l = book.leaves.filter((x) => x.kind === kind); if (!l.length) continue; const apart = l.slice(1).map((x, i) => Math.abs(turn(x.a) - turn(l[i].a))).sort((a, b) => a - b), step = apart.length ? apart[apart.length >> 1] : 90, mid = leafAt(place, 90, how.r), by = leafAt(place, 90 - step, how.r);
      g.strokeStyle = how.c; g.lineWidth = Math.max(how.w * place.pen * k, 1 / sharp); g.lineCap = 'butt'; g.setLineDash(how.dash && place.R * step * Math.PI / 180 > 5 * k ? how.dash : []);      // dots only where there is room: close together they shimmer
      // Each leaf has a rank: every second, every fourth … goes further in.
      const ranks = []; l.forEach((x, i) => { let n = 0, j = i + 1; while (!(j & 1) && n < 12) { j >>= 1; n++; } (ranks[n] ||= []).push(Object.assign(leafAt(place, turn(x.a), how.r), { end: how.to ? torn(x) : 1 })); });
      ranks.forEach((some, rank) => {
        if (!some) return; const seen = Array.from({ length: BANDS }, (_, b) => { const t = (b + .5) / BANDS, p = mid.at(t), q = by.at(t); return smooth(Math.hypot(p[0] - q[0], p[1] - q[1]) * 2 ** rank / (how.room * Math.max(k, 1 / sharp)) - .5); });
        for (let b = 0; b < BANDS;) { let e = b + 1; if (seen[b] > .02) { while (e < BANDS && Math.abs(seen[e] - seen[b]) < .04) e++; g.globalAlpha = how.o * seen[b]; g.beginPath(); for (const x of some) if (b / BANDS < x.end) piece(g, x, b / BANDS, Math.min(x.end, e / BANDS)); g.stroke(); } b = e; }
      });
      g.globalAlpha = 1;
    }
    g.setLineDash([]); g.globalAlpha = 1;
  }
  // A leaf that was cut ends a little higher or lower than the next, as scissors leave it.
  const torn = (x) => STUB + (Math.round(x.a * 97) * 7 % 11 - 5) * .008;
  // The stretch of a leaf between two places along it: de Casteljau, twice.
  function piece(g, { from: p, q, to }, a, b) { const at = (s, t) => mid(mid(p, q, s), mid(q, to, s), t), x = at(a, a), y = at(a, b), z = at(b, b); g.moveTo(x[0], x[1]); g.quadraticCurveTo(y[0], y[1], z[0], z[1]); }
  const mid = (u, v, t) => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t], spot = (p) => p.map((n) => n.toFixed(1)), path = (l, t = 1) => `M${spot(l.from)}Q${spot(mid(l.from, l.q, t))} ${spot(l.at(t))}`;

  // The covers, the spine, the months or the years around it.
  function edge(W) {
    over.replaceChildren(); if (!book) return; const { x, y, R, k } = place, rad = Math.PI / 180, size = 17 * k, face = document.createElement('canvas').getContext('2d'), css = getComputedStyle(words); face.font = `italic ${size}px ${getComputedStyle(el).getPropertyValue('--f-display') || css.fontFamily}`;
    const board = (a) => s('path', { class: 'days-board', d: path(leafAt(place, a, 1.03)), 'stroke-width': 4.5 * place.pen * k }), named = s('g', { class: 'days-names', 'font-size': size });
    marks = spread < 1 ? [] : around(place.slim ? book.marks.map((m) => ({ ...m, text: m.short })) : book.marks, place, { wide: (t) => face.measureText(t).width, high: size * 1.25, gap: .03 * R + 25 * k, W });
    for (const m of marks) { const p = (r, a) => `${(x + (R + r * k) * Math.cos(a * rad)).toFixed(1)},${(y - (R + r * k) * Math.sin(a * rad)).toFixed(1)}`; const t = s('text', { x: m.x, y: m.y, 'dominant-baseline': 'central' }); t.textContent = m.text; named.append(s('path', { d: `M${p(.03 * R / k + 6, m.a)}L${p(.03 * R / k + 15, m.at)}`, 'stroke-width': .8 * k }), t); }
    over.append(board(turn(book.from + LID)), board(turn(book.to - LID)), s('path', { class: 'days-spine', d: `M${x - 10 * k},${y + 2 * k}h${20 * k}`, 'stroke-width': 7 * k }), s('path', { class: 'days-on', d: '' }), s('circle', { class: 'days-tip', r: 0 }), named);
  }

  // ---- choosing a day ----
  // Its leaves lie on those drawn already and stand out a little beyond them.
  const upon = (l) => leafAt(place, turn(l.a), l.kind === 'first' ? 1 : .985), beyond = (l) => { const { q, to } = upon(l), n = Math.hypot(to[0] - q[0], to[1] - q[1]), far = place.R * (l.kind === 'first' ? .035 : .05) / n; return [to[0] + (to[0] - q[0]) * far, to[1] + (to[1] - q[1]) * far]; };
  function choose(i) {
    if (!data?.days.length) { on = -1; if (data) tell('No days yet.'); const dot = over.querySelector('.days-tip'); if (dot) spot(leafAt(place, 90).at(STUB)).forEach((n, i) => dot.setAttribute(['cx', 'cy'][i], n)), dot.setAttribute('r', 5 * place.k); return; } i = Math.max(0, Math.min(data.days.length - 1, i)); list.children[on]?.setAttribute('aria-selected', 'false'); list.children[i].setAttribute('aria-selected', 'true'); list.setAttribute('aria-activedescendant', list.children[i].id); on = i;
    const d = data.days[i], t = held(d), whole = t.hand || t.came, line = over.querySelector('.days-on'), mine = book.leaves.filter((l) => l.i === i); if (line) { line.setAttribute('d', mine.map((l) => path(upon(l), l.kind === 'cut' ? torn(l) + (whole ? .01 : .08) : 1) + (l.kind === 'cut' ? '' : 'L' + spot(beyond(l)))).join('')); const apart = (book.days[i].from - book.days[i].to) / Math.max(1, mine.length) * Math.PI / 180 * place.R; line.setAttribute('stroke-width', Math.max(1.1, mine.length > 1 ? Math.min(1.7, apart / place.k * .45) : 2.2) * place.k); const long = mine.filter((l) => !whole || l.kind !== 'cut'), l = long[long.length >> 1], p = !l ? leafAt(place, turn(book.days[i].at)).at(STUB) : whole ? beyond(l) : upon(l).at(torn(l) + .08), dot = over.querySelector('.days-tip'); dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]); dot.setAttribute('r', 5 * place.k); }
    words.replaceChildren(...dressNodes(d.began?.words || '')); words.classList.toggle('long', words.scrollWidth > words.clientWidth + 1); words.setAttribute('aria-hidden', 'true'); const line2 = [long(d.day), told(d).join('  ·  ')]; said.textContent = line2.join('  ·  '); if (place?.under) o.foot('', ''); else o.foot(...line2);
  }
  const tell = (text) => { words.classList.remove('long'); words.textContent = text; words.removeAttribute('aria-hidden'); }, step = (n) => { moved = true; choose(on + n); };
  function month(n) { const l = data.days, key = l[on].day.slice(0, 7); let i = on; while (l[i + n] && l[i].day.slice(0, 7) === key) i += n; if (n < 0) while (l[i - 1]?.day.slice(0, 7) === l[i].day.slice(0, 7)) i--; step(i - on); }
  function enter() { const d = data?.days[on]; if (d) o.open(d.day, d.began?.n ?? null); }

  function fill(day) {
    const l = data.days; book = bind(data); list.replaceChildren(...l.map((d, i) => h('div', { role: 'option', id: 'day-' + i, 'aria-selected': 'false' }, [long(d.day), ...told(d), plainWords(d.began?.words)].filter(Boolean).join(', ')))); list.removeAttribute('aria-activedescendant');
    const at = day ? l.findIndex((d) => d.day === day) : -1; on = at < 0 ? l.length - 1 : at; el.setAttribute('aria-busy', 'false');
  }
  async function load(day) {
    const mine = ++asked, early = !!data; el.setAttribute('aria-busy', 'true'); let got; try { got = await o.load(); } catch { if (mine === asked && open && !early) { tell('The days could not be read.'); o.foot('', ''); } return; }
    if (mine !== asked || !open) return; const was = early && moved && data.days[on]?.day; data = got; fill(was || day); if (early) draw(); else unfold();
  }
  // It opens once, from the middle. Not with reduced motion, and not when there is too much of it to move smoothly.
  function unfold() {
    cancelAnimationFrame(going); if (matchMedia('(prefers-reduced-motion: reduce)').matches || book.leaves.length > 900) { spread = 1; return draw(); }
    const start = performance.now(); const next = (now) => { if (!open) return; const t = Math.min(1, Math.max(0, (now - start) / 480)); spread = .04 + .96 * (1 - (1 - t) ** 3); if (t === 1) spread = 1; frame(); if (t < 1) going = requestAnimationFrame(next); }; spread = .04; draw(); going = requestAnimationFrame(next);
  }

  el.addEventListener('keydown', (e) => {
    const k = e.key, done = () => { e.preventDefault(); e.stopPropagation(); }; if (e.ctrlKey || e.metaKey || e.altKey) return; if (k === 'Escape') { done(); return close(); } if (!data?.days.length) return;
    const go = { ArrowRight: () => step(1), ArrowLeft: () => step(-1), ArrowDown: () => month(1), ArrowUp: () => month(-1), PageDown: () => month(1), PageUp: () => month(-1), Home: () => step(-on), End: () => step(data.days.length - 1 - on), Enter: enter }[k]; if (go) { done(); go(); }
  });
  const under = (e) => { if (!book || !place || spread < 1) return -1; const r = el.getBoundingClientRect(); return dayAt(book, place, e.clientX - r.left, e.clientY - r.top); };
  el.addEventListener('pointermove', (e) => { if (e.target.closest('.ov-close')) { el.classList.remove('over'); return; } const i = under(e); el.classList.toggle('over', i >= 0); if (i >= 0 && i !== on) step(i - on); });
  el.addEventListener('click', (e) => { if (e.target.closest('.ov-close')) return; const i = under(e); if (i < 0) return list.focus({ preventScroll: true }); choose(i); enter(); });

  function shut() { if (!open) return; open = false; asked++; cancelAnimationFrame(going); el.hidden = true; o.foot(); o.onClose(from); }
  const reg = registerOverlay({ el, group: 'panel', dismissOutside: false, handleFocus: false, isOpen: () => open, onClose: () => shut() });
  function show(by, day) { from = by || null; open = true; moved = !!day; el.hidden = false; reg.open({ from }); o.foot('', ''); if (data) { fill(day); spread = 1; draw(); } list.focus({ preventScroll: true }); load(day); if (!getCachedSourcesIndex()?.size) loadSourcesIndex(api).then((idx) => { if (idx?.size && open && data) { fill(data.days[on]?.day); choose(on); } }); }
  function close() { if (!open) return; if (!reg.close({ reason: 'program' })) shut(); }
  return { el, show, close, draw, again: () => { if (open) load(); }, get open() { return open; }, destroy() { reg.destroy(); open = false; cancelAnimationFrame(going); el.remove(); } };
}
