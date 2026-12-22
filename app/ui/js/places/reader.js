/* Reader: a book open, with your marks and notes on the right and the agents on the left. The book itself is ui/reader;
   this gives it the archive, the agents' words and an address. */
import { A, AGENTS, agentName, api, refresh } from '../archive.js';
import { askOpen, openAsk } from '../ask.js';
import { emit } from '../bus.js';
import { h, lead } from '../dom.js';
import { hand } from '../hand.js';
import { agentGloss, answersFor, drawFurniture } from '../page.js';
import { emptyState } from '../pieces.js';
import { go } from '../router.js';
import { scale } from '../scale.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { mount as openReader } from '../../reader/index.js';
import { chooseBook } from './library.js';

// Kept when the place is drawn again (another theme, an agent's arrangement), so the same words stay under the eye.
let now = null; // { host, arg, reader, page, leaving }
let wrote = false;

// What agents said about this chapter: thoughts from their memory, and answers you asked for here.
function glosses(P) {
  const has = id => P.blocks.has(id), first = P.chapter.blocks[0]?.id;
  const readings = AGENTS.flatMap(agent => (A.agent(agent)?.memory?.interpretations || []).filter(x => has(x.target)).map(x => {
    const { lead: text, rest } = lead(x.text, 34);
    return { agent, target: x.target, el: agentGloss(agent, {
      kind: 'reading', title: x.title, text, fullText: rest ? x.text : null,
      foot: h('a', { href: '#agent-memory/' + agent + '/' + x.id }, 'in ' + agentName(agent) + '’s memory'),
    }) };
  }));
  return readings.concat(answersFor(to => (has(to.ref) ? to.ref : has(to.block) ? to.block : to.textId === P.id ? first : null)).map(x => ({ ...x, summons: x.id })));
}

// Your marks change in memory at once; the rest of the archive is read again when you leave the book.
export function remember(action, a) {
  wrote = true;
  const i = A.annotations.findIndex(x => x.id === a.id), at = i < 0 ? a : A.annotations[i];
  if (action === 'add') A.annotations.push(a);
  else if (i >= 0) { if (action === 'remove') A.annotations.splice(i, 1); else Object.assign(at, a); }
  emit('archive:changed', { changes: [{ kind: 'annotation', action, id: a.id, workId: at.workId, textId: at.textId }] });
}

// Words that are not in the archive yet have changed: the desktop app keeps a copy of them.
export const unsaved = () => dispatchEvent(new Event('ax:unsaved'));
export const asset = (work, src) => (src && src.startsWith('/') ? src : `/api/works/${encodeURIComponent(work)}/assets/${src}`);
const isShown = id => { const el = document.getElementById(id); return el && !el.hidden; };
const context = shell => ({
  A, store, api, remember, glosses, go, local: window.localStorage, session: window.sessionStorage, unsaved,
  scale: () => scale,
  tuned: () => { const t = hand.layout.tune || {}; return { size: t.size, leading: t.leading, chars: t.measure }; },
  notesUnder: () => hand.layout.notes === 'inline',
  foldLeft: () => hand.layout.glosses === 'folded',
  asset,
  furniture: P => { if (state.route.surface === 'reader') drawFurniture(P); },
  ask: sel => { const s = getSelection(); s.removeAllRanges(); s.addRange(sel.range); openAsk(); },
  opened(P) { if (now) now.page = P; P.lay = () => P.flow.settle(P); },
  replace: (address, more) => { if (state.route.surface !== 'reader') return; shell.replace(address, more); if (now) now.arg = state.route.arg; },
  quiet: yes => document.body.classList.toggle('reading-quiet', yes),
  over: e => ['theme-menu', 'hand'].some(isShown) || (askOpen() && /^([kcx]|escape)$/i.test(e.key)),
  empty: host => host.append(h('div', { class: 'page reading reader' }, emptyState('No book open.', { label: 'Import', onclick: chooseBook }))),
});

export function mount(main, route, shell) {
  if (now) { clearTimeout(now.leaving); main.append(now.host); }
  if (now && now.reader.flow && (!route.query.get('at') && (now.arg === route.arg || !route.arg || now.reader.work === route.arg || now.reader.flow.active?.id === route.arg))) now.reader.again();
  else if (!now || !now.reader.flow || !now.reader.show(route)) {
    if (now) close();
    const it = now = { host: h('div', { class: 'reader-place' }), arg: route.arg, reader: null, page: null, leaving: 0 };
    main.append(it.host);
    it.reader = openReader(it.host, route, context(shell));
  } else now.arg = route.arg;
  const it = now;
  return {
    get page() { return it.page; },
    key: e => (it.reader.key ? it.reader.key(e) : false),
    focus: () => it.reader.flow?.active?.col || it.host.querySelector('button'),
    destroy() { it.leaving = setTimeout(() => { if (now === it) close(); }); },
  };
}
function close() {
  clearTimeout(now.leaving); now.reader.destroy(); now.host.remove(); now = null;
  if (wrote) { wrote = false; refresh().catch(e => console.error(e)); }
}
