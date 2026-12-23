// The manuscript as it stood before. Choosing a version shows what has changed since, in the page itself: what was taken
// out is struck through, what was put in is marked. A chapter or the whole comes back as one change, and one undo takes
// it away again; the words you leave behind are kept as a version first.
import { h } from '../reader/set.js';
import { compare, same } from './diff.js';
import { lay, mark } from './rows.js';
import { bodyOf, entries, indexAt, nn, putBack, replace, section, sections, wordsIn } from './text.js';

const day = (d) => { const a = new Date(d), b = new Date(), k = (x) => x.toDateString(), y = new Date(b); y.setDate(b.getDate() - 1); return k(a) === k(b) ? 'Today' : k(a) === k(y) ? 'Yesterday' : a.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(a.getFullYear() !== b.getFullYear() && { year: 'numeric' }) }); };
const time = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// o: { host, page, view, draft, width(), go(pos), nameOf(section), num(n), say(text, act), announce(words), undo(), onClose(from) }
export function makeVersions(o) {
  const { view, draft } = o, st = () => view.state; let open = false, list = [], rows = [], on = -1, from = null, wait = 0, asked = 0, plain = false, coming = false;   // coming: a version was asked for and is not on the page yet
  const got = new Map();
  const name = h('input', { type: 'text', class: 'pp-find', 'aria-label': 'Name for a version of the words as they are now', placeholder: 'Name', autocomplete: 'off' }), keep = h('button', { type: 'button', class: 'pp-keep', onclick: () => make() }, 'Keep');
  const box = h('div', { class: 'pp-list', id: 'then-list', role: 'listbox', tabindex: '0', 'aria-label': 'Versions' });
  const button = (word, fn) => h('button', { type: 'button', onclick: fn }, word), marks = button('Changes', () => { plain = !plain; marks.setAttribute('aria-pressed', String(!plain)); then.classList.toggle('plain', plain); }), one = button('Bring back', () => bring(false)), all = button('Bring back all', () => bring(true));
  marks.setAttribute('aria-pressed', 'true'); marks.title = 'Off: the words as they were'; const foot = h('div', { class: 'pp-foot', hidden: true }, marks, h('span', { class: 'pp-gapx' }), one, all);
  const el = h('aside', { class: 'page-panel even desk-panel', 'aria-label': 'Versions', hidden: true }, h('div', { class: 'pp-top pp-new' }, name, keep), box, foot), then = h('div', { class: 'desk-then', hidden: true, tabindex: '0', role: 'region', 'aria-label': 'The chapter then and now' }); o.host.append(el); o.page.append(then);

  // ---- what differs from the present ----
  function differ(v) {
    const now = sections(st()).filter((s) => s.kind === 'chapter'), was = v.order.filter((e) => e.n != null), out = [], names = (l) => l.map((e) => (e.n != null && e.kind !== 'part' ? '' : '# ') + (e.title.trim() || 'Untitled')).join('\n\n');
    const order = names(entries(v.order)), here = names(sections(st())); if (order !== here) out.push({ key: 'order', name: 'Order and names', then: order, now: here, d: null, order: true });
    const put = (n, s, w) => { const text = w ? v.texts[nn(n)] ?? '' : '', body = s ? bodyOf(st(), s) : ''; if (s && w && same(text, body) && (s.title === (w.title || ''))) return; out.push({ key: n, n, s, w, then: text, now: body, name: s ? o.nameOf(s) : w.title.trim() || 'Chapter ' + n, d: wordsIn(body) - wordsIn(text) }); };
    for (const s of now) put(s.n, s, was.find((w) => w.n === s.n)); for (const w of was) if (!now.some((s) => s.n === w.n)) put(w.n, null, w); return out;
  }
  const sign = (d) => d > 0 ? '+' + o.num(d) : d < 0 ? '−' + o.num(-d) : '±0';
  const since = (c) => c.order ? 'changed' : !c.w ? 'new since' : !c.s ? 'removed since' : !c.d ? 'changed' : `${o.num(Math.abs(c.d))} ${Math.abs(c.d) === 1 ? 'word' : 'words'} ${c.d > 0 ? 'more' : 'fewer'} now`;
  async function load() { const mine = ++asked; await draft.save(); let l; try { l = await draft.versions(); } catch { if (open) box.replaceChildren(h('p', { class: 'pp-none' }, 'The versions could not be read.')); return; } if (mine !== asked || !open) return; list = l; draw(then.hidden ? null : rows[on]?.key); if (!list.length) o.announce?.('No versions yet.'); }
  function draw(key) {
    const out = []; rows = []; let head = ''; const put = (r, cls, said, ...kids) => { r.el = h('div', { class: 'pp-row ' + cls, role: 'option', id: 'th-' + r.key, 'aria-label': said, 'aria-selected': 'false' }, ...kids); r.el._r = r; rows.push(r); out.push(r.el); };
    for (const v of list) {
      const d = day(v.at); if (d !== head) out.push(h('div', { class: 'pp-head', role: 'presentation' }, head = d)); const full = got.get(v.id);
      put({ key: v.id, v }, 'then', [v.name, `${d} ${time(v.at)}`, `${o.num(v.words)} ${v.words === 1 ? 'word' : 'words'}`].filter(Boolean).join(', '), h('span', { class: 'pp-at' }, time(v.at)), h('span', { class: 'pp-t' }, v.name || ''), h('span', { class: 'pp-w' }, o.num(v.words)));
      if (full?.open) for (const c of full.diff) put({ key: v.id + '/' + c.key, v, c }, 'scene', c.name + ', ' + since(c), h('span', { class: 'pp-t' }, c.name), h('span', { class: 'pp-w' }, !c.w && !c.order ? 'new' : !c.s && !c.order ? 'removed' : c.d == null ? '' : sign(c.d)));
    }
    lay(box, out.length ? out : [h('p', { class: 'pp-none' }, 'No versions yet.')]); const i = rows.findIndex((r) => r.key === key); on = -1; if (i < 0) { coming = false; then.hidden = true; foot.hidden = true; } choose(i, null);
  }
  function choose(i, into = 'nearest') { if (!rows.length) return; i = Math.max(0, Math.min(rows.length - 1, i)); on = i; mark(rows, on); const r = rows[on]; box.setAttribute('aria-activedescendant', r.el.id); if (into) r.el.scrollIntoView({ block: into }); }
  // A version opens on the chapter you are in, or on the first that differs.
  async function see() {
    const r = rows[on]; if (!r) return; let full = got.get(r.v.id); if (!full) { const mine = ++asked; try { full = await draft.version(r.v.id); } catch { o.say('This version could not be read.'); return; } got.set(r.v.id, full); if (mine !== asked || !open) return; }
    for (const [id, x] of got) x.open = id === r.v.id; full.diff = differ(full); const key = rows[on].key; draw(key); if (!full.diff.length) { page(null); foot.hidden = false; one.hidden = all.hidden = marks.hidden = true; o.announce?.('Nothing has changed since.'); return; }
    if (!r.c) o.announce?.('Changed since: ' + full.diff.map((x) => x.name).join(', ') + '.');
    const here = section(st(), indexAt(st(), st().selection.main.head)), c = r.c ? full.diff.find((x) => x.key === r.c.key) : full.diff.find((x) => x.n === here?.n) || full.diff.find((x) => !x.order) || full.diff[0]; page(c); foot.hidden = false; all.hidden = marks.hidden = false; one.hidden = !c || c.order || !c.w; shown = { full, c };
  }
  let shown = null;
  const draws = { picture: (p) => h('span', { class: 'picture' }, p.text), note: (p) => h('span', { class: 'ed-mark', title: p.text }), ref: (p) => h('span', { class: 'ed-ref' }, p.text), em: (p) => h('em', null, p.text), strong: (p) => h('strong', null, p.text), 'em strong': (p) => h('em', null, h('strong', null, p.text)) };
  function page(c) {
    if (!c) { then.replaceChildren(h('div', { class: 'then-in' }, h('p', { class: 'then-same' }, 'Nothing has changed since.'))); then.hidden = false; return; }
    const paint = (l) => l.parts.map((p) => { const x = draws[p.c]?.(p) || p.text; return p.op ? h(p.op < 0 ? 'del' : 'ins', null, x) : x; }), out = []; let before = '';
    if (!c.order) { const t = compare(c.w?.title || '', c.s ? c.s.title : c.w.title)[0]; out.push(h('div', { class: 'ed-opening' }, t ? paint(t) : c.name)); before = 'opening'; }
    for (const l of compare(c.then, c.now)) {
      const mixed = l.op && l.parts.some((p) => !p.op); if (mixed && out.length) out.at(-1).append(h(l.op < 0 ? 'del' : 'ins', { class: 'then-par' }, '¶'));
      out.push(h('div', { class: 'cm-line ed-' + l.kind + (l.kind === 'p' && before === 'p' && !c.order ? ' ind' : '') + (l.op < 0 && !mixed ? ' gone' : ''), dir: 'auto' }, paint(l))); before = l.kind;
    }
    then.replaceChildren(h('div', { class: 'then-in' + (c.order ? ' order' : '') }, ...out)); then.hidden = false; const first = then.querySelector('del, ins'); then.scrollTop = 0; if (first) then.scrollTop = Math.max(0, first.getBoundingClientRect().top - then.getBoundingClientRect().top - then.clientHeight * .3);
  }

  // ---- keeping and bringing back ----
  async function make() { keep.disabled = true; try { await draft.keep(name.value.trim()); name.value = ''; o.say('Kept.'); await load(); } catch { o.say('It could not be kept.'); } keep.disabled = false; if (open && document.activeElement === document.body) name.focus(); }
  async function bring(whole) {
    const { full, c } = shown || {}; if (!full || (!whole && !c?.w)) return; one.disabled = all.disabled = true;
    try { await draft.keep('Before bringing back'); } catch { o.say('Nothing was brought back: the words you have now could not be kept first.'); return; } finally { one.disabled = all.disabled = false; }
    const order = full.order.filter((e) => e.n != null); for (const e of order) if ((whole || e.n === c.n) && !draft.more.has(e.n)) draft.more.set(e.n, { summary: e.summary || '', target: e.target ?? null });
    const put = (t) => view.dispatch({ ...t, userEvent: 'structure.kept' }); if (whole) put(replace(st(), entries(full.order), full.texts)); else put(putBack(st(), { n: c.n, title: c.w.title || '', text: c.then, after: order.slice(0, order.findIndex((e) => e.n === c.n)).map((e) => e.n).reverse() }));
    const s = whole ? null : sections(st()).find((x) => x.kind === 'chapter' && x.n === c.n); close(); if (s) o.go(s.body); o.say(whole ? 'Brought back.' : `Brought back ${c.name}.`, { word: 'Undo', fn: () => { o.undo(); view.focus(); } });
  }

  box.addEventListener('click', (e) => { const r = e.target.closest('.pp-row')?._r; if (r) { choose(rows.indexOf(r)); see(); } });
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); make(); } });
  const step = (i) => { coming = true; choose(i); clearTimeout(wait); wait = setTimeout(() => open && see(), 90); };
  const keys = (e) => {
    const k = e.key, d = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[k], done = () => { e.preventDefault(); e.stopPropagation(); }; if (k === 'Escape') { done(); if (e.currentTarget === then) box.focus({ preventScroll: true }); else close(); return; }
    if (e.target !== box) return; if (d) { done(); step(then.hidden && !coming ? Math.max(0, on) : on + d); } else if (k === 'Home' || k === 'End') { done(); step(k === 'Home' ? 0 : rows.length - 1); } else if (k === 'Enter') { done(); if (then.hidden) step(Math.max(0, on)); else then.focus({ preventScroll: true }); }
  };
  el.addEventListener('keydown', keys); then.addEventListener('keydown', keys);
  function resize() { if (open) el.style.width = o.width() + 'px'; }
  function show(by) { from = by || null; open = true; el.hidden = false; got.clear(); rows = []; on = -1; coming = false; list = []; box.replaceChildren(); foot.hidden = true; resize(); load(); box.focus({ preventScroll: true }); }
  function close() { if (!open) return; open = false; asked++; clearTimeout(wait); el.hidden = then.hidden = true; then.replaceChildren(); shown = null; o.onClose(from); }
  return { el, show, close, resize, get open() { return open; }, destroy() { clearTimeout(wait); el.remove(); then.remove(); } };
}
