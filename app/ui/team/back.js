// What came back of work you asked for, as it stands beside the words: new pages and changed notes hang from the thread, under
// them what the agent says, and what you can do with it. The Studio and your notes show it alike.
import { h, md } from '../js/dom.js';
import { runs } from '../desk/passage.js';
import { crossing, plies } from './plies.js';

export const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`, entries = (r) => [...r.changes, ...r.pages, ...r.gone];
const MOST = 7, FEW = 4, LIVE = ['made', 'waiting'], live = (l) => l.filter((e) => LIVE.includes(e.state)), base = (p) => p.split('/').at(-1).replace(/\.md$/i, '');
const still = (r) => (r.found || []).filter((f) => f.state === 'open');
/** What goes further than you asked stands by itself: what is only proposed, and what stands elsewhere than you pointed. */
const lostOne = (x) => x.state === 'lost' || (x.n && x.state === 'waiting' && !x.suggestion && !x.disputed && x.problem);
export const beyond = (r) => live(r.changes).filter((c) => c.beyond && !lostOne(c) && !(c.disputed && c.state === 'waiting'));
const offered = (c) => c.proposed && c.state === 'waiting', cutTo = (s, n) => (s.length > n + 20 ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
export const FURTHER = { out: 'Taken out', more: 'More than you asked', chapter: 'Beyond this chapter', words: 'Beyond these words', page: 'Beyond this page' };
/** One of several that stand at the same place, in few words: who, how far, and a way to all of it. */
export const inShort = (r, name, open, act) => h('div', { class: 'thr-acts' }, h('b', { class: 'mk-name', 'data-agent': r.agent }, name), r.state === 'running' ? h('button', { type: 'button', class: 'thr-act', onclick: () => act(r, 'stop') }, 'Stop') : h('button', { type: 'button', class: 'thr-act', onclick: open }, ['done', 'asks'].includes(r.state) ? counted(r) || 'Answered' : r.state === 'back' ? 'Taken back' : 'Stopped'));
export const counted = (r) => (r.state === 'asks' ? [[r.looks.filter((l) => l.state === 'asked').length, 'question']] : [[live(r.changes).filter((c) => c.fresh).length, 'chapter'], [live(r.changes).filter((c) => !c.fresh && !offered(c)).length, 'change'], [r.changes.filter(offered).length, 'proposal'], [live(r.pages).length, 'page'], [still(r).length, 'place']]).filter(([n]) => n).map(([n, one]) => many(n, one)).join(', ');
/** Who did it, and whose a change or a page is when several did. */
export const handOf = (r, e) => e?.by || r.agent, whoDid = (r, agentName) => (r.agents || [r.agent]).map(agentName).join(', ');
/** What it was about, by its name. */
export const called = (r, title) => (r.about.part && !r.about.name ? 'These words' : r.name || (r.about.n ? title(r.about.n) : r.about.path ? base(r.about.path) : title()));
/** Something of it still waits for your eye. */
export const unseen = (r) => r.state === 'asks' || r.state === 'done' && (entries(r).some((e) => !e.seen && LIVE.includes(e.state)) || still(r).some((f) => !f.seen));
/** For the thread: which places of what was found hang together, and how much is read. */
export const drawnOf = (r) => ({ found: still(r).filter((f) => f.first.f != null || f.second?.f != null).map((f) => { const l = [f.first.f, f.second?.f].filter((x) => x != null); return { id: f.id, by: f.by, disputed: f.disputed, first: l[0], second: f.second && l.length > 1 ? l[1] : null }; }), ink: r.agent, done: r.state === 'running' && r.reading && !r.found ? r.reading.done / Math.max(1, r.reading.of) : null });

const read = (t) => t.replace(/^#+ /gm, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1'), q = (s) => h('q', { class: /["“”„«»]/.test(s) ? 'bare' : null }, s.replace(/[*_]+/g, '')), few = (s, first, last) => (s.length < 110 ? s : `${first ? '' : s.slice(0, 50).replace(/\S*$/, '')}… ${last ? '' : s.slice(-50).replace(/^\S*/, '')}`);
/** A change as one reads it: the words that went struck through, the new ones beside them, of the rest only what is near. */
function changed(c) {
  const list = runs(c.words, c.instead), out = []; let at = 0; for (const x of list) { out.push(few(read(c.words.slice(at, x.from)), !at, false)); if (x.to > x.from) out.push(h('s', null, read(c.words.slice(x.from, x.to)))); if (x.insert) out.push(h('b', null, read(x.insert))); at = x.to; } out.push(few(read(c.words.slice(at)), false, true)); return out;
}

// room: { no(n): the number a chapter has on the page, there(r, side) goes to it, mend(r, found), point(r, id): shows its arc, agentName, wide(), gloss, go(hash), at(r, change) goes to its place, act(r, what, body), answer(r), all(r): shows all of it when you are at one change, here: the note it stands beside, if it does, to(change) in it }
export function makeBack(room) {
  const word = (text, fn, more = {}) => h('button', { type: 'button', class: 'thr-act', onclick: fn, ...more }, text), ids = (l) => ({ only: l.map((e) => e.id) });
  function sheet(agent, title, open, inside, more = {}) { return h(open ? 'button' : 'div', { ...(open && { type: 'button', onclick: open }), class: 'thr-sheet', 'data-agent': agent, ...more }, h('span', { class: 'thr-text' }, h('span', { class: 'thr-title' }, title), inside)); }
  const toNote = (path) => () => room.go('#human-memory/n/' + path.split('/').map(encodeURIComponent).join('/')), prose = (t) => h('span', { class: 'thr-p', html: md(read(t)) });
  const page = (r, p) => { const text = (p.begins || '').replace(/^#+ .*\n+/, '').split(/\n{2,}/).slice(0, 5); return sheet(handOf(r, p), p.title, p.state === 'made' && toNote(p.path), text.map(prose)); };
  /** A new chapter: its number and its beginning, and a press leads there. While it waits it is in no file, so a press shows all of it here. */
  const spread = new Set(); function chapter(r, c) {
    const key = r.id + c.id, made = c.state === 'made', text = c.instead.trim().split(/\n{2,}/), all = !made && spread.has(key), el = sheet(handOf(r, c), [h('span', { class: 'thr-nth' }, made && room.no ? `Chapter ${room.no(c.n)}` : 'A new chapter'), c.where], made ? () => room.at(r, c) : () => { if (!spread.delete(key)) spread.add(key); const now = chapter(r, c); el.replaceWith(now); now.focus({ preventScroll: true }); }, (all ? text : text.slice(0, 5)).map(prose), made ? {} : { 'aria-expanded': String(all) }); return el;
  }
  const note = (r, path, l) => sheet(handOf(r, l[0]), l[0].where || base(path), toNote(path), l.map((c) => h('span', { class: 'thr-p is-' + c.state }, changed(c))));
  /** Each where it stands, what is otherwise then, and yours to put in or to take back alone. */
  const further = (r) => [...Map.groupBy(beyond(r), (c) => c.beyond)].sort(([a], [b]) => (b === 'out') - (a === 'out')).map(([how, l]) => h('div', { class: 'thr-further', role: 'group', 'aria-label': FURTHER[how] }, h('p', { class: 'thr-how' }, FURTHER[how]), l.map((c) => h('div', { class: 'thr-one is-' + c.state, 'data-id': c.id, 'data-agent': handOf(r, c) }, c.path ? note(r, c.path, [c]) : h('button', { type: 'button', class: 'thr-where', onclick: () => room.at(r, c) }, c.where), how === 'out' && !c.path ? h('p', null, h('s', null, cutTo(read(c.words).trim(), 170)), c.instead.trim() ? [' ', h('b', null, cutTo(read(c.instead).trim(), 90))] : '') : '', c.story || c.why ? h('p', null, c.story || c.why) : '', ...(c.doubts ? doubts(r, c) : []),
    h('div', { class: 'thr-acts' }, ...(c.state === 'waiting' ? [word('Put it in', () => room.act(r, 'take', ids([c]))), word('Leave it', () => room.act(r, 'leave', ids([c])))] : [word('Take this back', () => room.act(r, 'back', ids([c])))]))))));
  const named = (a) => h('b', { class: 'mk-name', 'data-agent': a }, room.agentName(a)), quoted = (d) => q(d.words.length > 180 ? d.words.slice(0, 170) + '…' : d.words);
  /** What another agent held against it, with the words it rests on, and what the first one says to that. */
  const doubts = (r, e) => e.doubts.map((d) => h('p', { class: 'thr-doubt' }, named(d.by), ' ', d.why, ' ', quoted(d))).concat(e.answer ? h('p', { class: 'thr-doubt' }, named(handOf(r, e)), ' ', e.answer) : []);
  /** What they do not agree on: your words stand until you say. */
  const dispute = (r, e) => { const gone = r.gone.includes(e); return h('div', { class: 'thr-dispute', 'data-agent': handOf(r, e) }, crossing(handOf(r, e), e.doubts[0].by), e.beyond ? h('p', { class: 'thr-how' }, FURTHER[e.beyond]) : '', h('p', { class: 'thr-p is-waiting' }, h('i', null, e.where || e.title), ' ', e.fresh ? cutTo(read(e.instead).trim(), 400) : e.words !== undefined ? changed(e) : gone ? 'Goes to the trash.' : ''), doubts(r, e), h('div', { class: 'thr-acts' }, word(gone ? 'Let it go' : e.fresh ? 'Keep the chapter' : e.words === undefined ? 'Keep the page' : 'Put it in', () => room.act(r, 'take', ids([e]))), word('Leave it', () => room.act(r, 'leave', ids([e]))))); };
  /** Where the list goes on above or below, it fades. */
  const edges = (l) => { l.classList.toggle('above', l.scrollTop > 4); l.classList.toggle('below', l.scrollHeight - l.clientHeight - l.scrollTop > 8); };
  /** What does not hold: why, and the words on both sides, each a way there. The first few; the others when you want them. */
  function finding(r, f) {
    const place = (s) => h('button', { type: 'button', class: 'thr-there', onclick: () => { for (const x of el.parentNode.children) x.classList.toggle('here', x === el); room.there(r, s); } }, h('i', null, s.n ? String(room.no?.(s.n) ?? s.n) : base(s.path)), ' ', q(s.words.length > 110 ? s.words.slice(0, 100).replace(/\s+\S*$/, '') + '…' : s.words));
    const el = h('div', { class: 'thr-found', 'data-agent': f.by, 'data-id': f.id, role: 'group', 'aria-label': f.why }, h('p', { class: 'thr-why' }, f.why), place(f.first), f.second ? place(f.second) : '', f.doubts ? doubts(r, f) : '', h('div', { class: 'thr-acts' }, word('Mend it', () => room.mend(r, f)), word('It is meant', () => room.act(r, 'leave', ids([f])))));
    for (const on of ['pointerenter', 'focusin']) el.addEventListener(on, () => room.point?.(r, f.id)); for (const off of ['pointerleave', 'focusout']) el.addEventListener(off, () => room.point?.(r, null)); return el;
  }
  function findings(r) { const l = still(r), rest = l.length > FEW + 1 ? l.slice(FEW) : [], more = rest.length && word(`${rest.length} more`, () => { all.add(r.id); more.replaceWith(...rest.map((f) => finding(r, f))); room.grown?.(); }), some = all.has(r.id) ? l : rest.length ? l.slice(0, FEW) : l; return [h('div', { class: 'thr-finds', onscroll: (e) => edges(e.currentTarget) }, some.map((f) => finding(r, f)), all.has(r.id) || !rest.length ? '' : more)]; } const all = new Set();
  /** What it wants to know from the web. Each question is yours to change or to strike out, and none goes before you say so. */
  const typed = new Map(), searching = (r) => (r.searches?.length ? r.searches : [r.agent]).map(named), sign = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); function asks(r) {
    // A name of the novel in a question is marked: it would tell something of it.
    const known = r.names?.length && new RegExp(`(?<![\\p{L}\\p{N}])(${[...r.names].sort((a, b) => b.length - a.length).map(sign).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
    const go = word('', () => room.act(r, 'look', { looks: [...all.children].map((x) => ({ id: x.dataset.id, text: x.querySelector('textarea').value.trim() })).filter((q) => q.text) })), all = h('div', { class: 'thr-looks', 'data-agent': r.agent }), tell = () => { go.textContent = [...all.children].some((x) => x.querySelector('textarea').value.trim()) ? 'Look it up' : 'Go on without'; };
    for (const l of r.looks) { const key = r.id + l.id, was = typed.get(key); if (l.state !== 'asked' || was === null) continue; const t = h('textarea', { rows: 1, maxlength: 600, 'aria-label': 'A question for the web', oninput: () => { typed.set(key, t.value); mark(); tell(); } }), under = h('div', { class: 'thr-names', 'aria-hidden': 'true' });       // the same words lie under it: they make it as tall as it has to be, and carry the marks
      const mark = () => { const l = known ? t.value.split(known) : [t.value], told = l.filter((_, i) => i % 2); under.replaceChildren(...l.map((s, i) => (i % 2 ? h('mark', null, s) : s)), '\u200b'); if (told.length) t.setAttribute('aria-description', `In your novel: ${[...new Set(told)].join(', ')}`); else t.removeAttribute('aria-description'); }; t.value = was ?? l.text; mark();
      const x = h('div', { class: 'thr-look is-asked', 'data-id': l.id }, h('div', { class: 'thr-q' }, under, t), h('button', { type: 'button', class: 'thr-strike', 'aria-label': 'Strike out: ' + l.text, title: 'Strike it out', onclick: () => { typed.set(key, null); const next = (x.nextElementSibling || x.previousElementSibling)?.querySelector('.thr-strike') || go; x.remove(); tell(); next.focus({ preventScroll: true }); } })); all.append(x); }
    tell(); return [all, h('div', { class: 'thr-acts' }, searching(r), go)];
  }
  /** What was looked up, and where it was found. */
  const hostOf = (u) => new URL(u).hostname.replace(/^www\./, ''), looked = (r) => h('div', { class: 'thr-looks', 'data-agent': r.agent }, r.looks.filter((l) => l.state !== 'left').map((l) => h('div', { class: 'thr-look is-' + l.state, 'data-agent': l.by || r.agent }, h('p', null, l.text), l.found?.length ? h('p', { class: 'thr-at' }, l.found.map((f) => [h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer', title: f.title + '\n' + f.says }, hostOf(f.url).split('.').flatMap((s, i) => (i ? ['.', h('wbr'), s] : s))), ' '])) : l.state === 'going' ? '' : h('p', { class: 'thr-notice' }, l.problem || 'Nothing was found.'))));
  /** In which chapters it wrote, by their names, when that is not only the one before your eyes. */
  function places(r) {
    const l = [...Map.groupBy(r.changes.filter((c) => c.n && !c.fresh && !c.beyond && c.state === 'made'), (c) => c.n)].sort(([a], [b]) => a - b); if (!l.length || (!room.here && l.length === 1 && l[0][0] === r.about.n)) return '';
    const all = l.map(([, [c]]) => h('button', { type: 'button', class: 'thr-place', 'data-agent': handOf(r, c), onclick: () => room.at(r, c) }, c.where)), rest = all.length > MOST + 1 ? all.slice(MOST) : [], more = rest.length && word(`${rest.length} more`, () => more.replaceWith(...rest)); return h('div', { class: 'thr-places', role: 'group', 'aria-label': 'Changed in' }, rest.length ? [...all.slice(0, MOST), more] : all);
  }
  /** What it says of its work, and under that what it noticed and left alone: a press on one, and you have it mended. */
  const parted = (s) => { const l = (s || '').split('\n'), i = l.findIndex((x) => /^\s*[-•*] /.test(x)); if (i < 0) return [s || '', []]; const out = []; for (const x of l.slice(i)) if (/^\s*[-•*] /.test(x)) out.push(x.replace(/^\s*[-•*] +/, '').trim()); else if (x.trim()) out[out.length - 1] += ' ' + x.trim(); return [l.slice(0, i).join('\n').trim(), out]; }, opened = new Set();
  function noticed(r, l) { if (!l.length) return ''; const one = (s) => h('li', null, h('button', { type: 'button', title: 'Mend it', onclick: () => room.answer(r, `Mend this: ${s}`) }, s)), rest = l.length > FEW && !opened.has(r.id) ? l.slice(FEW - 1) : [], more = rest.length && h('li', null, word(`${rest.length} more`, () => { opened.add(r.id); more.replaceWith(...rest.map(one)); })); return h('ul', { class: 'thr-noticed' }, (rest.length ? l.slice(0, FEW - 1) : l).map(one), more || ''); }
  /** cur: the id of the change you are at. */
  return function body(r, cur) {
    const c = cur && r.changes.find((x) => x.id === cur), several = !!r.agents, asked = h('p', { class: 'thr-asked' }, r.ask), out = [];
    if (r.state === 'running' && r.parts?.length) return [plies(r, asked, room.agentName, room.wide()), h('div', { class: 'thr-acts' }, word('Stop', () => room.act(r, 'stop')))];
    if (r.state === 'running' && r.reading) return [asked, h('div', { class: 'thr-acts' }, r.agents.map(named), h('span', null, r.found ? '' : `${r.reading.done} of ${r.reading.of}`), word('Stop', () => room.act(r, 'stop')))];
    if (r.state === 'asks') return [asked, ...asks(r)]; const out_ = r.looks?.filter((l) => l.state !== 'left') || [];
    if (r.state === 'running') return [asked, out_.length ? looked(r) : '', h('div', { class: 'thr-acts' }, out_.some((l) => l.state === 'going') ? searching(r) : named(r.agent), word('Stop', () => room.act(r, 'stop')))];
    if (r.state === 'stopped') return [asked, h('p', { class: 'thr-notice' }, r.problem || 'Stopped.'), h('div', { class: 'thr-acts' }, word('Go on', () => room.act(r, 'go-on')))];
    if (r.state === 'back') return [asked, h('div', { class: 'thr-acts' }, h('span', null, 'Taken back.'), word('Put it in again', () => room.act(r, 'take')))];
    if (r.against) { const l = still(r); return [asked, l.length ? findings(r) : h('p', { class: 'thr-notice' }, r.found?.length ? 'Nothing is left.' : 'Nothing was found.'), r.problem || r.unasked ? h('p', { class: 'thr-notice' }, r.problem || r.unasked) : '', room.index ? h('div', { class: 'thr-acts' }, word('Index', () => room.index())) : ''].flat(); }
    const open = !c && entries(r).filter((e) => e.disputed && e.state === 'waiting'), chapters = live(r.changes).filter((x) => x.fresh && !open?.includes?.(x)), pages = live(r.pages).filter((p) => p.path !== room.here && !open?.includes?.(p)), notes = live(r.changes).filter((x) => !open?.includes?.(x) && x.path && !x.beyond && (x.path !== room.here || x.state === 'waiting')), lost = r.changes.filter(lostOne).concat(r.dropped || []), homeless = r.pages.filter((p) => p.state === 'lost'), waits = [...pages, ...notes, ...r.changes.filter((x) => x.n && !x.beyond && !x.disputed && !x.suggestion && !x.problem)].filter((x) => x.state === 'waiting');       // cut off while it was put in
    if (!c && chapters.length + pages.length + notes.length) {
      const all = [...chapters.map((x) => chapter(r, x)), ...pages.map((p) => page(r, p)), ...[...Map.groupBy(notes, (x) => x.path)].map(([path, l]) => note(r, path, l))], rest = all.length > MOST + 1 ? all.slice(MOST) : [], more = rest.length && word(`${rest.length} more`, () => more.replaceWith(...rest)); out.push(h('div', { class: 'thr-sheets', 'data-many': Math.min(4, all.length + (all.length > 1 && Math.min(2, beyond(r).length))) }, rest.length ? [...all.slice(0, MOST), more] : all));
    }
    // In this note itself: each with what went, to go to and to take back.
    const own = live(r.changes).filter((x) => x.path && x.path === room.here && !x.beyond && x.state === 'made'), here = own.length ? h('div', { class: 'thr-own' }, own.map((x) => h('p', { class: 'thr-p' }, h('button', { type: 'button', class: 'thr-to', title: x.why || null, onclick: () => room.to(x) }, changed(x)), ' ', word('Take this back', () => room.act(r, 'back', ids([x])))))) : '';
    if (open?.length) out.push(h('div', { class: 'thr-disputes' }, open.map((e) => dispute(r, e))));
    if (!c && several) out.push(...(r.parts || []).flatMap((p) => [p.say && h('p', { class: 'thr-says' }, named(p.by), ' ', parted(p.say)[0]), p.say && noticed(r, parted(p.say)[1]), p.problem && h('p', { class: 'thr-notice' }, named(p.by), ' ', p.problem), p.unasked && h('p', { class: 'thr-notice' }, named(p.asks), ' ', p.unasked)]).filter(Boolean));
    const [says, left] = c ? [c.why || (c.fresh && parted(r.say)[0]), []] : parted(r.say); if (c?.beyond) out.push(h('p', { class: 'thr-how' }, FURTHER[c.beyond])); if (says || c || left.length) { const g = room.gloss(handOf(r, c), { kind: '', inferred: false, text: says || '' }); if (c?.words.trim()) g.querySelector('.gx').append(h('p', { class: 'thr-was' }, h('s', null, c.words.length > 320 ? c.words.slice(0, 300) + '…' : c.words))); if (c?.doubts) g.querySelector('.gx').append(...doubts(r, c)); if (left.length) g.append(noticed(r, left)); out.push(g); }
    if (!c) out.push(here, places(r));
    if (!c && out_.length) out.push(h('details', { class: 'thr-lost' }, h('summary', null, many(out_.length, 'question') + ' looked up'), looked(r)));
    if (!c) for (const g of live(r.gone)) if (!open.includes(g)) out.push(h('p', { class: 'thr-gone' }, h('s', null, g.title), ' ', word(g.state === 'made' ? 'Keep it' : 'Let it go', () => room.act(r, g.state === 'made' ? 'back' : 'take', ids([g])))));
    if (!c && lost.length + homeless.length) out.push(h('details', { class: 'thr-lost' }, h('summary', null, [[lost.length, 'change'], [homeless.length, 'page']].filter(([n]) => n).map(([n, one]) => many(n, one)).join(', ') + ' not put in'), homeless.map((p) => h('p', null, h('i', null, p.title), ' ', p.begins || '')), lost.map((x) => h('p', { 'data-agent': handOf(r, x) }, h('i', null, x.where || x.title || base(x.ref || '')), ' ', h('s', null, x.words || ''), ' ', h('b', null, x.instead || ''), x.doubts ? doubts(r, x) : ''))));
    const kinds = new Set(waits.map((x) => (x.fresh ? 'chapter' : x.words === undefined ? 'page' : ''))), [kind] = kinds;
    const keep = !c && waits.length ? [word(kinds.size > 1 || !kind ? 'Put it in' : `Keep the ${kind}${waits.length > 1 ? 's' : ''}`, () => room.act(r, 'take', ids(waits))), word('Leave it', () => room.act(r, 'leave', ids(waits)))] : [];
    const only = entries(r).length < 2, back = entries(r).some((e) => e.state === 'made') ? word('Step back', () => room.act(r, 'back'), { title: 'Takes all of it back' }) : '';
    out.push(h('div', { class: 'thr-acts' }, c ? [only ? back : word('Take this back', () => room.act(r, 'back', ids([c]))), only && !r.say ? word('Answer', () => room.answer(r)) : word('All of it', () => room.all(r))] : [keep, back, word('Answer', () => room.answer(r))]), ...(c ? [] : further(r))); return out;
  };
}
