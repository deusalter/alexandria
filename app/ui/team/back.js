// What came back of work you asked for, as it stands beside the words: new pages and changed notes hang from the thread, under
// them what the agent says, and what you can do with it. The Studio and your notes show it alike.
import { questionWords } from '../js/project-rules.js';
import { enc } from '../js/address.js';
import { h, md } from '../js/dom.js';
import { parseInlineTokens, plainMarkdown, stripTruncatedMarks } from '../js/plain-markdown.js';
import { runs } from '../desk/passage.js';
import { sentenceOf } from './near.js';
import { crossing, plies } from './plies.js';

export const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`, entries = (r) => [...r.changes, ...r.pages, ...r.gone];
const MOST = 7, FEW = 6, LIVE = ['made', 'waiting'], live = (l) => l.filter((e) => LIVE.includes(e.state)), base = (p) => p.split('/').at(-1).replace(/\.md$/i, '');
/** What goes further than you asked stands by itself: what is only proposed, and what stands elsewhere than you pointed. */
const lostOne = (x) => x.state === 'lost' || (x.n && x.state === 'waiting' && !x.suggestion && !x.disputed && x.problem);
export const beyond = (r) => live(r.changes).filter((c) => c.beyond && !lostOne(c) && !(c.disputed && c.state === 'waiting'));
const offered = (c) => c.proposed && c.state === 'waiting', cutTo = (s, n) => (s.length > n + 20 ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
export const FURTHER = { out: 'Taken out', more: 'More than you asked', chapter: 'Beyond this chapter', words: 'Beyond these words', page: 'Beyond this page' };
/** What it saw and was not asked about, as far as you have not said that it is meant. */
const still = (r) => (r.found || []).filter((f) => f.state === 'open');
const disputed = e => e.disputed && e.state === 'waiting';
const settled = r => [[live(r.changes).filter(c => !offered(c) && !disputed(c)).length, 'change'],
  [r.changes.filter(c => offered(c) && !disputed(c)).length, 'proposal'],
  [live(r.pages).filter(p => !disputed(p)).length, 'page'], [still(r).length, 'finding']]
  .filter(([n]) => n).map(([n, one]) => many(n, one)).join(', ');
const toDecide = r => {
  const n = entries(r).filter(disputed).length;
  return n ? n + ' to decide' : '';
};
export const counted = r => [settled(r), toDecide(r)].filter(Boolean).join(' · ');
/** Who did it, and whose a change or a page is when several did. */
export const handOf = (r, e) => e?.by || r.agent, whoDid = (r, agentName) => (r.agents || [r.agent]).map(agentName).join(', ');
/** Words you pointed at, as the name of what is done about them. */
const cleanQuote = (s) => stripTruncatedMarks(s);
export const quoted = (s) => { const t = cutTo(cleanQuote(s), 44); return /^[“„«"‘]/.test(t) ? t : `“${t}”`; };
/** The message when one or more changes could not be taken back or put in, naming the line(s) that stayed. */
export function stayedNote(asked, what) {
  const ids = asked?.stayed;
  if (!ids?.length) return '';
  const lines = ids.map((id) => {
    const c = asked.changes?.find((x) => x.id === id);
    if (!c) return asked.pages?.find((x) => x.id === id)?.title || '';
    const own = (what === 'back' ? c.instead : c.words) || c.words || c.instead || '';
    const before = c.before || '', after = c.after || '';
    return (before.slice(before.lastIndexOf('\n') + 1) + own + after.split('\n')[0]).trim();
  }).filter(Boolean);
  const shown = lines.length ? ` (${lines.slice(0, 2).map(quoted).join(', ')}${lines.length > 2 ? '…' : ''})` : '';
  return `${many(ids.length, 'change')} stayed${shown}: you have written there since.`;
}
/** What it was about, by its name. */
export const called = (r, title) => (r.about.part && !r.about.name ? quoted(r.about.part.words) : r.name || (r.about.n ? title(r.about.n) : r.about.path ? base(r.about.path) : title()));
/** What steps aside when you answer it: what it went on from, and it too unless something of it stands in your files. Then it stays as a line under the answer, to be taken back from there. */
export function goesWith(r, list) { const out = entries(r).some((e) => e.state === 'made') ? [] : [r.id]; for (let x = r; (x = list.find((y) => y.id === x.after)) && !out.includes(x.id); ) out.push(x.id); return out; }
/** Something of it still waits for your eye. */
export const unseen = (r) => r.state === 'done' && (entries(r).some((e) => !e.seen && LIVE.includes(e.state)) || still(r).some((f) => !f.seen));
/** What it does now: the chapter or note it has before it, or where it writes; `has`: what went along with your request. */
const atNow = (e) => { const x = e && (e.hand || e.now); if (!e) return []; if (x) return [e.hand ? ' writes in ' : ' reads ', h('i', null, x.title)]; const l = e.has, n = l.filter((y) => y.n).length - !!l[0]?.n; return l.length ? [' reads ', h('i', null, l[0].title), n > 0 ? ` and ${many(n, l[0].n ? 'more chapter' : 'chapter')}` : ''] : []; };
const doing = (r, agentName) => h('span', { class: 'thr-now' }, ...(r.agents || [r.agent]).flatMap((a, i) => [i ? ', ' : '', h('b', { class: 'mk-name', 'data-agent': a }, agentName(a))]), ...atNow(r.state === 'running' && !r.parts?.length && (r.eye || r.eyes?.[r.agent])));
/** The same for the thread: what of the draft it has read, and where it is. */
export const eyeOf = (r) => (r.state === 'running' && r.eyes ? { has: [...new Map(Object.values(r.eyes).flatMap((e) => e.has).filter((x) => x.from != null).map((x) => [x.from, x])).values()], now: null } : r.state === 'running' && r.eye ? { has: r.eye.has.filter((x) => x.from != null), now: [r.eye.hand || r.eye.now].find((x) => x?.from != null) || null, writes: !!r.eye.hand } : null);
/** For the thread, when the whole of it was read against itself: which places hang together, and how much is read. */
export const drawnOf = (r) => (!r.against ? {} : { found: still(r).filter((f) => f.first.f != null || f.second?.f != null).map((f) => { const l = [f.first.f, f.second?.f].filter((x) => x != null); return { id: f.id, by: f.by, disputed: f.disputed, first: l[0], second: f.second && l.length > 1 ? l[1] : null }; }), ink: r.agent, done: r.state === 'running' && r.reading && !r.found && r.reading.done < r.reading.of ? r.reading.done / Math.max(1, r.reading.of) : null });
/** One of several at the same place: what you asked for, who does it, and what came of it. open() shows all of it. */
const progress = r => `${r.reads.notes.length} of ${r.noteCount ?? r.reads.notes.length} notes`;
export function inShort(r, agentName, open, act) {
  const button = (label, onclick, cls = 'thr-act') => h('button', { type: 'button', class: cls, onclick }, label);
  function result() {
    if (r.state === 'running') return button('Stop', () => act(r, 'stop'));
    if (r.state !== 'done') return button(r.state === 'back' ? 'Taken back' : 'Stopped', open);
    if (r.checkNotes && r.noteCount > r.reads.notes.length) return button(progress(r), open);
    const summary = settled(r), pending = toDecide(r);
    if (!pending) return button(summary || 'Answered', open);
    return h('span', { class: 'thr-count' }, summary ? [button(summary, open), ' · '] : '',
      button(pending, event => {
        const section = event.currentTarget.closest('.thr');
        open();
        requestAnimationFrame(() => {
          const first = section.querySelector('.thr-dispute');
          first?.querySelector('button')?.focus({ preventScroll: true });
          first?.scrollIntoView({ block: 'nearest' });
        });
      }, 'thr-act thr-decide'));
  }
  return [button(r.ask, open, 'thr-asked'), h('div', { class: 'thr-acts' }, doing(r, agentName), result())];
}

const read = (t, keepComments = false) => plainMarkdown(t, { blocks: true, collapse: false, keepComments });
const htmlCommentsOf = (s) => (String(s || '').match(/<!--[\s\S]*?(?:-->|$)/g) || []).join('\0');
const few = (s, first, last) => (s.length < 110 ? s : `${first ? '' : s.slice(0, 50).replace(/\S*$/, '')}… ${last ? '' : s.slice(-50).replace(/^\S*/, '')}`);

// Split plain text tokens on word/whitespace boundaries so formatting-only diffs trim cleanly around unchanged words.
function splitFormattingAtoms(str) {
  const atoms = [];
  for (const tok of parseInlineTokens(str)) {
    if (tok.kind !== 'text') { atoms.push(tok); continue; }
    for (const part of tok.raw.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+/gu) || []) atoms.push({ kind: 'text', raw: part, text: part });
  }
  return atoms;
}

function renderFormattedNodes(tokens, { showLinks = false } = {}) {
  return tokens.map((tok) => {
    if (tok.kind === 'text') return tok.text;
    if (tok.kind === 'code') return h('code', null, tok.text);
    const kids = tok.children ? renderFormattedNodes(tok.children, { showLinks }) : [tok.text];
    if (tok.kind === 'strong-em') return h('strong', null, h('em', null, ...kids));
    if (tok.kind === 'strong') return h('strong', null, ...kids);
    if (tok.kind === 'em') return h('em', null, ...kids);
    if (tok.kind === 'del') return h('del', null, ...kids);
    if (tok.kind === 'mark') return h('mark', null, ...kids);
    if (tok.kind === 'link' || tok.kind === 'image') {
      if (!showLinks) return h('span', null, ...kids);
      return h('span', { class: 'thr-link' },
        h('span', { class: 'thr-link-text' }, ...kids),
        tok.href ? [' ', h('span', { class: 'thr-link-to' }, `(${tok.href})`)] : '');
    }
    return tok.text;
  });
}

function formatSignature(tokens, { showLinks = false } = {}) {
  return tokens.map((tok) => {
    if (tok.kind === 'text') return tok.text;
    if (tok.kind === 'code') return `<code>${tok.text}</code>`;
    const inner = tok.children ? formatSignature(tok.children, { showLinks }) : tok.text;
    if (tok.kind === 'link' || tok.kind === 'image') {
      return showLinks ? `<link href="${tok.href || ''}">${inner}</link>` : inner;
    }
    return `<${tok.kind}>${inner}</${tok.kind}>`;
  }).join('');
}

function hasLinkToken(tokens) {
  return tokens.some((t) => t.kind === 'link' || t.kind === 'image' || (t.children && hasLinkToken(t.children)));
}

/** Render a formatting-only difference (italics, bold, code, link target, heading marks) so old and new are visibly distinct. */
function renderDressDiff(oldRaw, newRaw, { showLinks } = {}) {
  const oldToks = oldRaw ? parseInlineTokens(oldRaw) : [];
  const newToks = newRaw ? parseInlineTokens(newRaw) : [];
  const links = showLinks ?? (hasLinkToken(oldToks) || hasLinkToken(newToks));
  const oldSig = formatSignature(oldToks, { showLinks: links });
  const newSig = formatSignature(newToks, { showLinks: links });
  if (!oldRaw && newRaw) return [h('b', null, ...renderFormattedNodes(newToks, { showLinks: links }))];
  if (oldRaw && !newRaw) return [h('s', null, ...renderFormattedNodes(oldToks, { showLinks: links }))];
  if (oldSig === newSig) {
    return [h('s', null, oldRaw), ' ', h('b', null, newRaw)];
  }
  return [
    h('s', null, ...renderFormattedNodes(oldToks, { showLinks: links })),
    ' ',
    h('b', null, ...renderFormattedNodes(newToks, { showLinks: links })),
  ];
}

/** A change as one reads it, in its sentence: the words that went struck through, the new ones beside them, of the rest only what is near. What is new never begins with the comma or the full stop before it, and a blank that went is not drawn. */
function changed(c) {
  const [l, r] = sentenceOf(c);
  // Keep HTML comments visible on the card whenever the change itself adds, removes, or alters a comment.
  const keepComments = htmlCommentsOf(c.words) !== htmlCommentsOf(c.instead);
  const view = (t) => read(t, keepComments);
  const visible = (t) => {
    const v = view(t);
    return v.trim() ? v : t;
  };
  if (c.words !== c.instead && view(c.words) === view(c.instead)) {
    const a = splitFormattingAtoms(c.words), b = splitFormattingAtoms(c.instead);
    let pre = 0;
    while (pre < a.length && pre < b.length && a[pre].raw === b[pre].raw) pre++;
    let suf = 0;
    while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf].raw === b[b.length - 1 - suf].raw) suf++;
    const beforeRaw = a.slice(0, pre).map((t) => t.raw).join('');
    const afterRaw = suf ? a.slice(a.length - suf).map((t) => t.raw).join('') : '';
    const oldMid = a.slice(pre, a.length - suf).map((t) => t.raw).join('');
    const newMid = b.slice(pre, b.length - suf).map((t) => t.raw).join('');
    const oldTrim = oldMid.trim(), newTrim = newMid.trim();
    const out = [view(l), few(view(beforeRaw), !l, false)];
    if (/^\s/.test(oldMid || newMid) && (l || beforeRaw)) out.push(' ');
    if (oldTrim || newTrim) out.push(...renderDressDiff(oldTrim, newTrim));
    if (/\s$/.test(newMid || oldMid)) out.push(' ');
    out.push(few(view(afterRaw), false, true), view(r));
    return out;
  }
  const list = runs(c.words, c.instead), out = [view(l)]; let at = 0;
  for (const x of list) {
    out.push(few(view(c.words.slice(at, x.from)), !at, false)); at = x.to;
    const went = c.words.slice(x.from, x.to), gone = went.trim(), [, gap, sign, came] = /^(\s*)((?:[,.;:!?]+\s+(?=\S))?)([^]*)$/.exec(x.insert), put = came.trimEnd(), first = !l && !x.from;
    if (!first && (gone ? /^\s/.test(went) : gap && !sign)) out.push(' ');
    const goneClean = first ? gone.replace(/^[,.;:]+\s*/, '') : gone;
    if (gone && put && goneClean !== put && view(goneClean) === view(put)) {
      if (!first && sign) out.push(sign);
      out.push(...renderDressDiff(goneClean, put));
    } else {
      if (gone) out.push(h('s', null, visible(goneClean)));
      if (!first && sign) out.push(sign); else if (gone && put && !/^[,.;:!?]/.test(put)) out.push(' ');
      if (put) out.push(h('b', null, visible(put)));
    }
    if (/\s$/.test(x.insert || went)) out.push(' ');
  } out.push(few(view(c.words.slice(at)), false, true), view(r)); return out;
}

/** On the way from a note into the draft, or back: { ms, id: the work, found?: what it saw, at: the change or the words }. Where you come to takes it, so that you stand before the words and not only on their page. */
let way = null; export const onWay = (to) => { way = { ...to, when: Date.now() }; }, arrived = (ms) => { const w = way; way = null; return w && w.ms === ms && Date.now() - w.when < 60_000 ? w : null; };

// room: { no(n): the number a chapter has on the page, there(r, side, found) goes to it, mend(r, found), point(r, id): shows its arc, grown(r), say(text, act), agentName, wide(), gloss, go(hash), at(r, change) goes to its place, act(r, what, body), answer(r, by), agentsHere(), here: the note it stands beside, if it does, to(change) in it }
export function makeBack(room) {
  const word = (text, fn, more = {}) => h('button', { type: 'button', class: 'thr-act', onclick: fn, ...more }, text), ids = (l) => ({ only: l.map((e) => e.id) });
  async function another(r, c) {
    const agents = await room.agentsHere().catch(() => []);
    const author = handOf(r, c);
    const other = agents.find(id => id !== author && !r.agents?.includes(id)) || agents.find(id => id !== author);
    if (!other) return room.say('No other agent is available.');
    room.answer(r, other);
  }
  const targetOf = (e) => (e.path ? 'note:' + e.path : e.n != null ? 'ch:' + e.n : '');
  const madeFiles = (r) => new Set(entries(r).filter((e) => e.state === 'made').map(targetOf).filter(Boolean)).size;
  function sheet(r, agent, title, path, open, inside, backList = []) {
    const first = backList[0];
    const visit = () => (room.here && room.at ? room.at(r, { path, ...(first?.words !== undefined ? { words: first.words, instead: first.instead, before: first.before, after: first.after } : {}) }) : room.go('#human-memory/n/' + enc(path)));
    const textEl = h('span', { class: 'thr-text' }, h('span', { class: 'thr-title' }, title), inside);
    const madeHere = backList.filter((e) => e.state === 'made');
    if (madeHere.length && madeFiles(r) > 1) {
      return h('div', { class: 'thr-sheet is-multi', 'data-agent': agent },
        open ? h('button', { type: 'button', class: 'thr-sheet-open', onclick: visit }, textEl) : textEl,
        h('div', { class: 'thr-sheet-acts' }, word('Take back', () => room.act(r, 'back', ids(madeHere)), { class: 'thr-act thr-sheet-back', title: 'Take back changes to this file only' })));
    }
    return h(open ? 'button' : 'div', { ...(open && { type: 'button', onclick: visit }), class: 'thr-sheet', 'data-agent': agent }, textEl);
  }
  const page = (r, p) => { const text = (p.begins || '').replace(/^#+ .*\n+/, '').split(/\n{2,}/).slice(0, 5); const folder = p.path?.split('/').at(-2); return sheet(r, handOf(r, p), folder ? folder + ' · ' + base(p.path) : p.title, p.path, p.state === 'made', text.map((t) => h('span', { class: 'thr-p', html: md(read(t)) })), [p]); };
  const note = (r, path, l) => sheet(r, handOf(r, l[0]), l[0].where || base(path), path, true, l.map((c) => h('span', { class: 'thr-p is-' + c.state }, changed(c))), l);
  /** Each where it stands, what is otherwise then, and yours to put in or to take back alone. */
  const further = (r) => [...Map.groupBy(beyond(r), (c) => c.beyond)].sort(([a], [b]) => (b === 'out') - (a === 'out')).map(([how, l]) => h('div', { class: 'thr-further', role: 'group', 'aria-label': FURTHER[how] }, h('p', { class: 'thr-how' }, FURTHER[how]), l.map((c) => { const keep = htmlCommentsOf(c.words) !== htmlCommentsOf(c.instead); return h('div', { class: 'thr-one is-' + c.state, 'data-id': c.id, 'data-agent': handOf(r, c) }, c.path ? note(r, c.path, [c]) : h('button', { type: 'button', class: 'thr-where', onclick: () => room.at(r, c) }, c.where), (how === 'out' || c.cuts) && !c.path ? h('p', null, h('s', null, cutTo(read(c.words, keep).trim() || c.words.trim(), 170)), c.instead.trim() ? [' ', h('b', null, cutTo(read(c.instead, keep).trim() || c.instead.trim(), 90))] : '') : '', c.story || c.why ? h('p', null, c.story || c.why) : '', ...(c.doubts ? doubts(r, c) : []),
    h('div', { class: 'thr-acts' }, ...(c.state === 'waiting' ? [word('Put it in', () => room.act(r, 'take', ids([c]))), word('Leave it', () => room.act(r, 'leave', ids([c])))] : [word('Take this back', () => room.act(r, 'back', ids([c])))]))); })));
  const named = (a) => h('b', { class: 'mk-name', 'data-agent': a }, room.agentName(a)), cited = (d) => h('q', null, d.words.length > 180 ? d.words.slice(0, 170) + '…' : d.words);
  /** What another agent held against it, with the words it rests on, and what the first one says to that. */
  const doubts = (r, e) => e.doubts.map((d) => h('p', { class: 'thr-doubt' }, named(d.by), ' ', d.why, ' ', !d.ref && e.words?.includes(d.words) ? '' : cited(d))).concat(e.answer ? h('p', { class: 'thr-doubt' }, named(handOf(r, e)), ' ', e.answer) : []);
  /** What they do not agree on: your words stand until you say. */
  const dispute = (r, e) => { const gone = r.gone.includes(e); return h('div', { class: 'thr-dispute', 'data-agent': handOf(r, e) }, crossing(handOf(r, e), e.doubts[0].by), e.beyond ? h('p', { class: 'thr-how' }, FURTHER[e.beyond]) : '', h('p', { class: 'thr-p is-waiting' }, h('i', null, e.where || e.title), ' ', e.words !== undefined ? changed(e) : gone ? 'Goes to the trash.' : ''), doubts(r, e), !e.answer && e.why ? h('p', { class: 'thr-doubt' }, named(handOf(r, e)), ' ', e.why) : '', h('div', { class: 'thr-acts' }, word(gone ? 'Let it go' : e.words === undefined ? 'Keep the page' : 'Put it in', () => room.act(r, 'take', ids([e]))), word('Leave it', () => room.act(r, 'leave', ids([e]))))); };
  /** What it saw on its way: a line for each, which leads to the place. There it opens, with the words on both sides and what you can do about it. */
  function decisions(r, f) {
    const actions = h('div', { class: 'thr-acts' }, word('Change the chapter', () => room.correct(r, f, 'first')),
      word('the note', () => room.correct(r, f, 'second'), { 'aria-label': 'Change the note' }), word('It is meant', () => meant(r, f)));
    return actions;
  }
  let on = ''; const key = (r, f) => r.id + '/' + f.id, some = new Set(), meant = async (r, f) => { if (await room.act(r, 'leave', ids([f]))) room.say('Meant so.', { word: 'Undo', fn: () => room.act(r, 'take', ids([f])) }); };
  function finding(r, f) {
    const place = (s) => h('button', { type: 'button', class: 'thr-there', onclick: () => room.there(r, s, f) }, s === f.first ? '' : h('i', null, s.n ? String(room.no?.(s.n) ?? s.n) : s.title), h('q', null, cutTo(read(s.words), 120)));
    const all = h('div', { class: 'thr-both' }, h('div', null, place(f.first), f.second ? place(f.second) : '', f.doubts ? doubts(r, f) : '', h('div', { class: 'thr-acts' }, word('Mend it', () => room.mend(r, f)), word('It is meant', () => meant(r, f))))), line = h('button', { type: 'button', class: 'thr-why', onclick: () => { const was = on === key(r, f); on = was ? '' : key(r, f); for (const x of el.parentNode.children) x.open?.(x === el && !was); room.grown?.(r); if (!was) room.there(r, f.first, f); } }, h('i', null, f.first.n ? String(room.no?.(f.first.n) ?? f.first.n) : ''), h('span', null, f.first.n ? '' : h('em', null, f.first.title + ' '), f.why));
    const el = h('div', { class: 'thr-found', 'data-agent': f.by, 'data-id': f.id }, line, all); el.open = (is) => { el.classList.toggle('here', is); line.setAttribute('aria-expanded', String(is)); all.inert = !is; }; el.open(on === key(r, f)); if (r.against) { for (const e of ['pointerenter', 'focusin']) el.addEventListener(e, () => room.point?.(r, f.id)); for (const e of ['pointerleave', 'focusout']) el.addEventListener(e, () => room.point?.(r, null)); } return el;
  }
  function findings(r) { const l = still(r), rest = some.has(r.id) || l.length <= FEW + 1 ? [] : l.slice(FEW), more = rest.length && word(`${rest.length} more`, () => { some.add(r.id); more.replaceWith(...rest.map((f) => finding(r, f))); room.grown?.(r); }); return l.length ? [h('div', { class: 'thr-finds', role: 'group', 'aria-label': r.against ? r.ask : 'Seen on the way' }, r.against ? '' : h('p', { class: 'thr-how' }, 'Seen on the way'), l.slice(0, l.length - rest.length).map((f) => finding(r, f)), more || '')] : []; }
  /** cur: the id of the change you are at. */
  body.open = (id, f) => { on = id + '/' + f; }; return body; function body(r, cur) {
    const c = cur && r.changes.find((x) => x.id === cur), several = !!r.agents, asked = h('p', { class: 'thr-asked' }, questionWords(r.ask, r.skills)), out = [];
    if (r.checkNotes && (r.noteCount != null || r.state === 'done')) {
      const pairs = still(r), busy = r.state === 'running', stopped = r.state === 'stopped';
      const more = r.noteCount > r.reads.notes.length;
      const names = h('details', { class: 'thr-read-notes' }, h('summary', null, progress(r)),
        h('div', null, r.reads.notes.map(path => h('div', null, base(path)))));
      const status = h('div', { class: 'thr-count-notes' }, names,
        busy ? word('Stop', () => room.act(r, 'stop')) :
          more || stopped ? word('Read the rest', () => room.act(r, 'go-on')) : '',
        !busy && pairs.length ? word('Ask another', () => another(r)) : '');
      return [status,
        ...(stopped ? [h('p', { class: 'thr-notice' }, r.problem || 'Stopped.')] : []),
        ...pairs.map(f => h('div', { class: 'thr-pair', 'data-id': f.id,
          onpointerenter: () => room.pointPair?.(r, f), onfocusin: () => room.pointPair?.(r, f),
          onpointerleave: e => { if (!e.currentTarget.contains(document.activeElement)) room.pointPair?.(r, null); },
          onfocusout: e => { if (!e.currentTarget.contains(e.relatedTarget)) room.pointPair?.(r, null); },
        },
          h('button', { type: 'button', class: 'thr-pair-open', onclick: () => room.there(r, f.first, f) },
            h('q', null, f.first.words), h('i', null, f.second.title), h('q', null, f.second.words)),
          busy ? '' : decisions(r, f))),
        ...(pairs.length || busy || more || stopped ? [] : [h('p', { class: 'thr-notice' }, 'Nothing found')])];
    }
    if (r.state === 'running' && r.parts?.length) return [plies(r, asked, room.agentName, room.wide(), (a) => atNow(r.eyes?.[a])), h('div', { class: 'thr-acts' }, word('Stop', () => room.act(r, 'stop')))];
    if (r.state === 'running' && r.reading) return [asked, h('div', { class: 'thr-acts' }, r.agents.map((a) => h('span', { class: 'thr-now' }, named(a), ...(r.found || r.reading.done === r.reading.of ? atNow(r.eyes?.[a]) : []))), r.found || r.reading.done === r.reading.of ? '' : h('span', null, `${r.reading.done} of ${r.reading.of}`), word('Stop', () => room.act(r, 'stop')))];
    if (r.state === 'running') return [asked, h('div', { class: 'thr-acts' }, doing(r, room.agentName), word('Stop', () => room.act(r, 'stop')))];
    if (r.state === 'stopped') return [asked, h('p', { class: 'thr-notice' }, r.problem || 'Stopped.'), h('div', { class: 'thr-acts' }, word('Go on', () => room.act(r, 'go-on')), word('Ask another', () => another(r)))];
    if (r.state === 'back') return [asked, h('div', { class: 'thr-acts' }, h('span', null, 'Taken back.'), word('Put it in again', () => room.act(r, 'take'))), ...findings(r)];
    if (r.against) { const l = findings(r); return [...(l.length ? l : [h('p', { class: 'thr-notice' }, r.brought ? 'Nothing is left.' : 'Nothing was found.')]), ...[r.problem, r.unasked].filter(Boolean).map((t) => h('p', { class: 'thr-notice' }, t))]; }
    const open = !c && entries(r).filter(disputed), pages = live(r.pages).filter((p) => p.path !== room.here && !open?.includes?.(p)), notes = live(r.changes).filter((x) => !open?.includes?.(x) && x.path && !x.beyond && (x.path !== room.here || x.state === 'waiting')), lost = r.changes.filter(lostOne).concat(r.dropped || []), homeless = r.pages.filter((p) => p.state === 'lost'), waits = [...pages, ...notes, ...r.changes.filter((x) => x.n && !x.beyond && !x.disputed && !x.suggestion && !x.problem)].filter((x) => x.state === 'waiting');       // cut off while it was put in
    if (!c && pages.length + notes.length) {
      const all = [...pages.map((p) => page(r, p)), ...[...Map.groupBy(notes, (x) => x.path)].map(([path, l]) => note(r, path, l))], rest = all.length > MOST + 1 ? all.slice(MOST) : [], more = rest.length && word(`${rest.length} more`, () => more.replaceWith(...rest)); out.push(h('div', { class: 'thr-sheets', 'data-many': Math.min(4, all.length + (all.length > 1 && Math.min(2, beyond(r).length))) }, rest.length ? [...all.slice(0, MOST), more] : all));
    }
    // The new words are already in ink on the page. Keep the old ones beside it.
    const own = live(r.changes).filter(x => x.path && x.path === room.here && !x.beyond && x.state === 'made' && x.words.trim());
    if (own.length) out.push(h('div', { class: 'thr-own' }, own.map(x => {
      const [left, right] = sentenceOf({ ...x, instead: x.words });
      const was = read(left + x.words + right).trim();
      return h('button', { type: 'button', class: 'thr-to', title: x.why || null, onclick: () => room.to(x) }, cutTo(was, 260));
    })));
    if (open?.length) out.push(h('div', { class: 'thr-disputes' }, open.map((e) => dispute(r, e))));
    if (!c && several) out.push(...(r.parts || []).flatMap((p) => [p.say && h('p', { class: 'thr-says' }, named(p.by), ' ', p.say), p.problem && h('p', { class: 'thr-notice' }, named(p.by), ' ', p.problem), p.unasked && h('p', { class: 'thr-notice' }, named(p.asks), ' ', p.unasked)]).filter(Boolean));
    if (!c && (r.problem || !(entries(r).length || r.say || r.found || r.parts?.some((p) => p.say || p.problem || p.unasked)))) out.push(h('p', { class: 'thr-notice' }, r.problem || 'Nothing came back.'));
    const says = c ? c.why : r.say; if (c?.beyond) out.push(h('p', { class: 'thr-how' }, FURTHER[c.beyond])); if (says || c) { const g = room.gloss(handOf(r, c), { kind: '', inferred: false, text: says || '' }); if (c?.words.trim()) g.querySelector('.gx').append(h('p', { class: 'thr-was' }, h('s', null, c.words.length > 320 ? c.words.slice(0, 300) + '…' : c.words))); if (c?.doubts) g.querySelector('.gx').append(...doubts(r, c)); out.push(g); }
    if (!c) for (const g of live(r.gone)) if (!open.includes(g)) out.push(h('p', { class: 'thr-gone' }, g.since && g.state === 'waiting' ? [h('i', null, g.title), ' stays: you have written in it since.'] : h('s', null, g.title), ' ', word(g.state === 'made' ? 'Keep it' : 'Let it go', () => room.act(r, g.state === 'made' ? 'back' : 'take', ids([g])))));
    if (!c && lost.length + homeless.length) out.push(h('details', { class: 'thr-lost' }, h('summary', null, [[lost.length, 'change'], [homeless.length, 'page']].filter(([n]) => n).map(([n, one]) => many(n, one)).join(', ') + ' not put in'), homeless.map((p) => h('p', null, h('i', null, p.title), ' ', p.begins || '')), lost.map((x) => h('p', { 'data-agent': handOf(r, x) }, h('i', null, x.where || x.title || base(x.ref || '')), ' ', h('s', null, x.words || ''), ' ', h('b', null, x.instead || ''), x.doubts ? doubts(r, x) : ''))));
    const keep = !c && waits.length ? [word(waits.some((x) => x.words !== undefined) ? 'Put it in' : waits.length > 1 ? 'Keep the pages' : 'Keep the page', () => room.act(r, 'take', ids(waits))), word('Leave it', () => room.act(r, 'leave', ids(waits)))] : [];
    const hereMade = !c && room.here && madeFiles(r) > 1 ? entries(r).filter((e) => e.path === room.here && e.state === 'made') : [];
    out.push(h('div', { class: 'thr-acts' }, c ? word('Take this back', () => room.act(r, 'back', ids([c]))) : keep, hereMade.length ? word('Take this note back', () => room.act(r, 'back', ids(hereMade)), { title: 'Takes back changes to this note only' }) : '', entries(r).some((e) => e.state === 'made') ? word('Step back', () => room.act(r, 'back'), { title: 'Takes all of it back' }) : '', word('Answer', () => room.answer(r)), word('Ask another', () => another(r, c)), !c && still(r).length ? word(many(still(r).length, 'finding'), (e) => { const l = e.target.closest('.thr:not(.nc-do), .nt-col').querySelector('.thr-finds'), all = l.closest('.nc-work, .thr-body'); all.scrollTop += l.getBoundingClientRect().top - all.getBoundingClientRect().top - 24; l.querySelector('button').focus({ preventScroll: true }); }, { class: 'thr-act thr-far' }) : ''), ...(c ? [] : [...further(r), ...findings(r)])); return out;
  };
}
