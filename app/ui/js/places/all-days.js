/* The whole archive on an earlier day: #days. The edge has a line for each day, as long as the number of pages that changed.
   Beside it, by place, the pages that are not as they were on the day you choose; each leads to its own earlier days. The
   whole day can be brought back: what is there now is kept as a day of its own first, and what you wrote since stays. */
import { A, api, refresh } from '../archive.js';
import { clock } from '../beside.js';
import { h } from '../dom.js';
import { daysHref, edge } from '../edge.js';
import { iso, longDate } from '../mind/daybook.js';
import { toast } from '../pieces.js';
import { go, replace } from '../router.js';

const FEW = 40; // pages of a place that are shown at once
const PLACES = [['note', 'Notes'], ['memory', 'Daybook'], ['manuscript', 'Studio'], ['annotations', 'Reader'], ['words', 'Reader'], ['discovery', 'Discoveries'], ['proposals', 'Discoveries'], ['book', 'Library'], ['book-source', 'Library'], ['question', 'Questions'], ['scholar', 'Sources'], ['summon', 'Conversations'], ['template', 'Templates']];
const LEFT = /^(state\.json$|privacy\/|discoveries\/(settings\.json|usage\.jsonl)$)/; // what going back leaves as it is
const UNSEEN = /^(memory\/agents\/|discoveries\/(feedback|judged)\.jsonl$|scholar\/returns\.jsonl$)/; // goes back with the day, and is no page of yours
const placeOf = f => PLACES.find(p => p[0] === (/^scholar\/projects\//.test(f.path) ? 'question' : /^templates\//.test(f.path) ? 'template' : f.domain))?.[1] || 'Other files';
const dayOf = v => (v.auto ? v.day : iso(new Date(v.at)));
const timeOf = v => dayOf(v) + 'T' + new Date(v.at).toTimeString().slice(0, 8);

/** What a page is called where you know it from, and where in its place it stands. */
export function named(f) {
  if (f.name) return [f.name, f.of || ''];
  const parts = f.path.split('/'), stem = parts.at(-1).replace(/\.[^.]+$/, '');
  if (f.domain === 'note') return [stem, parts.slice(2, -1).join(' › ')];
  if (f.domain === 'memory') {
    const day = /^\d{4}-\d\d-\d\d/.exec(stem)?.[0], m = A.get(decodeURIComponent((f.openRoute || '').split('/')[1] || ''));
    return [(m?.title !== day && m?.title) || (day ? longDate(day) : stem), ''];
  }
  if (f.domain === 'manuscript') {
    const draft = A.get(parts[1]), chapter = (draft?.chapters || []).find(c => c.file === parts.at(-1)); // one that is gone, or was named otherwise then, has only its file's name
    return stem === 'manuscript' ? [draft?.title || parts[1], ''] : [chapter?.title || (/^\d+$/.test(stem) ? 'Chapter ' + Number(stem) : stem.replace(/^\d+-/, '').replace(/-/g, ' ').replace(/^./, c => c.toUpperCase())), draft?.title || ''];
  }
  if (f.domain === 'words') return ['Words you looked up', ''];
  return [stem, ''];
}
const many = (list, one, more, rest, rests = rest) => (list.length ? `${list.length} ${list.length === 1 ? one + ' ' + rest : more + ' ' + rests}.` : null);
/** How much an Undo left: a draft is one, however many of its files are named. */
function leftOf(paths) {
  const drafts = new Set(paths.map(p => /^manuscripts\/([^/]+)\//.exec(p)?.[1]).filter(Boolean)).size, pages = paths.filter(p => !/^manuscripts\/[^/]+\//.test(p)).length;
  const say = (n, one) => (n ? (n === 1 ? 'a ' + one : `${n} ${one}s`) : null);
  return [say(drafts, 'draft'), say(pages, 'page')].filter(Boolean).join(' and ');
}
const halfway = paths => { const left = leftOf(paths || []); return 'It stopped halfway' + (left ? `, and ${left} ${/^a \w+$/.test(left) ? 'is not as it was' : 'are not as they were'}.` : '.'); };
/** How things stand after a day did not come back. That is asked for: the error does not know it. began: when the day was asked for.
    done: it came back after all, and only its answer was lost. stuck: something is left to do first, by this name. */
async function standing(e, id, undo, began) {
  const now = await api('GET', '/api/history/restore-status').catch(() => null), last = now?.lastReport, said = e.message || '', same = ' Everything is as it was.';
  if (!now) return { says: 'Alexandria did not answer. Some pages may have come back.' };
  if (!e.status && last?.endedIn === 'new' && last.snapshotId === id && Date.parse(last.at) > began - 1000) return { done: last };
  if (now.pendingRecovery) return { stuck: now.pendingPhase === 'committed' ? 'Finish' : 'Put everything back', says: e.status === 409 || now.pendingPhase === 'committed' ? 'An earlier day has not finished coming back.' : halfway(last?.notPutBack) };
  if (now.elsewhere?.length) return { says: 'Another computer is still bringing a day back. Open Alexandria there first.' };
  if (undo) return { says: `It could not be undone${/privacy choices/.test(said) ? ': what you keep from agents cannot be read' : ''}. What was there is kept as a day of its own.` };
  if (e.status === 409 && /damaged/.test(said)) return { says: 'A page of that day is damaged, so the day cannot be brought back.' + same };
  if (e.status === 409 && /privacy choices/.test(said)) return { says: 'What you keep from agents cannot be read, and they could see a private page of that day.' + same };
  return { says: 'It could not be brought back.' + same };
}
/** Pages of words can be read as they were, and your marks in a book; lists and settings of the app cannot. */
const read = f => (/\.(md|markdown|txt)$/i.test(f.path) && /^(note|memory|manuscript)$/.test(f.domain)) || f.domain === 'annotations';

export function mount(main, route, ctx) {
  const head = h('header', { class: 'tw-head' }), text = h('div', { class: 'ad-text' });
  const scroll = h('div', { class: 'ad scroller', tabindex: '0', role: 'group', 'aria-label': 'What is not as it was' }, text);
  const side = h('aside', { class: 'dy-side' }), page = h('div', { class: 'page two days all' }, head, scroll, side);
  main.append(page);
  let days = [], strip = null, gone = false, busy = false, turn = 0;
  const kept = new Map();

  const items = () => days.map(v => ({ key: v.id, at: timeOf(v), words: v.changed || 0 }));
  const list = async () => {
    const got = await api('GET', '/api/history/days');
    // A copy on which nothing had changed is not a day to go back to, unless you or the app gave it a name.
    days = got.days.filter(v => v.changed !== 0 || v.name).sort((a, b) => (timeOf(a) < timeOf(b) ? 1 : -1));
  };

  /** The page as the archive is now, whether a day came back or not. */
  async function again() {
    kept.clear();
    await refresh([{ kind: 'notes' }, { kind: 'memory' }]).catch(e => console.error(e));
    if (!gone) await list().then(() => { if (!gone) { strip.set(items()); return show(strip.at() ?? days[0].id); } }).catch(e => console.error(e)); // the archive is as it should be, whatever the screen says
    const to = head.querySelector('button') || side.querySelector('.eg-list');
    if (!gone && document.activeElement === document.body && !to?.disabled) to?.focus({ preventScroll: true });
  }
  /** Back to a day. id: a day, or what stood before the last one. Gives what the server says, or nothing when it did not work: then that is said. */
  async function restore(id, undo = false) {
    const began = Date.now();
    let done = null, not = null;
    try { done = await api('POST', `/api/history/days/${encodeURIComponent(id)}/restore`, undo ? { undo } : { keepNewerFiles: true }); }
    catch (e) { console.error(e); not = await standing(e, id, undo, began); done = not.done || null; }
    await again();
    if (!done) toast(not.says, not.stuck ? 60000 : 8000, not.stuck ? { label: not.stuck, run: putBack } : null);
    return done;
  }
  const atWork = async (job) => { busy = true; page.setAttribute('aria-busy', 'true'); try { await job(); } finally { busy = false; page.removeAttribute('aria-busy'); } };
  const wait = () => toast('Another day is on its way back. What was there before is kept as a day of its own.', 8000);
  /** What stopped halfway goes back to what was there before it began. */
  async function putBack() {
    if (busy) return wait();
    await atWork(async () => {
      toast('Going back…', 120000);
      const got = await api('POST', '/api/history/recover', {}).catch(e => (console.error(e), null));
      await again();
      if (!got || got.ok === false) toast(got ? halfway(got.notPutBack) : 'It could not be put back.', 60000, { label: 'Try again', run: putBack });
      else toast(got.endedIn === 'new' ? longDate(got.day || got.lastReport.day) + ' is back.' : 'Everything is as it was before.', 6000); // it can have been finished in another window
    });
  }
  const bringBack = (v, button) => (busy ? null : atWork(async () => {
    button.disabled = true;
    const slow = setTimeout(() => { button.textContent = 'Bringing it back…'; }, 400), done = await restore(v.id);
    clearTimeout(slow);
    if (!done) { if (button.isConnected) { button.disabled = false; button.textContent = 'Bring this day back'; if (document.activeElement === document.body) button.focus({ preventScroll: true }); } return; }
    const { checkpointId, madePrivate = [], changedMeanwhile = [], booksNotBroughtBack = [], notKept = [] } = done, day = longDate(dayOf(v));
    const but = [many(madePrivate, 'note stays', 'notes stay', 'closed to agents'), many(changedMeanwhile, 'page has', 'pages have', 'newer words and stays as it is', 'newer words and stay as they are'), many(booksNotBroughtBack, 'book stays', 'books stay', 'in the trash'), many(notKept, 'file was', 'files were', 'not kept from that day')].filter(Boolean);
    toast([day + ' is back.', ...but].join(' '), 20000, checkpointId ? { label: 'Undo', run: () => (busy ? wait() : atWork(async () => {
      toast('Going back…', 120000);
      const undone = await restore(checkpointId, true), left = undone?.leftFiles || [];
      if (undone) toast(left.length ? `As it was, except ${leftOf(left)} you have changed since.` : 'As it was.', 6000);
    })) } : null);
  }));

  function row(f, v, before) {
    const [title, place] = named(f), is = f.status === 'removed-since' ? 'Gone' : 'Changed';
    return h(read(f) ? 'a' : 'div', { class: 'ad-row', href: read(f) ? daysHref(f.path, 'snap:' + v.id) : null }, h('b', null, title), h('span', null, place), h('i', { class: before?.status === f.status ? 'again' : null }, is)); // said once for all that follow
  }
  function group(name, files, v) {
    const rows = files.map((f, i) => () => row(f, v, files[i - 1])), first = rows.slice(0, FEW).map(f => f());
    const more = rows.length > FEW ? h('button', { type: 'button', class: 'mbt ad-more', onclick: () => { const rest = rows.slice(FEW).map(f => f()); more.replaceWith(...rest); rest.find(x => x.href)?.focus(); } }, `${(rows.length - FEW).toLocaleString()} more`) : null;
    return h('section', null, h('h2', null, name), first, more);
  }
  async function show(id) {
    const mine = ++turn, v = days.find(x => x.id === id);
    if (!v) return;
    replace('#days?v=' + encodeURIComponent(id));
    const day = dayOf(v), d = new Date(v.at), title = h('h1', null, longDate(day)), sub = h('span', { class: 'ad-when' }, new Date(day + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long' }) + ', ' + clock(d) + (v.name ? ' · ' + v.name : ''));
    head.replaceChildren(h('div', null, title, sub));
    text.classList.add('old');
    let got;
    try { if (!kept.has(id)) kept.set(id, api('GET', `/api/history/days/${encodeURIComponent(id)}`)); got = await kept.get(id); }
    catch (e) { kept.delete(id); if (mine === turn && !gone) text.replaceChildren(h('p', { class: 'ad-none' }, 'It could not be read.')); return; }
    if (mine !== turn || gone) return;
    const apart = got.files.filter(f => (f.status === 'changed' || f.status === 'removed-since') && !f.referenceOnly && !LEFT.test(f.path) && !UNSEEN.test(f.path));
    const chapters = new Set(apart.filter(f => /^manuscripts\/.*\.md$/.test(f.path)).map(f => f.path.split('/')[1])); // a draft whose chapters are named is not named again
    const by = new Map();
    for (const f of apart) { if (f.path.endsWith('/manuscript.json') && chapters.has(f.path.split('/')[1])) continue; const name = placeOf(f); by.set(name, [...(by.get(name) || []), f]); }
    const names = [...new Set([...PLACES.map(p => p[1]), 'Other files'])].filter(n => by.has(n));
    for (const files of by.values()) files.sort((a, b) => (a.status === b.status ? named(a)[0].localeCompare(named(b)[0], undefined, { numeric: true }) : a.status === 'removed-since' ? -1 : 1));
    text.classList.remove('old');
    text.replaceChildren(...(names.length ? names.map(n => group(n, by.get(n), v)) : [h('p', { class: 'ad-none' }, 'Everything is as it was.')]));
    scroll.scrollTop = 0;
    if (names.length) { const b = h('button', { type: 'button', class: 'mbt main', onclick: () => bringBack(v, b) }, 'Bring this day back'); head.append(b); }
  }
  async function start() {
    try { await list(); }
    catch { if (!gone) page.replaceChildren(h('div', { class: 'mind-empty' }, h('h1', null, 'It could not be read'), h('button', { type: 'button', class: 'mbt main big', onclick: () => { page.replaceChildren(head, scroll, side); start(); } }, 'Try again'))); return; }
    if (gone) return;
    if (!days.length) return page.replaceChildren(h('div', { class: 'mind-empty' }, h('h1', null, 'No earlier days yet'), h('a', { class: 'mbt main big', href: '#library' }, 'Go to the Library')));
    const want = route.query.get('v'), first = days.find(v => v.id === want) || days[0];
    strip = edge(items(), { chosen: first.id, choose: show, plain: true });
    side.replaceChildren(strip.el);
    strip.el.addEventListener('keydown', e => { const to = e.key === 'Enter' && text.querySelector('a, button'); if (to) { e.preventDefault(); to.focus(); } }); // from the day to its pages
    show(first.id);
    if (!page.contains(document.activeElement)) side.querySelector('.eg-list').focus({ preventScroll: true });
  }
  start();
  ctx.onKey(['Escape'], () => ctx.back());
  return { focus: () => page.querySelector('.eg-list, a, button')?.focus(), destroy: () => { gone = true; strip?.destroy(); } };
}
