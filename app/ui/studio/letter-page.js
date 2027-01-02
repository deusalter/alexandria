// A letter about your book, beside the pages it is about: #studio/<id>/letters, …/letters/<letter>, …/letters/after.
//
// At the left your pages as they are now, with what was said of them in their margin, in the signs of a proof: dots under words that
// should stand, a wave under words that do not come off, a stroke where less would do, a caret where more would. At the very left
// runs a thread: how a stranger went through these pages who had been told nothing. At the right the letter, and under it the talk.
import { curly, h, shape } from '../js/dom.js';
import { openMenu } from '../js/menu.js';
import { proseBlocksOf } from './front.js';
import { nn, UNTITLED } from './basics.js';
import { placeIn } from './laid.js';
import { renderFormattedInline } from './table-plan.js';
import { aboutOf, around, beginning, doing, drawn, nameOf, paragraphs, pressed, shortName, standing, UNSAID, whenOf } from './letter-words.js';

const KIND = { works: 'Let it stand', fails: 'Does not come off', more: 'More', less: 'Less', open: 'A question' };
const SETTLED = { meant: 'Meant', left: 'Set aside', done: 'Done', withdrawn: 'Taken back' };
const FELT = { held: 'held', lost: 'lost', drifting: 'drifting', struck: 'struck', doubting: 'in doubt' };
// The signs, each in a square of sixteen.
const SIGN = { works: 'M2 12.5h.01M6 12.5h.01M10 12.5h.01M14 12.5h.01M4.5 6.5l2.4 2.6 4.8-6', fails: 'M1.5 9q1.6-4 3.2 0t3.2 0 3.2 0 3.2 0', more: 'M2.5 13L8 4.5 13.5 13', less: 'M3 13.2c5 .6 9.400-3.600 8-7.700C9.900 2.300 5.800 3.200 6.300 6.300c.5 3 4.700 3.300 7.200-.8', open: 'M5 5.600c.1-3.600 6.200-3.400 6 .1-.1 2.300-3 2.400-3 5M8 13.600h.01' };
const sign = (kind) => { const s = shape('svg', { class: 'lt-sign', viewBox: '0 0 16 16', 'aria-hidden': 'true' }); s.append(shape('path', { d: SIGN[kind] || SIGN.open })); return s; };
const WIDE = 1120, GAP = 14;

export function mountLetters(host, route, ctx) {
  const [id, , rest = ''] = String(route.arg || '').split('/'), at = `/api/manuscripts/${encodeURIComponent(id)}`;
  const reads = new AbortController(), get = (url) => ctx.api('GET', url, null, { signal: reads.signal }), agents = ctx.agents;
  let dead = false, draft = null, letters = [], it = null, entries = [], here = null, tab = rest === 'after' ? 'after' : 'letter', asking = null;
  let open = null, spot = null, shown = null, toCome = '', behind = false, answering = null, unsent = '', timer = 0, problem = '', laid = 0;

  const sheet = h('section', { class: 'lt-sheet', 'aria-label': 'Your pages', tabindex: '0' }), side = h('section', { class: 'lt-side' }), head = h('header', { class: 'sf-head lt-head' });
  const body = h('div', { class: 'lt-body' }, sheet, side), root = h('div', { class: 'page studio studio-front studio-letters even', tabindex: '-1', 'data-ms': id }, head, body);
  host.append(root);

  const chapters = () => draft?.manuscript?.chapters || [], byN = (n) => chapters().find((c) => Number(c.n) === Number(n));
  const textOf = (n) => String(draft?.texts?.[nn(n)]?.text || '').replace(/\r\n?/g, '\n'), who = () => (it ? nameOf(it, agents) : '');
  const written = () => chapters().filter((c) => textOf(c.n).trim());
  const nowN = () => { const kept = Number(ctx.store.get('place.' + id, null)?.n) || Number(String(ctx.store.get('last.studio', '') || '').split('/')[1]); return byN(kept) && textOf(kept).trim() ? kept : Number(written().at(-1)?.n) || null; };
  const say = (e) => { problem = String(e?.message || e || 'That did not work.'); ctx.announce?.(problem); drawSide(); };
  const send = async (method, path, data) => { const got = await ctx.api(method, `${at}${path}`, data); if (dead) return null; if (got?.letter) take(got.letter); return got; };
  const take = (letter) => { problem = ''; if (!it || it.id === letter.id) it = letter; const i = letters.findIndex((l) => l.id === letter.id); if (i >= 0) letters[i] = { ...letters[i], state: letter.state, step: letter.step, seen: letter.seen !== false }; drawAll(); watch(); };

  /** Whose letter lies open, for the colour of what is said. */
  const agentNow = () => (it && tab === 'letter' && !asking ? (it.cold ? 'stranger' : it.agent) : '');

  // ---------- your pages ----------

  const remarks = () => (it?.reading?.remarks || []).filter((r) => r.there), moments = () => (it?.moments || []).filter((m) => m.there);
  let marks = new Map(); // id -> { els, el (beside the page), what }
  function drawSheet() {
    const keep = sheet.scrollTop, ns = tab === 'after' ? [shown && byN(shown) ? shown : nowN()] : asking ? [asking.chapters[0] || nowN()] : it?.about.chapters || [nowN()], flow = h('div', { class: 'lt-flow' }), text = h('div', { class: 'lt-text' }), margin = h('div', { class: 'lt-margin' });
    const at2 = sheet.contains(document.activeElement) ? document.activeElement.closest('[data-id], [data-of]') : null, held = at2?.dataset.of || at2?.dataset.id, knot = at2?.matches('.lt-knot'); // drawn anew, the place you are at stays
    marks = new Map(); sheet.dataset.agent = agentNow();
    for (const n of (asking ? asking.chapters : ns).filter((x) => byN(x))) {
      const c = byN(n), i = chapters().indexOf(c), raw = textOf(n);
      text.append(h('h2', { class: 'lt-ch' }, h('span', { class: 'sf-ch-no' }, String(i + 1)), h('span', { class: 'sf-ch-title' }, c.title?.trim() || `Chapter ${i + 1}`)));
      for (const b of proseBlocksOf(raw).blocks) text.append(h('p', { class: 'sf-p', 'data-n': n, 'data-from': b.rawFrom, 'data-to': b.rawTo }, renderFormattedInline(b.raw)));
    }
    flow.append(text, margin); sheet.replaceChildren(flow);
    if (tab === 'letter' && !asking && it) for (const [x, kind] of [...remarks().map((r) => [r, 'r']), ...moments().map((m) => [m, 'm'])].sort(([a], [b]) => ns.indexOf(a.n) - ns.indexOf(b.n) || a.place.at - b.place.at)) mark(text, margin, x, kind); // in the order of the page, for whoever goes by keys
    if (tab === 'after') for (const e of entries.filter((y) => y.place && ns.includes(y.n))) mark(text, margin, { id: e.id, n: e.n, place: e.place, kind: 'works', state: 'meant' }, 'e');
    sheet.scrollTop = keep; lay(); if (held) { if (knot) knotOf(held)?.focus({ preventScroll: true }); else focusOn(held); }
    requestAnimationFrame(() => { if (!dead) lay(); });
  }
  const paragraphAt = (text, n, where) => [...text.querySelectorAll(`.sf-p[data-n="${n}"]`)].find((p) => where >= Number(p.dataset.from) && where < Number(p.dataset.to) + 1);
  function mark(text, margin, x, kind) {
    const p = paragraphAt(text, x.n, x.place.at); if (!p) return;
    const span = Math.max(1, Number(p.dataset.to) - Number(p.dataset.from)), where = standing(p, x.place.words, (x.place.at - Number(p.dataset.from)) / span);
    if (!where) return;
    const els = kind === 'm' ? around(p, { from: where.from, to: Math.min(where.to, where.from + 1) }, () => h('span', { class: 'lt-at' })) : around(p, where, () => h('span', { class: 'lt-w', 'data-kind': x.kind, 'data-state': x.state, 'data-of': x.id, onclick: (e) => { e.stopPropagation(); press(x, kind); } }));
    const el = kind === 'r' ? remark(x) : kind === 'm' ? moment(x) : null;
    if (el) margin.append(el);
    marks.set(x.id, { els, el, what: x, kind, p });
  }
  function remark(r) {
    const on = open === r.id, says = curly(r.says), first = beginning(says), more = says.slice(first.length).trim(), settled = SETTLED[r.state];
    const words = h('button', { type: 'button', class: 'lt-r-says', 'aria-expanded': String(on), 'aria-label': `${KIND[r.kind]}: ${first}`, onclick: () => show(on ? null : r.id) }, sign(r.kind), h('span', null, on ? says : first));
    const mine = entries.find((e) => e.from?.letter === it.id && e.from?.remark === r.id);
    return h('article', { class: `lt-r${on ? ' is-open' : ''}${more && !on ? ' has-more' : ''}`, 'data-id': r.id, 'data-kind': r.kind, 'data-state': r.state }, words,
      on && r.against ? h('p', { class: 'lt-r-against' }, curly(r.against)) : null,
      settled && (on || mine) ? h('p', { class: 'lt-r-state' }, mine && r.state === 'meant' ? mine.says : settled) : null,
      on ? answering?.meant === r.id ? meantLine(r) : h('p', { class: 'lt-acts' }, r.state === 'open'
        ? [act('This is meant', () => { answering = { meant: r.id }; drawSheet(); sheet.querySelector('.lt-meant')?.focus(); }), act('Set aside', () => settle(r, 'left')), r.kind === 'works' ? null : act('Done', () => settle(r, 'done')), act('Answer', () => { answering = { remark: r.id }; drawSide(); side.querySelector('.lt-answer')?.focus(); })]
        : [act('Open again', () => settle(r, 'open')), act('Answer', () => { answering = { remark: r.id }; drawSide(); side.querySelector('.lt-answer')?.focus(); })]) : null);
  }
  const press = (x, kind) => { if (kind === 'e') { spot = x.id; lay(); } else show(x.id, true); };
  const act = (label, fn) => h('button', { type: 'button', onclick: fn }, label);
  const settle = (r, state, says) => send('PATCH', `/letters/${it.id}/remarks/${r.id}`, { state, ...(says && { says }) }).then(() => { answering = null; return readEntries(); }).then(() => { if (!dead) drawSheet(); }).catch(say);
  function meantLine(r) {
    const line = grows(h('textarea', { class: 'lt-meant', rows: 1, 'aria-label': 'What is meant', placeholder: 'What is meant?' }), (text) => settle(r, 'meant', text), () => { answering = null; drawSheet(); focusOn(r.id); });
    return h('div', { class: 'lt-mean' }, line, h('p', { class: 'lt-acts' }, act('Keep', () => settle(r, 'meant', line.value.trim())), act('Cancel', () => { answering = null; drawSheet(); focusOn(r.id); })));
  }
  const moment = (m) => h('article', { class: `lt-r lt-m${open === m.id ? ' is-open' : ''}`, 'data-id': m.id, 'data-felt': m.state }, h('button', { type: 'button', class: 'lt-r-says', onclick: () => show(open === m.id ? null : m.id) }, h('span', null, open === m.id ? curly(m.says) : beginning(curly(m.says)))));

  /** What stands beside the page stands at the height of its words, and makes room for its neighbours. The thread runs down at the left. */
  function lay() {
    const flow = sheet.querySelector('.lt-flow'); if (!flow || !sheet.clientWidth) return;
    const narrow = body.clientWidth < WIDE || !marks.size; body.classList.toggle('is-narrow', narrow); body.classList.toggle('is-single', body.clientWidth < 820);
    const top = flow.getBoundingClientRect().top, heightOf = (m) => m.els[0].getBoundingClientRect().top - top;
    const margin = flow.querySelector('.lt-margin'), all = [...marks.values()].filter((m) => m.el), cold = Boolean(it?.cold);
    for (const m of all) { const on = open === m.what.id; m.el.hidden = (narrow && !on) || (m.kind === 'm' && !cold && !on); if (narrow) { m.el.style.top = ''; if (m.p.nextElementSibling !== m.el) m.p.after(m.el); } else if (m.el.parentElement !== margin) margin.append(m.el); }
    if (!narrow) {
      const list = all.filter((m) => !m.el.hidden).map((m) => ({ m, want: heightOf(m), h: m.el.offsetHeight })).sort((a, b) => a.want - b.want), i = Math.max(0, list.findIndex((x) => x.m.what.id === open));
      for (let k = 0; k < list.length; k++) list[k].y = list[k].want;
      for (let k = i + 1; k < list.length; k++) list[k].y = Math.max(list[k].want, list[k - 1].y + list[k - 1].h + GAP);
      for (let k = i - 1; k >= 0; k--) list[k].y = Math.min(list[k].want, list[k + 1].y - list[k].h - GAP);
      if (list.length && list[0].y < 0) { list[0].y = 0; for (let k = 1; k < list.length; k++) list[k].y = Math.max(list[k].y, list[k - 1].y + list[k - 1].h + GAP); }
      for (const x of list) x.m.el.style.top = `${Math.round(x.y)}px`;
      const last = list.at(-1); flow.style.minHeight = last ? `${Math.ceil(last.y + last.h + 24)}px` : '';
    } else flow.style.minHeight = '';
    thread(flow, top);
    for (const m of marks.values()) {
      for (const e of m.els) e.classList.toggle('is-on', open === m.what.id || spot === m.what.id);
      if (m.kind !== 'r') continue;
      // With nothing in the margin the words themselves are what you go to by keys.
      const e = m.els[0], on = narrow && open !== m.what.id;
      if (on) { e.tabIndex = 0; e.setAttribute('role', 'button'); e.setAttribute('aria-label', `${m.what.place.words}. ${KIND[m.what.kind]}`); } else for (const a of ['tabindex', 'role', 'aria-label']) e.removeAttribute(a);
    }
    laid++;
  }
  function thread(flow, top) {
    const old = flow.querySelector('.lt-thread'), held = old?.contains(document.activeElement) && document.activeElement.dataset.id; old?.remove();
    const on = [...marks.values()].filter((m) => m.kind === 'm').map((m) => { const r = m.els[0].getBoundingClientRect(); return { m: m.what, y: r.top - top + r.height / 2 }; }).sort((a, b) => a.y - b.y);
    if (!on.length) return;
    const text = flow.querySelector('.lt-text'), from = (text.querySelector('.sf-p')?.getBoundingClientRect().top || top) - top + 6, to = text.getBoundingClientRect().bottom - top - 4, box = h('div', { class: 'lt-thread', role: 'group', 'aria-label': `How ${UNSAID.toLowerCase()} went through these pages` }), svg = shape('svg', { width: 24, height: Math.ceil(to + 4), 'aria-hidden': 'true' });
    const seg = (a, b, felt) => { if (b - a > 1) svg.append(shape('path', { class: 'lt-run', 'data-felt': felt, d: `M12 ${a.toFixed(1)}V${b.toFixed(1)}` })); };
    seg(from, on[0].y - 7, 'held');
    on.forEach((x, i) => { seg(x.y + 7, (on[i + 1]?.y ?? to + 7) - 7, x.m.state); box.append(h('button', { type: 'button', class: 'lt-knot', 'data-id': x.m.id, 'data-felt': x.m.state, 'aria-label': `${FELT[x.m.state] || x.m.state}: ${x.m.says}`, 'aria-pressed': String(open === x.m.id), style: { top: `${Math.round(x.y - 12)}px` }, onclick: () => show(open === x.m.id ? null : x.m.id) })); });
    box.prepend(svg); flow.prepend(box); if (held) knotOf(held)?.focus({ preventScroll: true });
  }
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function bring(m) { const r = m.els[0].getBoundingClientRect(), s = sheet.getBoundingClientRect(); if (body.classList.contains('is-single')) { m.els[0].scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' }); return; } if (r.top < s.top + 60 || r.bottom > s.bottom - 120) sheet.scrollBy({ top: r.top - s.top - s.height * 0.32, behavior: calm() ? 'auto' : 'smooth' }); }
  const knotOf = (x) => sheet.querySelector(`.lt-knot[data-id="${CSS.escape(x)}"]`);
  /** To what is said, or where it is put away, to what opens it again. */
  const focusOn = (x) => { const m = marks.get(x); if (m) (m.el && !m.el.hidden ? m.el.querySelector('button') : m.kind === 'm' ? knotOf(x) : m.els[0])?.focus({ preventScroll: true }); };
  function show(x, far = false) { const was = open; open = x; if (answering?.meant && answering.meant !== x) answering = null; redraw(was); redraw(x); lay(); const m = marks.get(x); if (m) { bring(m); if (!far || !m.el?.contains(document.activeElement)) focusOn(x); } else if (was) focusOn(was); }
  function redraw(x) { const m = marks.get(x); if (!m?.el) return; const el = m.kind === 'r' ? remark(m.what) : moment(m.what); m.el.replaceWith(el); m.el = el; }

  // ---------- the letter ----------

  /** A quotation in the letter leads to its words on the page, when they still stand there. */
  function find(quote) {
    for (const p of sheet.querySelectorAll('.lt-text .sf-p')) {
      if (!standing(p, quote)) continue;
      return () => { for (const e of sheet.querySelectorAll('.lt-here')) e.replaceWith(...e.childNodes); p.normalize(); const where = standing(p, quote), els = where ? around(p, where, () => h('span', { class: 'lt-here' })) : []; if (els.length) bring({ els }); lay(); };
    }
    return null;
  }
  const tabs = () => h('nav', { class: 'lt-tabs', 'aria-label': 'Letters' },
    h('a', { href: it ? `#studio/${id}/letters/${it.id}` : `#studio/${id}/letters`, 'aria-current': tab === 'letter' ? 'page' : null, onclick: (e) => { e.preventDefault(); turn('letter'); } }, 'Letter'),
    h('a', { href: `#studio/${id}/letters/after`, 'aria-current': tab === 'after' ? 'page' : null, onclick: (e) => { e.preventDefault(); turn('after'); } }, 'What it is after'));
  function turn(to) { if (tab === to && !asking) return; tab = to; asking = to === 'letter' && !it ? begun() : null; open = null; answering = null; ctx.push?.(to === 'after' ? `#studio/${id}/letters/after` : `#studio/${id}/letters${it ? `/${it.id}` : ''}`); sheet.scrollTop = 0; drawAll(); }

  function drawSide() {
    if (dead) return; behind = false;
    const on = document.activeElement, cls = side.contains(on) && on.className, at2 = on?.selectionStart, keep = side.scrollTop;
    side.dataset.agent = agentNow();
    side.replaceChildren(tabs(), ...(asking ? askPart() : tab === 'after' ? afterPart() : letterPart()), problem ? h('p', { class: 'lt-problem', role: 'alert' }, problem) : '');
    side.scrollTop = keep;
    if (cls) { const again = side.querySelector(`textarea.${cls.split(' ')[0]}`); if (again) { again.focus({ preventScroll: true }); if (at2 != null) again.setSelectionRange(at2, at2); } }
  }
  function letterPart() {
    const name = who(), about = aboutOf(it, chapters()), busy = it.state === 'running', out = [];
    out.push(h('p', { class: 'lt-who' }, busy ? `${name} · ${about}` : `${name} read ${about} · ${whenOf(it.ended || it.date)}`));
    if (it.ask) out.push(h('p', { class: 'lt-you' }, it.ask));
    if (busy) out.push(h('p', { class: 'lt-doing', role: 'status' }, doing(it, name)), h('p', { class: 'lt-acts' }, act('Stop', () => send('POST', `/letters/${it.id}/stop`).catch(say))));
    else if (it.state === 'stopped') out.push(h('p', { class: 'lt-stopped' }, it.problem || 'It was stopped.'), h('p', { class: 'lt-acts' }, act('Go on', () => send('POST', `/letters/${it.id}/go-on`).catch(say))));
    else if (it.cold) out.push(h('div', { class: 'lt-letter' }, [['What happens', it.account?.going_on], ['Who', it.account?.who], ['What it is about', it.account?.about], ['What stays', it.account?.stays]].filter((x) => x[1]).flatMap(([name2, t]) => [h('h3', null, name2), h('p', null, curly(t))])));
    else {
      out.push(h('div', { class: 'lt-letter' }, drawn(it.letter, find)));
      const gone = (it.reading?.remarks || []).filter((r) => !r.there && r.state === 'open');
      if (gone.length) out.push(h('div', { class: 'lt-gone' }, gone.map((r) => h('p', null, h('s', null, `“${r.place.words}”`), ' ', beginning(curly(r.says))))));
      out.push(talkPart(name));
    }
    if (!busy) out.push(h('p', { class: 'lt-ways' }, act('Have it read again', () => ask())));
    const others = letters.filter((l) => l.id !== it.id);
    if (others.length) out.push(h('ol', { class: 'lt-others', 'aria-label': 'Other letters' }, others.map((l) => h('li', null, h('a', { href: `#studio/${id}/letters/${l.id}` }, h('b', { 'data-agent': l.cold ? 'stranger' : l.agent }, nameOf(l, agents)), ` ${aboutOf(l, chapters())}`, h('time', { datetime: l.date }, whenOf(l.ended || l.date)))))));
    return out;
  }
  function talkPart(name) {
    const quoted = (t) => { const r = t.remark && it.reading.remarks.find((x) => x.id === t.remark); return r ? h('button', { type: 'button', class: 'lt-of', onclick: () => show(r.id) }, `“${r.place.words.length > 90 ? r.place.words.slice(0, r.place.words.lastIndexOf(' ', 84)) + '…' : r.place.words}”`) : null; };
    const turns = (it.talk || []).map((t, i, all) => (t.by === 'you' ? h('div', { class: 'lt-t is-yours' }, quoted(t), paragraphs(t.text).map((p) => h('p', null, p)))
      : h('div', { class: 'lt-t', 'data-agent': t.by }, t.by !== it.agent ? h('p', { class: 'lt-who' }, shortName(agents, t.by)) : null, t.state === 'running' ? h('p', { class: 'lt-doing', role: 'status' }, `${shortName(agents, t.by)} is thinking.`) : t.state === 'stopped' ? h('p', { class: 'lt-stopped' }, t.problem || 'It was stopped.') : drawn(t.text, find), t.meant && i === all.length - 1 && !entries.some((e) => e.says === t.meant) ? h('p', { class: 'lt-hears' }, t.meant, ' ', act('Keep this', () => ctx.api('POST', `${at}/poetics`, { says: t.meant, ...(it.about.chapters.length === 1 && { n: it.about.chapters[0] }) }).then(readEntries).then(() => drawSide()).catch(say))) : null)));
    const running = (it.talk || []).some((t) => t.state === 'running'), of = answering?.remark && it.reading.remarks.find((r) => r.id === answering.remark);
    const line = grows(h('textarea', { class: 'lt-answer', rows: 1, 'aria-label': `Answer ${name}`, placeholder: `Answer ${name}`, oninput: (e) => { unsent = e.target.value; } }), (text) => { if (running || !text) return; const remark = of?.id; unsent = ''; answering = null; send('POST', `/letters/${it.id}/say`, { text, ...(remark && { remark }) }).catch((e) => { unsent = text; say(e); }); });
    line.value = unsent;
    return h('div', { class: 'lt-talk' }, turns, running ? h('p', { class: 'lt-acts' }, act('Stop', () => send('POST', `/letters/${it.id}/stop`).catch(say))) : h('div', { class: 'lt-write' }, of ? h('p', { class: 'lt-of' }, `“${of.place.words}”`, h('button', { type: 'button', class: 'lt-x', 'aria-label': 'Answer the whole letter', onclick: () => { answering = null; drawSide(); side.querySelector('.lt-answer')?.focus(); } }, '×')) : null, line));
  }
  /** A line that grows as you write. Enter is done, Shift and Enter a new line, Esc leaves it. */
  function grows(t, done, away = null) {
    t.addEventListener('input', () => lay());
    t.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); done(t.value.trim()); } else if (e.key === 'Escape' && away) { e.preventDefault(); e.stopPropagation(); away(); } });
    return t;
  }

  // ---------- asking ----------

  const begun = (n = Number(route.query?.get?.('ask')) || nowN()) => ({ agent: ctx.store.get('letters.agent', null), cold: false, chapters: n && byN(n) ? [n] : written().slice(0, 1).map((c) => Number(c.n)), ask: '' });
  async function ask() { asking = begun(it?.about.chapters.length === 1 ? it.about.chapters[0] : undefined); open = null; problem = ''; drawAll(); await plan(); side.querySelector('.lt-begin')?.focus({ preventScroll: true }); }
  async function plan() {
    if (!here) here = await agents.here().catch(() => agents.ids);
    if (dead || !asking) return;
    if (!here.includes(asking.agent)) asking.agent = here[0] || null;
    asking.plan = asking.agent && asking.chapters.length ? await ctx.api('POST', `${at}/letters/plan`, { agent: asking.agent, about: { chapters: asking.chapters }, cold: asking.cold }).catch((e) => ({ no: e.message })) : null;
    if (!dead && asking) drawSide();
  }
  function askPart() {
    if (!written().length) return [h('p', { class: 'lt-doing' }, 'There are no words here yet.')];
    if (here && !here.length) return [h('p', { class: 'lt-doing' }, 'No agent is set up.'), h('p', { class: 'lt-ways' }, act('Settings', () => ctx.go('#settings/agents')))];
    const pick = (label, items, name) => { const b = pressed('lt-pick', () => openMenu(b, items, { within: root, label: name }), { 'aria-haspopup': 'menu', 'aria-label': `${name}: ${label}` }, label); return b; }, set = (x) => { Object.assign(asking, x, { plan: null }); drawAll(); plan(); };
    const all = written().map((c) => Number(c.n)), mine = asking.chapters, last = mine.at(-1), upTo = all.slice(0, all.indexOf(last) + 1), named = (ns) => aboutOf({ about: { chapters: ns } }, chapters()), same = (a) => a.join() === mine.join();
    const which = [...all.map((n) => ({ label: named([n]).slice(1, -1), on: same([n]), act: () => set({ chapters: [n] }) })), ...(upTo.length > 1 ? [null, { label: `Everything up to ${named([last])}`, on: same(upTo), act: () => set({ chapters: upTo }) }] : []), ...(all.length > 1 && upTo.length !== all.length ? [{ label: 'The whole draft', on: same(all), act: () => set({ chapters: all }) }] : [])];
    const name = shortName(agents, asking.agent || here?.[0]), no = asking.plan?.no || (asking.plan?.tooLong ? 'That is too much for one letter.' : '');
    const line = grows(h('textarea', { class: 'lt-question', rows: 1, 'aria-label': 'Anything you want to ask', placeholder: 'Anything you want to ask?', oninput: (e) => { asking.ask = e.target.value; } }), () => start()); line.value = asking.ask;
    return [h('p', { class: 'lt-sentence' }, pick(name, (here || []).map((a) => ({ label: shortName(agents, a), on: a === asking.agent, act: () => { ctx.store.set('letters.agent', a); set({ agent: a }); } })), 'Who reads'), ' reads ', pick(mine.length > 1 && !same(all) ? `everything up to ${named([last])}` : same(all) && all.length > 1 ? 'the whole draft' : named(mine), which, 'What is read'), ', as ', pick(asking.cold ? 'a stranger' : 'an editor', [{ label: 'an editor', on: !asking.cold, act: () => set({ cold: false }) }, { label: 'a stranger, who is told nothing', on: asking.cold, act: () => set({ cold: true }) }], 'In what part'), '.'),
      asking.cold ? null : line, no ? h('p', { class: 'lt-problem' }, no) : null,
      h('p', { class: 'lt-ways' }, h('button', { type: 'button', class: 'lt-begin sf-write primary', disabled: no || !asking.agent ? true : null, onclick: start }, 'Have it read'), it ? act('Not now', () => { asking = null; drawAll(); }) : null)].filter(Boolean);
  }
  let starting = false;
  async function start() {
    if (starting || !asking?.agent || asking.plan?.no || asking.plan?.tooLong) return; starting = true;
    try { await ctx.pending?.(); const { agent, cold, chapters: ns, ask: said } = asking, got = await ctx.api('POST', `${at}/letters`, { agent, cold, about: { chapters: ns }, ...(said.trim() && !cold && { ask: said.trim() }) }); if (dead) return; asking = null; it = got.letter; letters = await get(`${at}/letters`).then((r) => r.letters); ctx.replace?.(`#studio/${id}/letters/${it.id}`); drawAll(); watch(); } catch (e) { if (!dead) say(e); } finally { starting = false; }
  }

  // ---------- what the book is after ----------

  const readEntries = () => get(`${at}/poetics`).then((r) => { entries = r.entries || []; });
  function afterPart() {
    const change = (fn) => fn.then(readEntries).then(() => { if (!dead) { drawSheet(); drawSide(); } }).catch(say);
    const row = (e) => { const t = grows(h('textarea', { class: 'lt-says', rows: 1, 'aria-label': 'What it is after', 'data-id': e.id }), () => t.blur(), () => { t.value = e.says; t.blur(); }); t.value = e.says; t.addEventListener('blur', () => { const v = t.value.trim(); if (v === e.says) { if (behind) setTimeout(() => { if (!dead && behind) drawSide(); }); return; } change(v ? ctx.api('PATCH', `${at}/poetics/${e.id}`, { says: v }) : ctx.api('DELETE', `${at}/poetics/${e.id}`)); });
      return h('li', { class: 'lt-e', 'data-kind': e.kind }, t, e.n && byN(e.n) ? h('button', { type: 'button', class: 'lt-of', onclick: () => { spot = e.place ? e.id : null; if (shown !== e.n) { shown = e.n; sheet.scrollTop = 0; drawSheet(); } const m = marks.get(e.id); if (m) bring(m); lay(); } }, e.place ? `“${e.place.words.length > 70 ? e.place.words.slice(0, e.place.words.lastIndexOf(' ', 66)) + '…' : e.place.words}”` : named(e.n)) : null, h('button', { type: 'button', class: 'lt-x', 'aria-label': 'Take it out', onclick: () => change(ctx.api('DELETE', `${at}/poetics/${e.id}`)) }, '×')); };
    const named = (n) => aboutOf({ about: { chapters: [n] } }, chapters()).slice(1, -1);
    // Said once, whether you press Enter or go somewhere else; kept in the line when it could not be written down.
    const add = () => { const v = fresh.value.trim(); if (!v) { if (behind) setTimeout(() => { if (!dead && behind) drawSide(); }); return; } fresh.value = toCome = ''; change(ctx.api('POST', `${at}/poetics`, { says: v }).catch((e) => { toCome = v; throw e; })); };
    const fresh = grows(h('textarea', { class: 'lt-says is-new', rows: 1, 'aria-label': 'Something the book is after', placeholder: entries.length ? 'What else?' : 'What is it after?', oninput: (e) => { toCome = e.target.value; } }), add); fresh.value = toCome; fresh.addEventListener('blur', add);
    const read = it?.reading && it.state === 'done' ? [it.reading.bet, ...it.reading.laws.map((l) => l.law)].filter((s) => s && !entries.some((e) => e.says === s)) : [];
    return [h('ul', { class: 'lt-after' }, entries.map(row), h('li', { class: 'lt-e' }, fresh)),
      read.length ? h('div', { class: 'lt-takes', 'data-agent': it.agent }, h('p', { class: 'lt-who' }, `${who()} takes it to be this`), h('ul', null, read.map((s) => h('li', null, h('p', null, curly(s)), act('So it is', () => change(ctx.api('POST', `${at}/poetics`, { says: s, ...(it.about.chapters.length === 1 && { n: it.about.chapters[0] }) }))))))) : null].filter(Boolean);
  }

  // ---------- together ----------

  function drawHead() {
    const write = () => { const n = asking?.chapters[0] || it?.about.chapters[0] || nowN(), m = open && marks.get(open), c = n && byN(n); if (m && byN(m.what.n)) { ctx.store.set('place.' + id, placeIn(byN(m.what.n), m.what.place.at)); ctx.go(`#studio/${id}/${nn(m.what.n)}`); } else if (c) ctx.go(`#studio/${id}/${nn(n)}`); else ctx.go(`#studio/${id}`); };
    head.replaceChildren(h('h1', { class: 'sf-title' }, h('a', { href: `#studio/${id}/home` }, draft?.manuscript?.title || UNTITLED)), h('button', { type: 'button', class: 'sf-write primary', onclick: write }, 'Write'));
  }
  function drawAll() { if (dead || !draft) return; drawHead(); drawSheet(); drawSide(); }
  const moving = () => it && (it.state === 'running' || (it.talk || []).some((t) => t.state === 'running'));
  function watch() { clearTimeout(timer); if (!dead && moving()) timer = setTimeout(follow, 4000); }
  async function follow() {
    clearTimeout(timer); if (dead || !draft) return;
    try {
      const all = () => JSON.stringify([it, letters, entries], (k, v) => (k === 'seen' ? undefined : v)), was = all(), [list, one] = await Promise.all([get(`${at}/letters`), it ? get(`${at}/letters/${it.id}`) : null, readEntries()]);
      if (dead) return; letters = list.letters || []; if (one?.letter && one.letter.id === it?.id) it = one.letter;
      if (all() !== was) { const at2 = document.activeElement, mine = (s) => root.contains(at2) && at2.matches(s); if (mine('.lt-says')) { behind = true; drawSheet(); } else if (mine('.lt-meant')) drawSide(); else drawAll(); seen(); }
    } catch (e) { if (e?.status === 404 && it) { it = null; asking = begun(); drawAll(); plan(); } }
    watch();
  }
  const seen = () => { if (it?.state === 'done' && it.seen === false) { it.seen = true; ctx.api('POST', `${at}/letters/${it.id}/seen`).catch(() => {}); } };
  async function load() {
    await ctx.pending?.(); if (dead) return;
    const [d, l] = await Promise.all([get(`${at}/draft`), get(`${at}/letters`), readEntries()]); if (dead) return;
    draft = d; letters = l.letters || [];
    const wanted = /^l-/.test(rest) ? rest : letters[0]?.id;
    if (wanted) it = await get(`${at}/letters/${wanted}`).then((r) => r.letter).catch(() => null);
    if (dead) return;
    if (tab === 'letter' && (!it || route.query?.has?.('ask'))) asking = begun();
    drawAll(); seen(); watch(); if (asking) plan();
    document.fonts?.ready?.then?.(() => { if (!dead) lay(); });
  }

  const onKey = (e) => {
    if (dead || e.defaultPrevented || ctx.over?.(e) || e.target.closest?.('textarea, input, .menu-list, #hand, #finder, .dlg')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopImmediatePropagation(); show(null); return; }
    const word = e.target.closest?.('.lt-w[role="button"]'); if (word && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); show(word.dataset.of); return; }
    const inMargin = word || e.target.closest?.('.lt-r, .lt-knot'); if (!inMargin || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const from = inMargin.dataset.of || inMargin.dataset.id;
    const list = [...marks.values()].filter((m) => m.el && (it?.cold || m.kind === marks.get(from)?.kind)).sort((a, b) => (a.els[0].compareDocumentPosition(b.els[0]) & 4 ? -1 : 1)), i = list.findIndex((m) => m.what.id === from), to = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (to) { e.preventDefault(); show(to.what.id); }
  };
  document.addEventListener('keydown', onKey, true);
  const ro = new ResizeObserver(() => { if (!dead && draft) lay(); }); ro.observe(body);
  const ready = load().catch((e) => { if (!reads.signal.aborted && !dead) root.replaceChildren(h('p', { class: 'desk-gone' }, e?.status === 404 ? 'This work is not in the archive.' : 'The letters could not be opened.')); });
  return {
    home: true, letters: true, id, ready,
    again() { drawAll(); },
    follow() { get(`${at}/draft`).then((d) => { if (!dead && d) { draft = d; follow(); drawAll(); } }).catch(() => {}); },
    followLetters() { follow(); }, followProjects() {}, followNotes() {},
    focus() { (asking ? side.querySelector('.lt-begin') : root)?.focus({ preventScroll: true }); },
    save: () => null, leave() {},
    destroy() { dead = true; reads.abort(); clearTimeout(timer); ro.disconnect(); document.removeEventListener('keydown', onKey, true); root.remove(); return null; },
  };
}
