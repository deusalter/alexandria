/* A page as it stood on an earlier day: #days/<where its file is>, or #days/<id> for a day of the daybook. Its edge of days at the side, and beside today's page
   the one you choose: one text where they agree, two where they do not. Bring the earlier one back, keep it beside
   today's, or press the passages you want again and make one page of them. What stood there goes to the trash.
   Of a book it shows your marks and notes in it, one by one (../marks.js). */
import { dec } from '../address.js';
import { A, api, refresh } from '../archive.js';
import { clock, inside, none, same, when } from '../beside.js';
import { h } from '../dom.js';
import { chapterNameAt } from '../found-headings.js';
import { edge } from '../edge.js';
import { fold, holds, seek, termsOf } from '../match.js';
import { marksApart } from '../marks.js';
import { mount as allDays, named } from './all-days.js';
import { calledOf, iso, isYours, longDate } from '../mind/daybook.js';
import { nothing, toast } from '../pieces.js';
import { go, replace } from '../router.js';
import { changes, forks, together, words } from '../two.js';

const WEEK = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const dayOf = v => (v.source === 'snapshot' ? v.day : iso(new Date(v.at)));
const HEAD = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)?/; // the lines at the top of a day's file, as the server has them
const LONG = 160; // letters: about two lines of a passage
const written = new Map(); // what you made by hand and have not kept yet, by the passages it began with

export function mount(main, route, ctx) {
  if (!route.arg) return allDays(main, route, ctx); // every page at once
  const asked = dec(route.arg || '');
  let path = asked.includes('/') ? asked : null, yours = null; // a day of the daybook is asked for by its id
  const head = h('header', { class: 'tw-head' }), tops = h('div', { class: 'tw-tops' }), text = h('div', { class: 'tw-text' });
  const scroll = h('div', { class: 'tw scroller', tabindex: '0', role: 'group', 'aria-label': 'Now, and the day you chose' }, text);
  const side = h('aside', { class: 'dy-side' }), page = h('div', { class: 'page two days' }, head, tops, scroll, side);
  main.append(page);
  let all = null, list = [], strip = null, open = null, parts = [], chapters = [], picks = [], back = null, gone = false, busy = false, turn = 0;
  const kept = new Map(), taken = new Map(); // version → what the archive said of it, and what you pressed in it

  let on = route.query.get('on'); // the day that says whose name it is: another page may have it now
  const onDay = () => (on ? '&on=' + encodeURIComponent(on) : '');
  const press = (label, act, cls = '') => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act }, label);
  const ofBook = () => all?.domain === 'annotations';
  const away = () => ofBook() && !A.get(all.path.split('/').pop().replace(/\.jsonl$/, '')); // the book itself is not in the Library any more
  const home = () => (away() ? '#days' : ((all?.currentExists || ofBook()) && all.openRoute) || '#human-memory');
  const there = () => (away() ? '#days' : open.openRoute || home());
  function name() {
    if (all.domain === 'manuscript' || ofBook()) return named({ ...all, path: path || all.path })[0];
    if (all.domain !== 'memory') return all.title.split('/').pop();
    const day = /\d{4}-\d\d-\d\d/.exec(path)?.[0], m = A.get(decodeURIComponent((all.openRoute || '').split('/')[1] || ''));
    return calledOf(m) || (day ? longDate(day) : all.title);
  }
  const fresh = () => refresh([{ kind: 'notes' }]).catch(e => console.error(e));

  async function act(what) {
    if (busy) return;
    busy = true;
    try { await what(); }
    catch (e) {
      if (e.status === 409) { kept.clear(); taken.clear(); await read(open?.version.id, back && page.querySelector('.tw-hand')?.value); toast('It has just changed. Look again.', 6000); }
      else toast('Not saved. Try again.');
    }
    busy = false;
  }
  const restore = (versionId, rev, mode = 'replace') => api('POST', '/api/history/page/restore', { path, on, versionId, mode, expectedCurrentRev: rev });
  const bringBack = () => act(async () => {
    const done = await restore(open.version.id, open.currentRev);
    await fresh();
    if (!gone) go(done.openRoute || there(), { replace: true });
    const undoId = done.checkpointId ? 'snap:' + done.checkpointId : done.wasAbsent ? 'absent' : null;
    toast('Brought back.', 8000, undoId ? { label: 'Undo', run: async () => {
      try { await restore(undoId, done.newRev); await fresh(); go(there()); toast('As it was.'); }
      catch (e) { toast(e.status === 409 ? 'You have written on it since. It stays.' : 'Not saved. Try again.'); }
    } } : null);
  });
  const beside = () => act(async () => {
    await restore(open.version.id, open.currentRev, 'keep-both');
    await fresh();
    if (!gone) go(home(), { replace: true });
    toast('Kept beside it.');
  });

  function fork(x, i) {
    const one = (which, a, b) => !yours ? h('div', { class: 'tw-side', 'aria-label': none(a) ? 'Nothing here' : null }, inside(a, b)) : h('button', { type: 'button', class: 'tw-side', 'aria-pressed': String(picks[i] === which), 'aria-label': none(a) ? 'Nothing here' : null,
      onclick: e => {
        picks[i] = picks[i] === which ? undefined : which;
        [...row.children].forEach((s, k) => s.setAttribute('aria-pressed', String(picks[i] === ['mine', 'theirs'][k])));
        row.classList.toggle('chosen', !!picks[i]); page.classList.toggle('taking', picks.some(p => p === 'theirs'));
      } }, inside(a, b));
    const row = h('div', { class: 'tw-fork' + (picks[i] ? ' chosen' : ''), role: 'group', 'aria-label': 'Where they differ' }, one('mine', x.mine, x.theirs), one('theirs', x.theirs, x.mine));
    return row;
  }
  /** A mark: the passage, and under it what you wrote. Beside another, the words that differ are marked. */
  const markOf = (m, other) => [m.quote && (other?.quote === m.quote && m.quote.length > LONG ? passage(m.quote) : h('span', { class: 'tw-quote' }, inside(m.quote, other === undefined ? m.quote : other?.quote ?? null))), m.note && h('span', { class: 'tw-said' }, inside(m.note, other === undefined ? m.note : other?.note ?? null))];
  /** A long passage that is the same on both days says only which it is: what differs stands under it. Pressed, it is whole on both sides. */
  const passage = words => h('button', { type: 'button', class: 'tw-quote tw-long', 'aria-expanded': 'false', onclick: e => {
    const whole = e.currentTarget.getAttribute('aria-expanded') !== 'true';
    for (const b of e.currentTarget.closest('.tw-fork').querySelectorAll('.tw-long')) b.setAttribute('aria-expanded', String(whole));
  } }, h('span', null, words));
  const markSide = (m, other) => h('div', { class: 'tw-side', 'aria-label': m ? null : 'Nothing here' }, m ? markOf(m, other) : inside(null, ''));
  /** The marks in a book, chapter by chapter. Those that are the same stay folded, when others are not. */
  function marksOf(whole) {
    const workId = ofBook() ? path.split('/').pop().replace(/\.jsonl$/, '') : null;
    const work = workId ? A.get(workId) : null;
    const names = new Map(chapters.map(c => [c.id, c.title || c.label])), out = [];
    let heading = null, run = [];
    const fold = () => {
      const all = run; run = [];
      if (whole || all.length < 3) { out.push(...all.map(f => f())); return; }
      const more = press(`${all.length} more`, () => { const got = all.map(f => f()); more.replaceWith(...got); got[0].tabIndex = -1; got[0].focus({ preventScroll: true }); }, 'tw-more');
      out.push(more);
    };
    for (const x of parts) {
      const sampleMark = x.same || x.mine || x.theirs;
      const chapHeading = chapterNameAt(work, { textId: x.chapter, block: x.target || sampleMark?.target || sampleMark?.block }, names.get(x.chapter) || '');
      if (chapHeading !== heading) { fold(); heading = chapHeading; if (heading) out.push(h('h2', { class: 'tw-chapter' }, heading)); }
      if (x.same) run.push(() => h('div', { class: 'tw-same tw-mark' }, markOf(x.same)));
      else { fold(); out.push(h('div', { class: 'tw-fork', role: 'group', 'aria-label': 'Where they differ' }, markSide(x.mine, x.theirs), markSide(x.theirs, x.mine))); }
    }
    fold();
    return out;
  }
  /** The day you chose, and today's page beside it. */
  function show() {
    back = null;
    const v = open.version, d = new Date(v.at), day = dayOf(v), here = open.currentExists, apart = parts.some(x => !('same' in x));
    let n = 0;
    page.classList.toggle('alone', !here); page.classList.toggle('taking', picks.some(p => p === 'theirs'));
    head.replaceChildren(h('h1', null, name()), ...(here && apart && !ofBook() ? [press('Keep beside', beside), yours ? press('Put together', byHand, 'tw-go') : null].filter(Boolean) : []));
    const then = h('div', null, h('div', { class: 'tw-who' }, h('b', null, longDate(day)), h('span', null, WEEK[new Date(day + 'T12:00').getDay()] + ', ' + clock(d))), here && !apart ? null : press('Bring back', bringBack, 'tw-keep'));
    tops.replaceChildren(...(here ? [h('div', null, h('div', { class: 'tw-who' }, h('b', null, 'Now'), h('span', null, when(open.current.mtime))))] : []), then);
    text.replaceChildren(...ofBook() ? marksOf(!here || !apart) : parts.map((x, i) => ('same' in x ? same(x.same, { title: name(), path, first: i === 0, last: i === parts.length - 1, whole: !here || !apart }) : fork(x, n++))));
    scroll.scrollTop = 0;
    if (sought.length && toWhatDiffers([...text.querySelectorAll('.tw-fork'), ...text.querySelectorAll('.tw-mark, p, li, blockquote, h1, h2, h3')].find(x => holds(fold(x.textContent), sought)), whereSought)) sought = []; // what Search found, the first time
    else if (here && apart) toWhatDiffers();
  }
  let sought = termsOf(route.query.get('q') || '');
  /** Where the words that Search found stand in this: many passages can be one that differs. */
  function whereSought(el) {
    for (const part of [...el.querySelectorAll('.tw-side'), el]) for (const m of part.textContent.matchAll(/[^\n]+/g)) {
      if (!holds(fold(m[0]), sought)) continue;
      let at = m.index + seek(fold(m[0]), sought[0]); const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT), r = document.createRange();
      while (walk.nextNode()) { if (at < walk.currentNode.length) { r.setStart(walk.currentNode, at); r.setEnd(walk.currentNode, at + 1); return r.getClientRects()[0]; } at -= walk.currentNode.length; }
    }
    return null;
  }
  /** The first words that differ are in sight, and where their passage begins too when both fit. Or this passage. */
  function toWhatDiffers(f = text.querySelector('.tw-fork'), where = null) {
    if (!f) return false;
    const top = scroll.getBoundingClientRect().top, tall = scroll.clientHeight, y = r => r.top - top;
    const its = y(f.getBoundingClientRect()), words = Math.min(...[...f.querySelectorAll('mark')].map(m => y(m.getClientRects()[0] || f.getBoundingClientRect())), Infinity);
    const spot = f && where?.(f), at = spot ? y(spot) : words === Infinity ? its : words;
    if (at > tall * .7) scroll.scrollTop = Math.max(its - tall * .3, at - tall * .6);
    return true;
  }
  /** Today's page with the passages you want again, yours to finish by hand before it is kept. */
  function byHand(given) {
    const all = together(parts, parts.filter(x => !('same' in x)).map((_, i) => (picks[i] === 'theirs' ? { theirs: true } : { mine: true })));
    const made = open.domain === 'memory' && /^\uFEFF?---/.test(open.currentText) ? all.replace(/^[ \t]*\n/, '') : all; // the line under the top of its file is not one of yours
    const from = path + '\n' + made, box = h('textarea', { class: 'tw-hand', 'aria-label': name(), spellcheck: 'true' });
    box.value = typeof given === 'string' ? given : written.get(from) ?? made;
    if (typeof given === 'string') written.set(from, given);
    const fit = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 'px'; };
    box.addEventListener('input', () => { fit(); written.set(from, box.value); });
    back = () => { show(); page.querySelector('.tw-go')?.focus(); };
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } });
    const save = () => act(async () => {
      const content = /\r\n/.test(open.currentText) ? box.value.replace(/\n/g, '\r\n') : box.value;
      const was = await yours.was();
      await api('POST', '/api/history/snapshot', { name: 'Before an earlier day was put together' }); // the page as it stands is one of its days
      await yours.put(content, was);
      written.delete(from); await fresh();
      if (!gone) go(home(), { replace: true });
      toast('Kept.');
    });
    page.classList.remove('taking');
    head.replaceChildren(h('h1', null, name()), press('Back to both', back), press('Keep this', save, 'main'));
    tops.replaceChildren(); text.replaceChildren(box);
    fit(); box.focus({ preventScroll: true }); box.setSelectionRange(0, 0); scroll.scrollTop = 0;
  }

  /** How a page of yours is written: a note, a chapter, or a day of the daybook. Before anything else, that it is still the one you see. */
  const unchanged = async () => { if ((await api('GET', '/api/history/page?path=' + encodeURIComponent(path) + onDay())).currentRev !== open.currentRev) throw Object.assign(new Error('changed'), { status: 409 }); };
  function writer() {
    if (/^memory\/notes\/.+\.(md|markdown|txt)$/i.test(path))
      return { was: unchanged, put: content => api('PUT', '/api/notes/file', { path: path.slice('memory/notes/'.length), content, expectedRev: open.currentRev }) };
    const [, draft, n] = (all.domain === 'manuscript' && /^#studio\/([^/]+)\/(\d+)$/.exec(all.openRoute || '')) || [];
    if (draft && A.manuscripts.find(m => m.id === draft)?.chapters.some(c => c.n === +n)) // of two files with one number, only the one in the list has the words that are here
      return { was: unchanged, put: text => api('PUT', `/api/manuscripts/${draft}/chapters/${+n}`, { text, expectedRevision: open.currentRev }) };
    const id = all.domain === 'memory' && decodeURIComponent((all.openRoute || '').split('/')[1] || ''), m = id && A.get(id);
    if (!m || !isYours(m)) return null;
    const at = '/api/memory/' + encodeURIComponent(id);
    return {
      was: async () => { const { body } = await api('GET', at); await unchanged(); if (open.currentText.replace(HEAD, '') !== body) throw Object.assign(new Error('changed'), { status: 409 }); return body; },
      put: (body, was) => api('PUT', at, { body, was }),
    };
  }
  const get = id => { if (!kept.has(id)) kept.set(id, api('GET', '/api/history/page/version?path=' + encodeURIComponent(path) + '&versionId=' + encodeURIComponent(id) + onDay())); return kept.get(id); };
  async function choose(id, given) {
    const mine = ++turn;
    replace(route.hash.split('?')[0] + '?v=' + encodeURIComponent(id) + onDay()); // so that a reload, and Back, find this day
    let got;
    try { got = await get(id); } catch (e) { kept.delete(id); if (mine === turn && !gone) toast('It could not be read.'); return; }
    if (mine !== turn || gone) return;
    open = got;
    if (!taken.has(id)) taken.set(id, []);
    picks = taken.get(id);
    const lines = got.diff.length || got.currentText === got.text ? got.diff : [{ type: 'removed', text: got.currentText }, { type: 'added', text: got.text }]; // too long to go through line by line
    if (ofBook()) { parts = got.currentExists ? marksApart(got.currentText, got.text, chapters.map(c => c.id)) : marksApart(got.text, got.text, chapters.map(c => c.id)); show(); return; }
    const cut = got.domain === 'memory' ? words(got.currentExists ? lines : got.text.split(/\r?\n/).map(t => ({ type: 'same', text: t }))) : lines;
    parts = got.currentExists ? forks(cut.length ? cut : [{ type: 'same', text: got.text }]) : [{ same: got.domain === 'memory' ? cut.map(x => x.text).join('\n') : got.text }];
    if (typeof given === 'string') byHand(given); else show();
  }

  /** Out of every day, for good. It is asked once. */
  function forget() {
    const ask = press('Forget these days', () => {
      const no = press('Keep them', () => { box.replaceWith(ask); ask.focus(); });
      const box = h('div', { class: 'dy-ask', role: 'group', 'aria-label': 'Forget these days' }, h('p', null, 'Every earlier day of this page goes, for good.' + (all.currentExists ? ' The page itself stays.' : '') + ' This cannot be undone.'),
        press('Forget them', () => act(async () => {
          const { unreadableDays, stuck } = await api('POST', '/api/history/forget', { path, on });
          toast(stuck ? 'Forgotten from your days, but a kept copy could not be removed from the disk.' : unreadableDays ? 'Forgotten, except in a day that cannot be read.' : 'Forgotten.', stuck ? 10000 : 5000); kept.clear(); taken.clear(); open = null; if (on) go('#days', { replace: true }); else await read();
        })), no);
      ask.replaceWith(box); no.focus();
      box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); no.click(); } });
    }, 'dy-forget');
    return ask;
  }
  const empty = (line, ...more) => { strip?.destroy(); strip = null; page.replaceChildren(nothing(line, ...more)); };
  async function read(want = route.query.get('v'), given) {
    try { all = await api('GET', '/api/history/page?' + (path ? 'path=' : 'ref=') + encodeURIComponent(path || asked) + onDay()); }
    catch (e) { if (!gone) empty('It could not be read', h('button', { type: 'button', class: 'primary', onclick: () => { page.replaceChildren(head, tops, scroll, side); read(); } }, 'Try again')); return; }
    if (gone) return;
    path = all.path; on = all.on || null; yours = writer();
    if (all.domain === 'memory' && yours && asked.includes('/')) { // two files of one day may go by the same id: only the one it leads to is written from here
      const leads = await api('GET', '/api/history/page?ref=' + encodeURIComponent(decodeURIComponent(all.openRoute.split('/')[1]))).catch(() => null);
      if (gone) return;
      if (leads?.path !== path) yours = null;
    }
    if (ofBook()) chapters = await api('GET', '/api/works/' + encodeURIComponent(path.split('/').pop().replace(/\.jsonl$/, '')) + '/texts').then(r => r.texts || [], () => []); // of a book that is gone only the marks are left
    if (gone) return;
    list = changes(all);
    if (!list.length) return empty('No earlier days yet', h('a', { class: 'primary', href: home() }, ofBook() ? 'Back to the book' : all.currentExists ? 'Back to the page' : 'Notes'), ...(all.hasRemovedMarks ? [forget()] : []));
    // A copy like the one before it has no line of its own: the line it belongs to is the one where those words began.
    const nth = new Map(all.versions.map((v, i) => [v.id, i])), first = (nth.has(want) && list.find(v => nth.get(v.id) >= nth.get(want))) || list[0];
    strip?.destroy();
    strip = edge(list.map(v => ({ key: v.id, at: v.source === 'snapshot' ? v.day + 'T' + (new Date(v.at).toTimeString().slice(0, 8)) : v.at, words: v.words })), { chosen: first.id, choose, now: all.currentExists ? all.currentWords : null });
    const hasDays = all.versions.some(v => v.source !== 'manuscript-version');
    side.replaceChildren(strip.el, h('a', { class: 'mbt dy-forget', href: '#days' }, 'All pages'), ...(hasDays ? [forget()] : [])); // forgets only the days, never Studio versions
    await choose(first.id, given);
    if (!gone && !page.contains(document.activeElement)) side.querySelector('.eg-list').focus({ preventScroll: true });
  }
  read();
  return { focus: () => page.querySelector('.eg-list, a, button')?.focus(), closeOne: () => (back ? (back(), true) : false), destroy: () => { gone = true; strip?.destroy(); } };
}
