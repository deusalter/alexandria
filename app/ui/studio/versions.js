// History: the manuscript as it stood before. The days you wrote on and the versions you named stand in one line of time. What
// you choose shows what has changed since, in the page itself: what was taken out is struck through, what was put in is marked. A chapter or the whole comes back as one change, and one undo takes
// it away again; the words you leave behind are kept as a version first.
import { calm, closeButton, registerOverlay } from '../js/overlay.js';
import { h } from '../reader/set.js';
import { api } from '../js/archive.js';
import { formatCitationText, getCachedSourcesIndex, loadSourcesIndex } from '../js/cite-plain.js';
import { compare, same } from './diff.js';
import { makeTimeline } from './timeline.js';
import { bodyOf, entries, indexAt, nn, putBack, replace, section, sections, unheaded, wordsIn } from './text.js';

const day = (d) => { const a = typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d.trim()) ? new Date(d.trim() + 'T12:00:00') : new Date(d), b = new Date(), k = (x) => x.toDateString(), y = new Date(b); y.setDate(b.getDate() - 1); return k(a) === k(b) ? 'Today' : k(a) === k(y) ? 'Yesterday' : a.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(a.getFullYear() !== b.getFullYear() && { year: 'numeric' }) }); };
const time = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// o: { host, page, view, draft, width(), go(pos), nameOf(section), num(n), say(text, act), announce(words), undo(), onClose(from) }
export function makeVersions(o) {
  const { view, draft } = o, st = () => view.state; let open = false, list = [], strip = null, on = null, from = null, wanted = null, asked = 0, turn = 0, plain = false; const got = new Map();
  const heading = h('h2', { class: 'ht-head' }, 'History');
  const keepTrigger = h('button', { type: 'button', class: 'pp-keep-trigger', 'aria-expanded': 'false', onclick: () => openKeep() }, 'Keep this version');
  const headBar = h('div', { class: 'pp-top ht-top' }, heading, keepTrigger);
  const name = h('input', { type: 'text', class: 'pp-find', 'aria-label': 'Name for a version of the words as they are now', placeholder: 'Name', autocomplete: 'off' }), keep = h('button', { type: 'button', class: 'pp-keep', onclick: () => make() }, 'Keep');
  const newRow = h('div', { class: 'pp-new', hidden: true }, name, keep);
  const box = h('div', { class: 'vs-days' });
  const button = (word, fn) => h('button', { type: 'button', onclick: fn }, word), marks = button('Changes', () => { plain = !plain; marks.setAttribute('aria-pressed', String(!plain)); then.classList.toggle('plain', plain); }), one = button('Bring back', () => bring(false)), all = button('All of it', () => bring(true)); all.setAttribute('aria-label', 'Bring back all of it');
  marks.setAttribute('aria-pressed', 'true'); marks.title = 'Off: the words as they were'; const foot = h('div', { class: 'pp-foot', hidden: true }, marks, h('span', { class: 'pp-gapx' }), one, all);
  const closeBtn = closeButton(() => { const back = wanted?.back; close(); back?.(); }, { label: 'Close' });
  const el = calm(h('aside', { class: 'page-panel even desk-panel history', 'aria-label': 'History', tabindex: '-1', hidden: true }, headBar, newRow, box, foot, closeBtn), { from: 'left' }), then = h('div', { class: 'desk-then', hidden: true, tabindex: '0', role: 'region', 'aria-label': 'The chapter then and now' }); o.host.append(el); o.page.append(then);

  function openKeep() {
    keepTrigger.hidden = true;
    keepTrigger.setAttribute('aria-expanded', 'true');
    newRow.hidden = false;
    name.value = '';
    name.focus({ preventScroll: true });
  }
  function closeKeep(refocus = false) {
    newRow.hidden = true;
    keepTrigger.hidden = false;
    keepTrigger.setAttribute('aria-expanded', 'false');
    name.value = '';
    if (refocus && open) keepTrigger.focus({ preventScroll: true });
  }

  // ---- what differs from the present ----
  function differ(v) {
    const now = sections(st()).filter((s) => s.kind === 'chapter'), was = v.order.filter((e) => e.n != null), out = [], names = (l) => l.map((e) => (e.n != null && e.kind !== 'part' ? '' : '# ') + (e.title.trim() || 'Untitled')).join('\n\n');
    const order = names(entries(v.order)), here = names(sections(st())); if (order !== here) out.push({ key: 'order', name: 'Order and names', then: order, now: here, d: null, order: true });
    const put = (n, s, w) => { const text = w ? v.texts[nn(n)] ?? '' : '', body = s ? bodyOf(st(), s) : ''; if (s && w && same(text.trimEnd(), body.trimEnd()) && (s.title === (w.title || ''))) return;   // an empty line at the end is no change
      out.push({ key: n, n, s, w, then: text, now: body, name: s ? o.nameOf(s) : w.title.trim() || 'Chapter ' + n, d: wordsIn(unheaded(body, s?.title || '')) - wordsIn(unheaded(text, w?.title || '')) }); };
    for (const s of now) put(s.n, s, was.find((w) => w.n === s.n)); for (const w of was) if (!now.some((s) => s.n === w.n)) put(w.n, null, w); return out;
  }
  const sign = (d) => d > 0 ? '+' + o.num(d) : d < 0 ? '−' + o.num(-d) : '±0';
  const since = (c) => c.order ? 'changed' : !c.w ? 'new since' : !c.s ? 'removed since' : !c.d ? 'changed' : `${o.num(Math.abs(c.d))} ${Math.abs(c.d) === 1 ? 'word' : 'words'} ${c.d > 0 ? 'more' : 'fewer'} now`;
  async function load(key) {
    const mine = ++asked; await draft.save(); let l, wrote; try { [l, wrote] = await Promise.all([draft.versions(), draft.days().catch(() => null)]); } catch { if (open) { strip?.destroy(); strip = null; box.replaceChildren(h('p', { class: 'pp-none' }, 'The versions could not be read.')); } return; } if (mine !== asked || !open) return; list = l; const waiting = document.activeElement === el;
    if (!list.length && !wrote?.days?.length) { strip?.destroy(); strip = null; box.replaceChildren(h('p', { class: 'pp-none' }, 'No versions yet.')); if (waiting) keepTrigger.focus({ preventScroll: true }); o.announce?.('No versions yet.'); return; }
    const day = wanted?.day && !key ? 'd:' + wanted.day : null, want = day || [key, on].find((k) => list.some((v) => v.id === k)) || list[0]?.id; if (wanted) wanted.day = null;
    if (!strip) { strip = makeTimeline({ choose: (k) => see(k), num: o.num }); box.replaceChildren(strip.el); }
    strip.set(list, wrote?.days); const id = want ? strip.choose(want) : strip.choose('d:' + wrote.days.at(-1).day); if (!list.length) { foot.hidden = true; page(null); strip.beneath(h('p', { class: 'vs-same' }, 'No versions yet')); } if (waiting) line().focus({ preventScroll: true }); see(id, day ? wanted.n : undefined);   /* on the chapter you wrote first that day */
  }
  const line = () => box.querySelector('.ht-list');
  // Whether there is more of the chapters than you see. Their room changes when the foot comes, and with the window.
  const more = (el) => el.classList.toggle('long', el.scrollHeight > el.clientHeight + 2), room = new ResizeObserver((l) => { for (const x of l) more(x.target); });
  // A version opens on the chapter you are in, or on the first that differs. One that is as the text is now leaves the page as it is.
  async function see(id, key) {
    const mine = ++turn, v = list.find((x) => x.id === id); if (!v) { if (!list.length) strip.beneath(h('p', { class: 'vs-same' }, 'No versions yet')); return; } on = id; let full = got.get(id); one.disabled = all.disabled = !full;   // what can be brought back is always the version you have chosen
    if (!full) { try { full = await draft.version(id); } catch { if (mine === turn && open) { shown = null; page(null); foot.hidden = true; o.say('This version could not be read.'); } return; } got.set(id, full); if (got.size > 12) got.delete(got.keys().next().value); } if (mine !== turn || !open) return; one.disabled = all.disabled = false;
    const diff = differ(full), here = section(st(), indexAt(st(), st().selection.main.head)), c = diff.find((x) => x.key === key) || diff.find((x) => x.n === here?.n) || diff.find((x) => !x.order) || diff[0], again = box.contains(document.activeElement) && document.activeElement.matches('.vs-ch'); shown = { full, c };
    strip.beneath(h('div', { class: 'vs-in' }, h('p', { class: 'vs-when' }, `${day(v.at)}, ${time(v.at)}`), ...(diff.length ? [] : [h('p', { class: 'vs-same' }, 'As it is now')]), ...diff.map((x) => h('button', { type: 'button', class: 'vs-ch', 'aria-label': x.name + ', ' + since(x), 'aria-pressed': String(x === c), onclick: () => see(id, x.key) }, h('span', { class: 'pp-t' }, x.name), h('span', { class: 'pp-w' }, !x.w && !x.order ? 'new' : !x.s && !x.order ? 'removed' : x.d == null ? '' : sign(x.d))))));
    const its = box.querySelector('.vs-ch[aria-pressed=true]'), under = box.querySelector('.ht-beneath'); more(under); room.disconnect(); room.observe(under); if (again) its?.focus({ preventScroll: true });
    if (its) under.scrollTop = its.offsetTop + its.offsetHeight > under.clientHeight - its.offsetHeight ? its.offsetTop - under.clientHeight / 2 : 0; page(c); foot.hidden = !c; one.hidden = !c || c.order || !c.w;
    if (!key) o.announce?.(diff.length ? 'Changed since: ' + diff.map((x) => x.name).join(', ') + '.' : 'Nothing has changed since.');
  }
  let shown = null;
  const own = (k) => k === 'q' || k === 'li', special = { picture: (p) => h('span', { class: 'picture' }, p.text), note: (p) => h('span', { class: 'ed-mark', title: p.text }), ref: (p) => h('span', { class: 'ed-ref' }, p.text), cite: (p) => h('span', { class: 'ed-cite' }, formatCitationText(p.text)) };
  const dress = (p) => {
    if (!p.c) return p.text;
    if (special[p.c]) return special[p.c](p);
    let node = p.text;
    for (const k of p.c.split(' ')) {
      if (k === 'em') node = h('em', null, node);
      else if (k === 'strong') node = h('strong', null, node);
      else if (k === 'u') node = h('u', null, node);
      else if (k === 'mark') node = h('mark', null, node);
      else if (k === 'strike') node = h('s', null, node);
      else if (k === 'sc') node = h('span', { class: 'sc' }, node);
    }
    return node;
  };
  function page(c) {
    if (!c) { then.hidden = true; then.replaceChildren(); return; }
    const paint = (l) => l.parts.map((p) => { const x = dress(p); return p.op ? h(p.op < 0 ? 'del' : 'ins', null, x) : x; }), out = []; let before = '';
    if (!c.order) { const t = compare(c.w?.title || '', c.s ? c.s.title : c.w.title, true)[0]; out.push(h('div', { class: 'ed-opening' }, t ? paint(t) : c.name)); before = 'opening'; }
    const [then0, now0] = c.order ? [c.then, c.now] : [unheaded(c.then, c.w?.title || ''), unheaded(c.now, c.s?.title || '')];
    for (const l of compare(then0, now0, !!c.order)) {
      const mixed = l.op && l.parts.some((p) => !p.op); if (mixed && out.length) out.at(-1).append(h(l.op < 0 ? 'del' : 'ins', { class: 'then-par' }, '¶'));
      const apart = own(l.kind) ? before !== l.kind && ['p', 'h', 'q', 'li'].includes(before) : l.kind === 'p' && own(before), sign = l.sign && h('span', { class: 'ed-before' + (l.sign === '•' ? ' ed-dot' : '') }, l.sign), digits = /^\d*/.exec(l.sign || '')[0].length;   // a list stands as on the page (setting.js)
      out.push(h('div', { class: 'cm-line ed-' + l.kind + (l.deep ? ' deep' + l.deep : '') + (l.kind === 'p' && before === 'p' && !c.order ? ' ind' : apart && !c.order ? ' apart' : '') + (l.op < 0 && !mixed ? ' gone' : l.op > 0 && !mixed ? ' come' : ''), style: digits ? `--sign: ${digits > 2 ? `calc(${digits}ch + .62em)` : '1.8em'}` : null, dir: 'auto' }, l.deep ? h('span', { class: 'ed-indent' }) : null, sign && (l.op ? h(l.op < 0 ? 'del' : 'ins', null, sign) : sign), paint(l))); before = l.kind;
    }
    then.replaceChildren(h('div', { class: 'then-in' + (c.order ? ' order' : '') }, ...out)); then.hidden = false; const first = then.querySelector('del, ins'); then.scrollTop = 0; if (first) then.scrollTop = Math.max(0, first.getBoundingClientRect().top - then.getBoundingClientRect().top - then.clientHeight * .3);
  }

  // ---- keeping and bringing back ----
  async function make() {
    keep.disabled = true;
    try {
      const v = await draft.keep(name.value.trim());
      closeKeep(false);
      o.say('Kept.');
      await load(v?.id);
      if (open && (document.activeElement === document.body || !el.contains(document.activeElement))) (line() || keepTrigger).focus({ preventScroll: true });
    } catch {
      o.say('It could not be kept.');
      if (open && !newRow.hidden) name.focus({ preventScroll: true });
    }
    keep.disabled = false;
  }
  async function bring(whole) {
    const { full, c } = shown || {}; if (!full || (!whole && !c?.w)) return; one.disabled = all.disabled = true;
    try { await draft.keep('Before bringing back', { before: full.version.id, ...(!whole && { n: c.n }) }); } catch { o.say('Nothing was brought back: the words you have now could not be kept first.'); return; } finally { one.disabled = all.disabled = false; }
    const order = full.order.filter((e) => e.n != null); for (const e of order) if ((whole || e.n === c.n) && !draft.more.has(e.n)) draft.more.set(e.n, { summary: e.summary || '', target: e.target ?? null });
    const put = (t) => view.dispatch({ ...t, userEvent: 'structure.kept' }); if (whole) put(replace(st(), entries(full.order), full.texts)); else put(putBack(st(), { n: c.n, title: c.w.title || '', text: c.then, after: order.slice(0, order.findIndex((e) => e.n === c.n)).map((e) => e.n).reverse() }));
    const s = whole ? null : sections(st()).find((x) => x.kind === 'chapter' && x.n === c.n); close({ stay: true }); if (s) o.go(s.body); o.say(whole ? 'Brought back.' : `Brought back ${c.name}.`, { word: 'Undo', fn: () => { o.undo(); view.focus(); } });
  }

  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); make(); } });
  // From the line you chose, Enter goes to its chapters, and from a chapter into its text; Escape comes back the same way.
  const keys = (e) => {
    const k = e.key, at = e.target, done = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape') {
      done();
      if (!newRow.hidden && (newRow.contains(at) || at === el)) { closeKeep(true); return; }
      if (e.currentTarget === then) (box.querySelector('.vs-ch[aria-pressed=true]') || line())?.focus({ preventScroll: true });
      else if (at.matches?.('.vs-ch')) line()?.focus({ preventScroll: true });
      else { const back = wanted?.back; close(); back?.(); }
      return;
    }
    if (!at.matches?.('.vs-ch')) return; if (k === 'Enter' && at.getAttribute('aria-pressed') === 'true') { done(); then.focus({ preventScroll: true }); } else if (k === 'ArrowDown' || k === 'ArrowUp') { done(); const to = k === 'ArrowDown' ? at.nextElementSibling : at.previousElementSibling; if (to?.matches('.vs-ch')) { to.focus(); to.click(); } }
  };
  box.addEventListener('keydown', (e) => { const its = e.key === 'Enter' && e.target === line() && box.querySelector('.vs-ch[aria-pressed=true]'); if (its) { e.preventDefault(); e.stopPropagation(); its.focus({ preventScroll: true }); } }, true);
  el.addEventListener('keydown', keys); then.addEventListener('keydown', keys);
  let closeOpts = null;
  function shut(focusBack = true, { reason = 'program', event = null, stay = false } = {}) {
    if (!open) return;
    let clickedPos = null;
    if (reason === 'outside-page' && event?.button === 0 && then.hidden && event.target?.closest?.('.writing-page .cm-content')) {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos != null) clickedPos = pos;
    }
    open = false; asked++; turn++; closeKeep(false); strip?.destroy(); strip = null; el.hidden = then.hidden = true; then.replaceChildren(); shown = null;
    const outside = reason === 'outside-control' || reason === 'outside-page' || reason === 'replace';
    o.onClose(focusBack ? from : null, { focus: clickedPos != null ? false : focusBack, stay: Boolean(stay || outside || clickedPos != null) });
    if (clickedPos != null) {
      view.dispatch({ selection: { anchor: clickedPos } });
      view.focus();
    }
  }
  const reg = registerOverlay({ el, group: 'panel', dismissOutside: true, ignoreOutside: (target) => !then.hidden && then.contains(target), handleFocus: false, isOpen: () => open, onClose: ({ reason, event }) => { const opts = closeOpts; closeOpts = null; shut(reason !== 'outside-control', { reason, event, ...opts }); } });
  function resize() { if (open) el.style.width = o.width() + 'px'; }
  function show(by, more = null) { from = by || null; wanted = more; open = true; closeKeep(false); el.hidden = false; reg.open({ from }); got.clear(); on = null; list = []; strip?.destroy(); strip = null; box.replaceChildren(); foot.hidden = true; resize(); load(); el.focus({ preventScroll: true }); if (!getCachedSourcesIndex()?.size) loadSourcesIndex(api).then((idx) => { if (idx?.size && open && shown?.c) page(shown.c); }); }
  function close(opts) { if (!open) return; closeOpts = opts || null; if (!reg.close({ reason: 'program' })) { const o2 = closeOpts; closeOpts = null; shut(true, o2 || undefined); } }
  function dismiss() { const back = wanted?.back; close(); back?.(); }
  return { el, then, show, close, dismiss, resize, get open() { return open; }, get covers() { return open && !then.hidden; }, destroy() { reg.destroy(); open = false; room.disconnect(); strip?.destroy(); el.remove(); then.remove(); } };
}
