/* Places and addresses: one history, one way to go somewhere.
   An address is #place/what?at=where. Every move is a real browser history entry carrying its number
   ({ ax: n }), so the app's Back is the browser's Back. */
import { A, agentName, date, defaultChapter, defaultText, firstChapterOf } from './archive.js';
import { emit } from './bus.js';
import { toast } from './pieces.js';
import { state } from './state.js';
import { store } from './store.js';

export const PLACES = [
  { id: 'library',      key: '1', name: 'Library',         line: 'Every book on your shelves, and your manuscripts. Choose one; Open reads it.' },
  { id: 'reader',       key: '2', name: 'Reader',          line: 'The book open. Your notes stand on the right, the agents on the left.' },
  { id: 'studio',       key: '3', name: 'Studio',          line: 'Your manuscripts, editable. The agents answer in the left margin.' },
  { id: 'human-memory', key: '4', name: 'Your memory',     line: 'Your own words: journals, letters, conversations. Never rewritten by a machine.' },
  { id: 'agent-memory', key: '5', name: 'Agents’ memory',  line: 'What each agent believes about you and your work. Its reading, fallible and revisable.' },
  { id: 'discovery',    key: '6', name: 'Discoveries',     line: 'Connections the agents found unasked. Keep, contest or dismiss them.' },
  { id: 'graph',        key: '7', name: 'Graph',           line: 'Everything at once.' },
];

/** '#reader/t-emma-3?at=x' in parts: { surface, arg, query, hash, state }. */
export function parse(hash) {
  const h = (hash || '').replace(/^#/, '') || 'library';
  const [path, q] = h.split('?');
  const parts = path.split('/');
  return { surface: parts[0], arg: parts.slice(1).join('/') || null, query: new URLSearchParams(q || ''), hash: '#' + h, state: null };
}
export const currentSurface = () => (state.route && state.route.surface) || 'library';

// ---------- names ----------
export function bookName(id) {
  const t = id && A.get(id);
  if (!t) return '';
  const w = (t.workId && A.get(t.workId)) || t;
  return w.short || w.title || '';
}
/** What an address is called: "Reader · Emma", "Your memory · 3 Mar 2026". The book, never a place in it. */
export function placeName(r) {
  const p = PLACES.find(x => x.id === r.surface);
  if (!p) return 'Library';
  let what = '';
  if (r.surface === 'reader') what = bookName(r.arg || lastText('reader'));
  else if (r.surface === 'studio') {
    const c = A.get(r.arg || lastText('studio'));
    const m = c && (c.manuscriptId ? A.get(c.manuscriptId) : c);
    what = (m && m.title) || '';
  } else if (r.surface === 'agent-memory' && r.arg) what = agentName(r.arg.split('/')[0]);
  else if (r.surface === 'human-memory' && r.arg) { const m = A.get(r.arg); what = m ? date(m.date) : ''; }
  return p.name + (what ? ' · ' + what : '');
}

// ---------- history ----------
// trail mirrors the browser's entries (address, the scroll you left there, and a place's own finer
// position) for the tab's session, so a reload keeps Back working. at is where you are in it.
export const trail = { entries: [], at: 0 };
const saveTrail = () => { try { sessionStorage.setItem('alexandria.trail', JSON.stringify(trail)); } catch (e) {} };
export const scrollTop = () => { const s = document.querySelector('#main .scroller'); return s ? s.scrollTop : 0; };
const leaveMark = () => {
  const cur = trail.entries[trail.at];
  if (cur && state.route && cur.hash === state.route.hash) cur.scroll = scrollTop();
};
const addEntry = hash => { trail.at++; trail.entries.length = trail.at; trail.entries[trail.at] = { hash, scroll: 0 }; };
/** The entry Back goes to, or null. */
export const behind = () => trail.entries[trail.at - 1] || null;

function arrive(restore = null) {
  const r = parse(location.hash);
  if (state.route && state.route.hash === r.hash && restore == null) return;
  r.state = trail.entries[trail.at].state || null;
  r.restored = restore != null; // you were here before, and are put back where you were
  state.route = r;
  emit('route', { restore });
}

/** Goes to an address and draws it. replace: in place of the entry you are on. */
export function go(hash, opts = {}) {
  if (!hash.startsWith('#')) hash = '#' + hash;
  if (hash === location.hash) { state.route = Object.assign(parse(hash), { state: state.route.state }); emit('route'); return; }
  leaveMark();
  if (opts.replace) { trail.entries[trail.at] = { hash, scroll: 0 }; history.replaceState({ ax: trail.at }, '', hash); }
  else { addEntry(hash); history.pushState({ ax: trail.at }, '', hash); }
  saveTrail();
  arrive();
}

/** Draws the open place again, where you are in it. */
export const redraw = ({ keepScroll = true } = {}) => emit('route', { keepScroll });

/** Changes the address you are on without drawing anything: for a place that moves by itself, such as
    a Reader running on into the next chapter. finer is given back as route.state when you return. */
export function replace(hash, { state: finer = null } = {}) {
  if (!hash.startsWith('#')) hash = '#' + hash;
  trail.entries[trail.at] = { hash, scroll: scrollTop(), state: finer };
  history.replaceState({ ax: trail.at }, '', hash);
  saveTrail();
  state.route = Object.assign(parse(hash), { state: finer });
  emit('address');
}

export function back() {
  if (trail.at <= 0) { toast('Nothing to go back to: this is where you started.'); return; }
  history.back();
}

// Browser back and forward, a link in the page, or an address typed by hand: all land here.
function onBrowserMove() {
  const st = history.state, here = location.hash || '#library';
  const known = st && typeof st.ax === 'number' && trail.entries[st.ax];
  if (known && known.hash === here) {
    if (st.ax === trail.at && state.route && state.route.hash === here) return;
    leaveMark(); trail.at = st.ax; saveTrail();
    arrive(known.scroll || 0);
    return;
  }
  if (state.route && state.route.hash === here) return;
  // A new entry the browser made (a link): number it and add it after where you are.
  leaveMark(); addEntry(here);
  history.replaceState({ ax: trail.at }, '', here); saveTrail();
  arrive();
}

/** An address you come back to: where you had read to, not the note or passage you first came for. */
function whereYouWere(hash) {
  const r = parse(hash);
  if (!r.query.has('at') || store.get('scroll.' + r.arg, null) == null) return hash;
  r.query.delete('at');
  return '#' + r.surface + '/' + r.arg + (r.query.size ? '?' + r.query : '');
}

/** The first arrival: the address in the bar, or where you left off. */
export function startRouter({ fresh = false } = {}) {
  if (fresh) try { sessionStorage.removeItem('alexandria.trail'); } catch (e) {}
  let finer = null;
  const last = store.get('lastPlace', null);
  if (!fresh && location.hash.length < 2 && typeof last === 'string' && last.startsWith('#')) {
    const r = parse(last);
    const lists = ['human-memory', 'agent-memory', 'discovery'];
    if (!r.arg || A.get(r.arg) || lists.includes(r.surface)) { history.replaceState(null, '', whereYouWere(last)); finer = store.get('lastPlaceState', null); }
  }
  const here = location.hash.length > 1 ? location.hash : '#library';
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('alexandria.trail') || 'null'); } catch (e) {}
  const st = history.state;
  if (saved && st && typeof st.ax === 'number' && saved.entries[st.ax] && saved.entries[st.ax].hash === here) {
    trail.entries = saved.entries; trail.at = st.ax; // a reload
    trail.entries[trail.at].hash = whereYouWere(here);
    history.replaceState(st, '', trail.entries[trail.at].hash);
  }
  else { trail.entries = [{ hash: here, scroll: 0, state: finer }]; trail.at = 0; history.replaceState({ ax: 0 }, '', here); }
  saveTrail();
  addEventListener('popstate', onBrowserMove);
  addEventListener('hashchange', onBrowserMove);
  arrive();
}

// ---------- the text last open, and where you were in it ----------
export function lastText(surface) {
  const saved = store.get('last.' + surface, null);
  if (saved && A.get(saved)) return saved;
  return surface === 'studio' ? defaultChapter() : defaultText();
}
export function savedScroll(r) {
  if (!['reader', 'studio'].includes(r.surface) || r.query.get('at')) return null;
  const id = r.arg || lastText(r.surface);
  return id ? store.get('scroll.' + id, null) : null;
}

// ---------- the address of a thing ----------
/** Where opening a book or a manuscript goes. */
export function openTarget(id) {
  const w = id && A.get(id);
  if (!w) return null;
  if (id.startsWith('ms-')) { const ch = firstChapterOf(w); return '#studio/' + (ch ? ch.id : id); }
  return '#reader/' + (w.anchorTexts && w.anchorTexts.length ? w.anchorTexts[0] : id);
}
export function openLabel(w) {
  if (!w) return 'Open';
  if (w.id.startsWith('ms-')) return 'Open in the Studio';
  const texts = w.anchorTexts || [], passages = w.passages || [];
  if (texts.length > 1) return 'Read (' + texts.length + ' chapters)';
  if (texts.length) { const t = A.get(texts[0]); return 'Read ' + ((t && (t.label || t.title)) || w.short || w.title); }
  if (passages.length) return 'Open your ' + passages.length + ' passage' + (passages.length > 1 ? 's' : '') + ' and notes';
  return 'Open record';
}
/** Where anything in the archive can be seen, by its id. */
export function hrefFor(id) {
  const x = A.get(id);
  switch (A.typeOf(id)) {
    case 'block': case 'footnote': return '#reader/' + id.split(':')[0] + '?at=' + id;
    case 'text': return '#reader/' + id;
    case 'annotation': return '#reader/' + (x.textId || x.workId) + '?at=' + id;
    case 'passage': return '#reader/' + x.workId + '?at=' + id;
    case 'work': case 'manuscript': return openTarget(id);
    case 'chapter': return '#studio/' + id;
    case 'memory': return '#human-memory/' + id;
    case 'discovery': return '#discovery/' + id;
    case 'understanding': case 'interpretation': case 'hypothesis': case 'research': return '#agent-memory/' + x.agent + '/' + id;
    case 'summons': return x.anchor && x.anchor.ref && x.anchor.ref !== id ? hrefFor(x.anchor.ref) : null;
    default: return null;
  }
}
