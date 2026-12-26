// What came back of work you asked for, as it stands beside the words: new pages and changed notes hang from the thread, under
// them what the agent says, and what you can do with it. The Studio and your notes show it alike.
import { h, md } from '../js/dom.js';
import { runs } from '../desk/passage.js';

export const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`, entries = (r) => [...r.changes, ...r.pages, ...r.gone];
const MOST = 7, LIVE = ['made', 'waiting'], live = (l) => l.filter((e) => LIVE.includes(e.state)), base = (p) => p.split('/').at(-1).replace(/\.md$/i, '');
/** What goes further than you asked stands by itself: what is only proposed, and what stands elsewhere than you pointed. */
const lostOne = (x) => x.state === 'lost' || (x.n && x.state === 'waiting' && !x.suggestion && x.problem);
export const beyond = (r) => live(r.changes).filter((c) => c.beyond && !lostOne(c));
const offered = (c) => c.proposed && c.state === 'waiting', cutTo = (s, n) => (s.length > n + 20 ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
export const FURTHER = { out: 'Taken out', more: 'More than you asked', chapter: 'Beyond this chapter', words: 'Beyond these words', page: 'Beyond this page' };
export const counted = (r) => [[live(r.changes).filter((c) => !offered(c)).length, 'change'], [r.changes.filter(offered).length, 'proposal'], [live(r.pages).length, 'page']].filter(([n]) => n).map(([n, one]) => many(n, one)).join(', ');
/** Words you pointed at, as the name of what is done about them. */
export const quoted = (s) => { const t = cutTo(read(s).replace(/\s+/g, ' ').trim(), 44); return /^[“„«"‘]/.test(t) ? t : `“${t}”`; };
/** What it was about, by its name. */
export const called = (r, title) => (r.about.part && !r.about.name ? quoted(r.about.part.words) : r.name || (r.about.n ? title(r.about.n) : r.about.path ? base(r.about.path) : title()));
/** Something of it still waits for your eye. */
export const unseen = (r) => r.state === 'done' && entries(r).some((e) => !e.seen && LIVE.includes(e.state));
/** One of several at the same place: what you asked for, who does it, and what came of it. open() shows all of it. */
export const inShort = (r, name, open, act) => [h('button', { type: 'button', class: 'thr-asked', onclick: open }, r.ask), h('div', { class: 'thr-acts' }, h('b', { class: 'mk-name', 'data-agent': r.agent }, name), r.state === 'running' ? h('button', { type: 'button', class: 'thr-act', onclick: () => act(r, 'stop') }, 'Stop') : h('button', { type: 'button', class: 'thr-act', onclick: open }, r.state === 'done' ? counted(r) || 'Answered' : r.state === 'back' ? 'Taken back' : 'Stopped'))];

const read = (t) => t.replace(/^#+ /gm, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1'), few = (s, first, last) => (s.length < 110 ? s : `${first ? '' : s.slice(0, 50).replace(/\S*$/, '')}… ${last ? '' : s.slice(-50).replace(/^\S*/, '')}`);
/** A change as one reads it: the words that went struck through, the new ones beside them, of the rest only what is near. It never begins with the comma or the full stop before them. */
function changed(c) {
  const list = runs(c.words, c.instead), out = [], word = (s, x) => read(x.from ? s : s.replace(/^[\s,.;:]+(?=\S)/, '')); let at = 0; for (const x of list) { out.push(few(read(c.words.slice(at, x.from)), !at, false)); if (x.to > x.from) out.push(h('s', null, word(c.words.slice(x.from, x.to), x))); if (x.insert) out.push(h('b', null, word(x.insert, x))); at = x.to; } out.push(few(read(c.words.slice(at)), false, true)); return out;
}

// room: { agentName, gloss, go(hash), at(r, change) goes to its place, act(r, what, body), answer(r), here: the note it stands beside, if it does, to(change) in it }
export function makeBack(room) {
  const word = (text, fn, more = {}) => h('button', { type: 'button', class: 'thr-act', onclick: fn, ...more }, text), ids = (l) => ({ only: l.map((e) => e.id) });
  function sheet(r, title, path, open, inside) { return h(open ? 'button' : 'div', { ...(open && { type: 'button', onclick: () => room.go('#human-memory/n/' + path.split('/').map(encodeURIComponent).join('/')) }), class: 'thr-sheet', 'data-agent': r.agent }, h('span', { class: 'thr-text' }, h('span', { class: 'thr-title' }, title), inside)); }
  const page = (r, p) => { const text = (p.begins || '').replace(/^#+ .*\n+/, '').split(/\n{2,}/).slice(0, 5); return sheet(r, p.title, p.path, p.state === 'made', text.map((t) => h('span', { class: 'thr-p', html: md(read(t)) }))); };
  const note = (r, path, l) => sheet(r, l[0].where || base(path), path, true, l.map((c) => h('span', { class: 'thr-p is-' + c.state }, changed(c))));
  /** Each where it stands, what is otherwise then, and yours to put in or to take back alone. */
  const further = (r) => [...Map.groupBy(beyond(r), (c) => c.beyond)].sort(([a], [b]) => (b === 'out') - (a === 'out')).map(([how, l]) => h('div', { class: 'thr-further', role: 'group', 'aria-label': FURTHER[how] }, h('p', { class: 'thr-how' }, FURTHER[how]), l.map((c) => h('div', { class: 'thr-one is-' + c.state, 'data-id': c.id }, c.path ? note(r, c.path, [c]) : h('button', { type: 'button', class: 'thr-where', onclick: () => room.at(r, c) }, c.where), how === 'out' && !c.path ? h('p', null, h('s', null, cutTo(read(c.words).trim(), 170)), c.instead.trim() ? [' ', h('b', null, cutTo(read(c.instead).trim(), 90))] : '') : '', c.story || c.why ? h('p', null, c.story || c.why) : '',
    h('div', { class: 'thr-acts' }, ...(c.state === 'waiting' ? [word('Put it in', () => room.act(r, 'take', ids([c]))), word('Leave it', () => room.act(r, 'leave', ids([c])))] : [word('Take this back', () => room.act(r, 'back', ids([c])))]))))));
  /** cur: the id of the change you are at. */
  return function body(r, cur) {
    const c = cur && r.changes.find((x) => x.id === cur), who = room.agentName(r.agent), asked = h('p', { class: 'thr-asked' }, r.ask), out = [];
    if (r.state === 'running') return [asked, h('div', { class: 'thr-acts' }, h('b', { class: 'mk-name', 'data-agent': r.agent }, who), word('Stop', () => room.act(r, 'stop')))];
    if (r.state === 'stopped') return [asked, h('p', { class: 'thr-notice' }, r.problem || 'Stopped.'), h('div', { class: 'thr-acts' }, word('Go on', () => room.act(r, 'go-on')))];
    if (r.state === 'back') return [asked, h('div', { class: 'thr-acts' }, h('span', null, 'Taken back.'), word('Put it in again', () => room.act(r, 'take')))];
    const pages = live(r.pages).filter((p) => p.path !== room.here), notes = live(r.changes).filter((x) => x.path && !x.beyond && (x.path !== room.here || x.state === 'waiting')), lost = r.changes.filter(lostOne), homeless = r.pages.filter((p) => p.state === 'lost'), waits = [...pages, ...notes, ...r.changes.filter((x) => x.n && !x.beyond && !x.suggestion && !x.problem)].filter((x) => x.state === 'waiting');       // cut off while it was put in
    if (!c && pages.length + notes.length) {
      const all = [...pages.map((p) => page(r, p)), ...[...Map.groupBy(notes, (x) => x.path)].map(([path, l]) => note(r, path, l))], rest = all.length > MOST + 1 ? all.slice(MOST) : [], more = rest.length && word(`${rest.length} more`, () => more.replaceWith(...rest)); out.push(h('div', { class: 'thr-sheets', 'data-many': Math.min(4, all.length + (all.length > 1 && Math.min(2, beyond(r).length))) }, rest.length ? [...all.slice(0, MOST), more] : all));
    }
    // In this note itself: each with what went, to go to and to take back.
    const own = live(r.changes).filter((x) => x.path && x.path === room.here && !x.beyond && x.state === 'made'); if (own.length > 0) out.push(h('div', { class: 'thr-own' }, own.map((x) => h('p', { class: 'thr-p' }, h('button', { type: 'button', class: 'thr-to', title: x.why || null, onclick: () => room.to(x) }, changed(x)), ' ', word('Take this back', () => room.act(r, 'back', ids([x])))))));
    const says = c ? c.why : r.say; if (c?.beyond) out.push(h('p', { class: 'thr-how' }, FURTHER[c.beyond])); if (says || c) { const g = room.gloss(r.agent, { kind: '', inferred: false, text: says || '' }); if (c?.words.trim()) g.querySelector('.gx').append(h('p', { class: 'thr-was' }, h('s', null, c.words.length > 320 ? c.words.slice(0, 300) + '…' : c.words))); out.push(g); }
    if (!c) for (const g of live(r.gone)) out.push(h('p', { class: 'thr-gone' }, h('s', null, g.title), ' ', word(g.state === 'made' ? 'Keep it' : 'Let it go', () => room.act(r, g.state === 'made' ? 'back' : 'take', ids([g])))));
    if (!c && lost.length + homeless.length) out.push(h('details', { class: 'thr-lost' }, h('summary', null, [[lost.length, 'change'], [homeless.length, 'page']].filter(([n]) => n).map(([n, one]) => many(n, one)).join(', ') + ' not put in'), homeless.map((p) => h('p', null, h('i', null, p.title), ' ', p.begins || '')), lost.map((x) => h('p', null, h('i', null, x.where), ' ', h('s', null, x.words), ' ', h('b', null, x.instead)))));
    const keep = !c && waits.length ? [word(waits.some((x) => x.words !== undefined) ? 'Put it in' : waits.length > 1 ? 'Keep the pages' : 'Keep the page', () => room.act(r, 'take', ids(waits))), word('Leave it', () => room.act(r, 'leave', ids(waits)))] : [];
    out.push(h('div', { class: 'thr-acts' }, c ? word('Take this back', () => room.act(r, 'back', ids([c]))) : keep, entries(r).some((e) => e.state === 'made') ? word('Step back', () => room.act(r, 'back'), { title: 'Takes all of it back' }) : '', word('Answer', () => room.answer(r))), ...(c ? [] : further(r))); return out;
  };
}
