// Getting work out: the pages as they will be, a few choices beside them, and Save. The pages are drawn by the server from
// the export itself, in a frame; here they are turned, looked at closely, and kept where they were when a choice changes.
import { h } from '../js/dom.js';
import { pick } from '../js/pieces.js';

/** "et al." stays in one piece at the end of a line, also where a style sets it apart. As CSV it is plain text, and stands as the file has it. */
export const tied = (runs) => { const all = runs.map((r) => r.text ?? '').join('').replaceAll(' et al.', '\u00a0et\u00a0al.'); let at = 0; return runs.map((r) => ({ ...r, text: all.slice(at, at += (r.text ?? '').length) })); };

const size = [['6x9', '6 × 9 in'], ['5.5x8.5', '5½ × 8½ in'], ['5x8', '5 × 8 in'], ['trade-uk', '129 × 198 mm'], ['royal', '156 × 234 mm'], ['a5', 'A5']];
const faces = ['EB Garamond', 'Libertinus Serif', 'Libre Caslon Text', 'Source Serif 4', 'Literata', 'Newsreader', 'Crimson Pro'].map((f) => [f, f.replace(/ (Text|4)$/, '')]);
// Three choices for each at most. The first of each list is what you get.
export const FORMATS = [
  { id: 'pdf', name: 'Book', suffix: 'PDF', asks: [['trimSize', 'Size', size], ['font', 'Face', faces], ['fontSizePt', 'Text', [['', 'Regular'], ['small', 'Small'], ['large', 'Large']]]] },
  { id: 'epub', name: 'E-book', suffix: 'EPUB', asks: [['coverStyle', 'Cover', [['classic', 'Cloth'], ['paper', 'Paper'], ['night', 'Slate']]], ['includeTocPage', 'Contents', [[true, 'Shown'], [false, 'Left out']]]] },
  { id: 'docx', name: 'Word', asks: [['preset', 'Layout', [['manuscript', 'Manuscript'], ['essay', 'Essay'], ['paper', 'Term paper']]], ['paperSize', 'Paper', [['letter', 'Letter'], ['a4', 'A4']]], ['font', 'Face', [['auto'], ['Times New Roman', 'Times'], ['Courier Prime', 'Courier'], ['Georgia', 'Georgia'], ['Garamond', 'Garamond']]]] },
  { id: 'markdown', name: 'Markdown', asks: [['layout', 'Files', [['single', 'One'], ['chapters', 'By chapter']]], ['frontMatter', 'Details', [[true, 'At the top'], [false, 'Left out']]], ['preserveQuoteMarkers', 'Quote links', [[false, 'Left out'], [true, 'Kept']]]] },
];
// The reading table of a piece, when it has one.
const tableForm = (waiting) => ({ id: 'table', name: 'Reading table', asks: [['file', 'File', [['docx', 'Word'], ['csv', 'CSV']]], ...(waiting ? [['waiting', 'Suggestions', [[false, 'Left out'], [true, 'Included']]]] : [])] });
const TEXT = { '5x8': 10.2, '5.5x8.5': 10.6, '6x9': 11, 'trade-uk': 10.2, royal: 11, a5: 10.5 };
/** What is asked of the server for these choices. Only what differs from what it does by itself. */
export function wanted(format, chosen, kind) {
  const out = {}; for (const [key, , options] of FORMATS.find((f) => f.id === format).asks) { const v = chosen[key]; if (v !== undefined && options.some(([id]) => id === v) && v !== options[0][0]) out[key] = v; }
  if (format === 'docx') out.preset = chosen.preset || (/^essay/.test(kind) ? 'essay' : 'manuscript');
  if (out.fontSizePt) out.fontSizePt = +(TEXT[out.trimSize || '6x9'] + (out.fontSizePt === 'small' ? -0.8 : 1.2)).toFixed(1);
  return out;
}
/** Which chapters have a leaf, a knot, a note on the line: each, while they stand clear of each other; else those that begin a part, which are larger, and as many of the rest as have room. */
export function leaved(starts, gap) {
  const kept = []; for (const parts of [true, false]) starts.forEach((s, i) => { if (!!s.part === parts && kept.every((k) => Math.abs(starts[k].f - s.f) >= gap * (starts[k].part && !parts ? 1.3 : 1))) kept.push(i); });
  return kept.sort((a, b) => a - b);
}
const nameIn = (r) => { const d = r.headers.get('content-disposition') || '', m = /filename\*=UTF-8''([^;]+)/.exec(d) || /filename="([^"]+)"/.exec(d); return m ? decodeURIComponent(m[1]) : 'export'; };

// Keep the magnification and pan for each format. The reading place belongs to the draft.
const left = new Map();

// table: the reading table, or null, as a promise of { url, data }; first: the format to open with, when it is not the last one
// cites: how the piece cites, when it does, as a promise of { style, styles: [[id, name]] }; the choice is the piece's own, the one you see as you write
// only: the number of the one chapter it opens with; last: of the one you were writing in, one press away
// written(): when the last words you wrote are in the archive
// o: { host, ms: { id, title, kind, byline, chapters: [{ n, title, file }] }, store, light(), still(), sign(name), restyle(id) }
export function makePress(o) {
  const { ms, store } = o, kept = { format: 'pdf', ...store.get('press', {}) }; let forms = FORMATS, sheet = null, frame = null, stage = null, info = null, at = 1, close = false, coming = 0, making = null, dead = false, drawn = null;   // drawn: the format whose pages are seen, while others are on their way
  const many = (ms.chapters || []).length > 1, wrote = ms.chapters?.find((c) => c.n === (o.last || o.only)); let only = many && ms.chapters.some((c) => c.n === o.only) ? o.only : null;   // never kept: the next time it is the whole again
  if (only && kept.format === 'table') kept.format = 'pdf';
  const form = () => forms.find((f) => f.id === kept.format) || forms[0], chosen = () => kept[form().id] || {};
  const say = h('p', { class: 'press-say', role: 'status' });
  const hold = h('div', { class: 'press-hold', tabindex: '0', role: 'group', 'aria-label': 'Pages' }), wait = h('div', { class: 'press-wait', hidden: true });
  const own = h('i', { class: 'press-own' }), lit = h('i', { class: 'press-lit' }), marks = h('span'), here = h('b', { class: 'press-at' }), track = h('div', { class: 'press-track', role: 'slider', tabindex: '0', 'aria-label': 'Page', 'aria-valuemin': '1' }, own, lit, marks, here), where = h('span', { class: 'press-where' }), page = h('span', { class: 'press-no' });
  const nearer = h('button', { type: 'button', class: 'press-near', 'aria-pressed': 'false', onclick: () => close ? whole() : look(true) }, 'Enlarge');
  const chapters = new Set(ms.chapters?.map((c) => c.file));
  const opening = () => (!only && wrote?.file && info.starts.find((s) => s.files?.includes(wrote.file))) ||
    info.starts.find((s) => s.files?.some((f) => chapters.has(f)));
  const jump = h('button', { type: 'button', class: 'press-return', hidden: true, onclick: () => {
    if (!stage) return;
    turn(Number(jump.dataset.page)); if (close) look(true, stage.pair(at).indexOf(at)); track.focus();
  } });
  const under = h('div', { class: 'press-under', hidden: true }, track, h('div', { class: 'press-line' }, h('div', { class: 'press-chapters' }, jump, where), nearer, page));
  const by = h('input', { type: 'text', class: 'press-by', 'aria-label': 'Author', placeholder: 'Your name', value: ms.byline || '', autocomplete: 'off', spellcheck: 'false' });
  const kindOf = (f) => h('button', { type: 'button', role: 'radio', 'data-id': f.id, onclick: () => become(f.id) }, f.name, f.suffix && h('small', null, ' ' + f.suffix)), kinds = h('div', { class: 'press-kinds', role: 'radiogroup', 'aria-label': 'Save as' }, FORMATS.map(kindOf));
  const asks = h('div', { class: 'press-asks' }), save = h('button', { type: 'button', class: 'primary', onclick: () => keep() }, 'Save'), stop = h('button', { type: 'button', class: 'word', hidden: true, onclick: () => making?.abort() }, 'Stop');
  const root = h('div', { class: 'page press even' }, h('div', { class: 'press-stage' }, h('div', { class: 'press-view' }, hold, wait), under), h('aside', { class: 'press-side', 'aria-label': 'Export' }, h('h1', null, ms.title), by, kinds, asks, h('div', { class: 'press-do' }, save, stop), say)); o.host.append(root);

  // ---- the choices ----
  function draw() {
    kinds.querySelectorAll('button').forEach((b) => { const is = b.dataset.id === form().id; b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; if (is) o.line(b, b.dataset.id); else b.querySelector('svg')?.remove(); });
    const list = asked(); asks.replaceChildren(...list.map(([key, name, all]) => { const usual = key === 'font' && all[0][0] === 'auto' ? wanted('docx', chosen(), ms.kind).preset === 'essay' ? 'Georgia' : 'Times New Roman' : null, options = usual ? all.slice(1) : all, is = wantedNow(key, all), now = is === 'auto' ? usual : is; return h('div', { class: 'press-ask' + (key === 'only' ? ' one' : '') }, h('span', null, name), pick(name, options.map(([id, label]) => [String(id), label, key === 'font' ? id : null]), String(now), (id) => { const v = options.find((x) => String(x[0]) === id)[0]; if (v === now && !(key === 'style' && v !== held)) return; if (key === 'style') { restyle(v); return again(key); } if (key === 'only') { leave(); only = v; draw(); stage = info = null; say.textContent = ''; load(); return again(key); } kept[form().id] = { ...chosen(), [key]: v === usual ? 'auto' : v }; store.set('press', kept); draw(); load(); again(key); })); }));
  }
  const asked = () => form().id === 'table' ? form().asks : [...(many ? [['only', 'Chapters', [[null, 'All'], ...ms.chapters.map((c) => [c.n, c.title])]]] : []), ...form().asks, ...(cites ? [['style', 'Citations', cites.styles]] : [])], again = (key) => asks.querySelectorAll('.menu-word > button')[asked().findIndex((a) => a[0] === key)]?.focus();
  // Save waits for the style, as it does for your name.
  let cites = null, held = null, styled = Promise.resolve(true);   // held: the style the piece has on disk, or null where that one cannot be used
  function restyle(id) {
    cites.style = id; draw(); const shown = () => { const at = asks.contains(document.activeElement); draw(); if (at) again('style'); };
    // What is shown in the end is what the piece has: only the last one you chose says so.
    const mine = styled = styled.then(() => o.restyle(id)).then(() => { held = id; if (/^The style/.test(say.textContent)) say.textContent = ''; if (dead) return true; if (styled === mine && cites.style !== id) { cites.style = id; shown(); } load(); return true; }, (e) => { if (styled === mine) { cites.style = held || cites.first; styled = Promise.resolve(true); } if (!dead) { shown(); say.textContent = 'The style could not be kept. ' + e.message; } return false; });
  }
  const wantedNow = (key, options) => key === 'style' ? cites.style : key === 'only' ? only : key === 'preset' ? wanted('docx', chosen(), ms.kind).preset : options.some(([id]) => id === chosen()[key]) ? chosen()[key] : options[0][0];
  function become(id) { if (id === form().id) return; leave(); kept.format = id; store.set('press', kept); draw(); stage = info = null; say.textContent = ''; load(); }
  kinds.addEventListener('keydown', (e) => { const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); const i = (forms.indexOf(form()) + d + forms.length) % forms.length; become(forms[i].id); kinds.children[i].focus(); });
  let signing = null; // true once the name is kept; Save waits for it, and does not go on without it
  function signed() { const name = by.value.trim(); if (signing) return signing.then((kept) => kept && signed()); /* you may have written on meanwhile */ if (name === (ms.byline || '')) return Promise.resolve(true); signing = (async () => { try { await o.sign(name); ms.byline = name; if (!dead) load(); return true; } catch (e) { say.textContent = 'The name could not be kept. ' + e.message; return false; } finally { signing = null; } })(); return signing; }
  by.addEventListener('blur', signed); by.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); signed(); } else if (e.key === 'Escape') { e.preventDefault(); const was = ms.byline || ''; if (by.value === was) hold.focus({ preventScroll: true }); else by.value = was; } });

  // ---- the pages ----
  // Where you are, as a chapter and how far into it, so that another size or face opens at the same words.
  const bookmark = () => 'press.place.' + ms.id + '.' + (only || 'all');
  const place = () => { if (at === 1) return { page: 1 }; if (!info.starts.length) return { part: at / info.count };
    const i = info.starts.findLastIndex((s) => s.page <= at); if (i < 0) return { page: at }; const to = info.starts[i + 1]?.page ?? info.count + 1; return { i, title: info.starts[i].title, file: info.starts[i].files?.at(-1), part: (at - info.starts[i].page) / (to - info.starts[i].page) }; };
  const back = (p) => { if (p.page) return p.page; const known = p.file ? info.starts.findIndex((s) => s.files?.includes(p.file)) : -1, called = info.starts.flatMap((s, k) => s.title === p.title ? [k] : []), i = known >= 0 ? known : called.length ? called.reduce((a, b) => Math.abs(b - p.i) <= Math.abs(a - p.i) ? b : a) : p.i;   // a chapter may have come before it since
    if (i != null && info.starts[i]) { const from = info.starts[i].page, to = info.starts[i + 1]?.page ?? info.count + 1; return Math.min(to - 1, from + Math.floor(p.part * (to - from) + 1e-6)); } return Math.max(1, Math.round((p.part || 0) * info.count)); };
  const spot = () => [ms.id, form().id, only || 'all'].join(' '), leave = () => { if (info) left.set(spot(), { at, close, side, spot: stage?.spot }); };
  async function load() {
    sheet?.remove(); sheet = null; if (form().id === 'table') { coming++; wait.hidden = true; hold.querySelectorAll('iframe').forEach((f) => f.remove()); frame = stage = info = null; under.hidden = true; root.classList.remove('failed'); sheet = laid(o.table.data, !!chosen().waiting, chosen().file === 'csv'); hold.after(sheet); return; }
    const mine = ++coming, slow = setTimeout(() => { if (mine === coming) wait.hidden = false; }, 180);
    let next = null;
    try {
      const kept = await o.written?.(); if (dead || mine !== coming) return;
      if (kept === false) throw new Error('Your latest changes could not be saved.');
      next = h('iframe', { class: 'press-frame', 'aria-label': 'Pages', tabindex: '-1', 'aria-hidden': 'true' });
      const q = new URLSearchParams({ format: form().id, ...wanted(form().id, chosen(), ms.kind), ...(only && { chapterNumbers: only }), ...(o.light() === 'night' ? { night: 1 } : {}) });
      hold.querySelectorAll('.coming').forEach((f) => f.remove()); next.classList.add('coming'); hold.append(next);
      const lost = 'Alexandria did not answer.', let_in = await fetch('/api/session/ticket?target=preview', { method: 'POST' }).then((r) => r.json(), () => { throw new Error(lost); }); if (dead || mine !== coming) return; q.set('ticket', let_in.ticket);
      await new Promise((done) => { next.onload = done; next.src = `/api/export/preview/${encodeURIComponent(ms.id)}?${q}`; }); if (dead || mine !== coming) return;
      let s; try { s = next.contentWindow.stage; } catch { throw new Error(lost); } if (!s) { let why = ''; try { why = JSON.parse(next.contentDocument.body.textContent).error; } catch { /* no reason given */ } throw new Error(why || lost); }
      const got = await s.ready; if (dead || mine !== coming) return;
      const here = info ? null : left.get(spot()), previous = stage?.spot, was = store.get(bookmark(), null);
      frame?.remove(); frame = next; stage = s; info = got; drawn = form().id; next.classList.remove('coming'); root.classList.remove('failed');
      at = Math.max(1, Math.min(info.count, was && (!wrote || was.from === wrote.file) ? back(was) : opening()?.page || 1)); const seen = here ? here.at === at && here.spot : previous; s.show(at); if (here) ({ close, side } = here); look(close, side); if (close && seen) { const same = seen.side == null || (seen.side === side && Math.abs(seen.seen - s.spot.seen) < .01); s.near(true, { side: seen.side == null ? null : side, x: same ? seen.x : undefined, y: seen.y }); } under.hidden = false; ruler(); tell();
      if (/^The pages/.test(say.textContent)) say.textContent = '';
    } catch (e) { if (dead || mine !== coming) return; leave(); next?.remove(); frame?.remove(); frame = stage = info = null; under.hidden = true; root.classList.add('failed'); say.textContent = 'The pages could not be drawn. ' + e.message; } finally { clearTimeout(slow); if (mine === coming) wait.hidden = true; }
  }
  const still = () => o.still() ? 0 : 420;
  function turn(n, turned = still()) { if (!stage) return; n = Math.max(1, Math.min(info.count, n)); at = n; store.set(bookmark(), { ...place(), from: wrote?.file }); stage.show(n, { turn: turned }); tell(); if (close && !lies(side)) look(true, 1 - side); }
  const step = (d) => { if (!stage) return; const open = stage.pair(at); turn(d > 0 ? open.at(-1) + 1 <= info.count ? open.at(-1) + 1 : at : open[0] - 1 >= 1 ? open[0] - 1 : at); };
  // Close up, one page is read at a time: the arrows go from the left page to the right one, then turn.
  let side = 1; const lies = (k) => { const n = stage.pair(at)[k]; return n >= 1 && n <= info.count; };
  const across = (d) => { if (!stage) return; const to = d > 0 ? 1 : 0; if (!close || info.single) return step(d); if (side !== to && lies(to)) { side = to; return look(true, side); } const was = at; step(d); if (at !== was) look(true, 1 - to); };
  function look(yes, k = 1) { if (!stage) return; close = yes; side = lies(k) ? k : 1 - k; stage.near(yes, { side }); mark(); }
  const mark = () => { nearer.setAttribute('aria-pressed', String(close)); nearer.textContent = close ? 'Whole' : 'Enlarge'; hold.classList.toggle('near', close); };
  // Back from the page. While others are on their way, those open whole too, and so do these when you go back to them.
  function whole() { if (stage) return look(false); close = false; for (const id of [drawn, form().id]) { const l = left.get([ms.id, id, only || 'all'].join(' ')); if (l) l.close = false; } frame?.contentWindow.stage?.near(false); mark(); }
  const pan = (dx, dy) => { stage.pan(dx, dy); side = stage.spot?.side ?? side; };   // the arrows go on from the page you moved to
  const part = (page) => (page - 1) / Math.max(1, info.count - 1), scale = () => parseFloat(getComputedStyle(track).getPropertyValue('--ax-scale')) || 1, begun = (s) => s.files?.some((f) => o.parts?.has(f)); let wide = 0;
  // A chapter's colour begins a little before it does, so that what stands there is all its own, and not before the middle of a short one.
  // Where the colour of a chapter begins, clear of the leaves on either side of it: a leaf is never of two colours.
  let leaves = []; const reach = (i) => (begun(info.starts[i]) ? 38 : 27) * scale() / (wide || 800), f = (i) => part(info.starts[i].page);
  function begins(i) {
    const by = leaves.findLast((x) => x < i); if (leaves.includes(i)) return f(i) - Math.min(reach(i), by === undefined ? 1 : (f(i) - f(by)) / 2); const next = leaves.find((x) => x > i);
    return Math.min(next === undefined ? 1 : begins(next), Math.max(f(i) - Math.min(reach(i), i ? (f(i) - f(i - 1)) / 2 : 1), by === undefined ? -1 : f(by) + reach(by)));
  }
  /** From where to where it has the colour. One that lies under a leaf has a little of the line beside it. */
  function glows(i) {
    const least = 10 * scale() / (wide || 800), next = leaves.find((x) => x > i); let from = begins(i), to = info.starts[i + 1] ? begins(i + 1) : 1.1;
    if (to - from < least) { if (next !== undefined && from + least > begins(next)) from = to - least; else to = from + least; } return [from, to];
  }
  const sized = new ResizeObserver(() => { if (info && track.clientWidth && track.clientWidth !== wide) { ruler(); tell(); } }); sized.observe(track);
  function ruler() {
    marks.replaceChildren(...info.starts.map((s) => h('i', { class: 'press-tick', style: { left: part(s.page) * 100 + '%' }, title: s.title }))); // the line has a leaf, a knot, a note where each chapter begins
    wide = track.clientWidth; const px = scale() / (wide || 800), starts = info.starts.map((s) => ({ f: part(s.page), part: begun(s) }));
    leaves = leaved(starts, 58 * px); const at = leaves.flatMap((i) => (starts[i].part ? [-9, -5, -2, 2, 5, 9] : [-2.5, 2.5]).map((x) => starts[i].f + x * px)); for (const el of [own, lit]) o.line(el, ms.title, { at, size: 3.2 });
    o.mark?.(here, track.clientHeight + 6 * scale()); track.setAttribute('aria-valuemax', String(info.count));
  }
  function tell() {
    const open = stage.pair(at).filter((n) => n >= 1 && n <= info.count), ch = info.starts.findLast((s) => s.page <= open.at(-1)); where.textContent = ch?.title && ch.title !== ms.title ? ch.title : '';
    const target = opening(), backToChapter = target && !open.includes(target.page);
    jump.hidden = !!only || !target || (!backToChapter && open.includes(1));
    jump.dataset.page = backToChapter ? target.page : 1;
    jump.textContent = backToChapter ? (wrote?.title || target.title) : 'Beginning';
    jump.setAttribute('aria-label', 'Go to ' + jump.textContent);
    where.hidden = !where.textContent || (!jump.hidden && where.textContent === jump.textContent);
    page.textContent = open.join('–') + ' of ' + info.count; track.setAttribute('aria-valuenow', String(at)); track.setAttribute('aria-valuetext', `${where.textContent ? where.textContent + ', ' : ''}page ${open.join(' and ')} of ${info.count}`); const [lit0, lit1] = ch ? glows(info.starts.indexOf(ch)) : [0, 0]; for (const [k, v] of Object.entries({ '--at': part(at), '--from': lit0, '--to': lit1 })) track.style.setProperty(k, v); // the chapter you are at has the colour
  }
  track.addEventListener('pointerdown', (e) => { if (!info) return; const r = track.getBoundingClientRect(), to = (x) => { let n = Math.round((x - r.left) / r.width * (info.count - 1)) + 1; const near = info.starts.find((s) => Math.abs((s.page - 1) / Math.max(1, info.count - 1) * r.width + r.left - x) < 5); if (near) n = near.page; if (n !== at) turn(n, 0); }; to(e.clientX); track.setPointerCapture(e.pointerId); const move = (x) => to(x.clientX); track.addEventListener('pointermove', move); track.addEventListener('pointerup', () => track.removeEventListener('pointermove', move), { once: true }); });
  // Pressing a page turns it; close up, the page is dragged about.
  let from = null; hold.addEventListener('pointerdown', (e) => { if (!stage || e.button) return; from = { x: e.clientX, y: e.clientY, far: 0 }; hold.setPointerCapture(e.pointerId); });
  hold.addEventListener('pointermove', (e) => { if (!from) { const r = hold.getBoundingClientRect(); hold.dataset.side = e.clientX < r.left + r.width / 2 ? 'back' : 'on'; return; } if (close) pan(from.x - e.clientX, from.y - e.clientY); from.far += Math.abs(e.clientX - from.x) + Math.abs(e.clientY - from.y); from.x = e.clientX; from.y = e.clientY; });
  hold.addEventListener('pointerup', (e) => { if (!from) return; const far = from.far; from = null; if (far > 6 || close) return; const r = hold.getBoundingClientRect(); step(e.clientX < r.left + r.width / 2 ? -1 : 1); }); hold.addEventListener('pointercancel', () => { from = null; });
  let rolled = 0, wheelAt = 0, turnedAt = 0, lockDir = 0, lockPrev = 0, lockMin = 0;
  hold.addEventListener('wheel', (e) => {
    if (!stage) return;
    e.preventDefault();
    if (close) return pan(e.deltaX, e.deltaY);
    const scale = [1, 30, 600][e.deltaMode] || 1;
    const dx = e.deltaX * scale, dy = e.deltaY * scale;
    const d = Math.abs(dx) > Math.abs(dy) ? dx : dy, abs = Math.abs(d);
    if (!abs) return;
    const t = performance.now(), gap = t - wheelAt, dir = d > 0 ? 1 : -1;
    wheelAt = t;
    if (lockDir) {
      const paused = gap >= 140;
      const reversed = dir !== lockDir && abs >= 4;
      const notched = e.deltaMode !== 0 || (abs >= 90 && gap >= 55 && t - turnedAt >= 220);
      const fresh = t - turnedAt >= 280 && lockMin <= 10 && abs >= Math.max(20, lockPrev * 2.2);
      if (paused || reversed || notched || fresh) { lockDir = 0; rolled = 0; }
      else { if (dir === lockDir) { lockMin = Math.min(lockMin, abs); lockPrev = abs; } return; }
    } else if (gap > 160 || (rolled && dir !== Math.sign(rolled))) {
      rolled = 0;
    }
    rolled += d;
    if (Math.abs(rolled) >= 50) {
      step(rolled > 0 ? 1 : -1);
      rolled = 0; turnedAt = t; lockDir = dir; lockPrev = abs; lockMin = abs;
    }
  }, { passive: false });
  const KEYS = { ArrowRight: () => across(1), ArrowLeft: () => across(-1), PageDown: () => step(1), PageUp: () => step(-1), Home: () => turn(1, 0), End: () => turn(info?.count, 0) };
  function key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input')) return false;
    if (e.key === 'Escape') { if (!close || !(stage || hold.querySelector('.coming')) || !(root.contains(e.target) || e.target === document.body)) return false; whole(); return true; }   // also from the choices beside the pages
    if (!stage || e.target.closest('[role=radiogroup], .menu-word')) return false;
    if (close && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { pan(0, e.key === 'ArrowDown' ? 90 : -90); return true; } if (/^z$/i.test(e.key)) { if (close) whole(); else look(true); return true; }
    if (!KEYS[e.key]) return false; KEYS[e.key](); return true;
  }

  // ---- saving ----
  let unwatch;
  function download(file, name) {
    const url = URL.createObjectURL(file), a = h('a', { href: url, download: name, hidden: true });
    const desktop = window.alexandriaDesktop, saved = h('span', { class: 'sr-only' }, 'Saved ');
    if (desktop?.onExportFinished && desktop.revealExport) {
      const pending = h('span', null, 'Saving…');
      say.replaceChildren(pending);
      unwatch = desktop.onExportFinished(url, (actual) => {
        if (!say.contains(pending)) return;
        if (!actual) { say.textContent = 'The file was not saved.'; return; }
        const show = h('button', { type: 'button', title: 'Show in folder', 'aria-label': 'Show ' + actual + ' in folder', onclick: async () => {
          if (!await desktop.revealExport(url).catch(() => false) && say.contains(show)) say.textContent = 'The folder could not be shown.';
        } }, actual);
        say.replaceChildren(saved, show);
      });
    } else say.replaceChildren(saved, name);
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function keep() {
    if (making || !await signed() || !await styled || making) return;
    const kept = await Promise.resolve(o.written?.()).catch(() => false);
    if (dead || making) return;
    if (kept === false) { say.textContent = 'Your latest changes could not be saved.'; return; }
    unwatch?.(); const id = form().id; making = new AbortController(); const ctl = making; save.disabled = true; stop.hidden = false; say.textContent = ''; root.classList.add('making'); const long = setTimeout(() => { say.textContent = info ? `Setting ${info.count} pages` : 'Setting the pages'; }, 10000);
    try {
      const r = id === 'table' ? await fetch(`${o.table.url}/table/export?format=${chosen().file || 'docx'}&includeProposed=${chosen().waiting ? 1 : 0}`, { signal: ctl.signal }) : await fetch('/api/export/manuscript/' + encodeURIComponent(ms.id), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: id, ...wanted(id, chosen(), ms.kind), ...(only && { chapterNumbers: [only] }) }), signal: ctl.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The server did not answer.'); const file = await r.blob(); if (!dead && !ctl.signal.aborted) download(file, nameIn(r));
    } catch (e) { say.textContent = ctl.signal.aborted ? 'Stopped.' : 'It could not be saved. ' + e.message; } finally { clearTimeout(long); making = null; if (!dead) { save.disabled = false; stop.hidden = true; root.classList.remove('making'); if (document.activeElement === document.body) save.focus(); } }
  }
  // What the table says, as it will be in the file: Word sets it as scholar/table.mjs does, a CSV has only its words.
  const one = (t) => tied([{ text: String(t ?? '') }])[0].text;
  function laid(data, waiting, bare) {
    const plain = (r, q) => (data.cells[`${r.rowKey}::${q.questionId}`]?.entries || []).filter((e) => waiting || e.status !== 'proposed').map((e) => h('p', null, [e.quote ? `“${e.quote}”` : '', e.label || '', ((x) => x && `(${x})`)([e.shortCitation || r.shortCitation, ...(e.tags || [])].filter(Boolean).join('; '))].filter(Boolean).join(' ')));
    const set = (runs) => tied(runs).map((r) => (r.italic ? h('em', null, r.text) : r.text)), works = data.bibliography || [];
    const said = (r, q) => (data.cells[`${r.rowKey}::${q.questionId}`]?.entries || []).filter((e) => waiting || e.status !== 'proposed').map((e) => h('p', null, e.quote ? `“${e.quote}” ` : null, e.label ? h('span', null, e.label + ' ') : null,
      h('cite', null, e.shortCitationRuns?.length ? set(e.shortCitationRuns) : one(e.shortCitation || r.shortCitation), e.tags?.length ? h('i', null, `[${e.tags.join(' · ')}]`) : null)));
    return h('div', { class: 'press-sheet' + (bare ? ' bare' : ''), tabindex: '0', role: 'group', 'aria-label': 'Reading table' }, bare ? null : h('h2', null, data.project?.title || ms.title), h('table', null, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Source'), data.columns.map((q) => h('th', { scope: 'col' }, q.title)))), h('tbody', null, data.rows.map((r) => h('tr', null, bare ? h('th', { scope: 'row' }, [r.title, r.author, r.year].filter(Boolean).join(' — ')) : h('th', { scope: 'row' }, h('span', null, r.title), h('small', null, one([r.author, r.year].filter(Boolean).join(', ')))), data.columns.map((q) => h('td', null, (bare ? plain : said)(r, q))))))), bare || !works.length ? null : [h('h3', null, 'Bibliography'), works.map((w) => h('p', { class: 'press-work' }, w.runs?.length ? set(w.runs) : w.text))]);
  }
  const known = Promise.resolve(o.table).then((t) => { o.table = t; if (!t || dead) return; const f = tableForm(Object.values(t.data.cells).some((c) => c.entries.some((e) => e.status === 'proposed'))); forms = [...FORMATS, f]; kinds.append(kindOf(f)); if (o.first === 'table') kept.format = 'table'; }, () => { o.table = null; });
  Promise.resolve(o.cites).then((c) => { if (!c || dead) return; cites = { ...c, first: c.style }; held = c.gone ? null : c.style; draw(); }, () => { /* the pages are drawn all the same */ });
  if (o.first === 'table' || kept.format === 'table') known.then(() => { if (!dead) { draw(); load(); } }); else { draw(); load(); known.then(() => { if (!dead) draw(); }); }
  return { root, key, focus: () => save, again: load, redraw() { draw(); if (info) { ruler(); tell(); } }, get info() { return info; }, get at() { return at; }, destroy() { leave(); unwatch?.(); dead = true; sized.disconnect(); making?.abort(); root.remove(); } };
}
