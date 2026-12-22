/* A page as it stood on an earlier day: #days/<where its file is>. Its edge of days at the side, and beside today's page
   the one you choose: one text where they agree, two where they do not. Bring the earlier one back, keep it beside
   today's, or press the passages you want again and make one page of them. What stood there goes to the trash. */
import { A, api, refresh } from '../archive.js';
import { clock, inside, none, same, when } from '../beside.js';
import { h } from '../dom.js';
import { edge } from '../edge.js';
import { iso, longDate } from '../mind/daybook.js';
import { toast } from '../pieces.js';
import { go, replace } from '../router.js';
import { forks, together } from '../two.js';

const WEEK = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const dayOf = v => (v.source === 'snapshot' ? v.day : iso(new Date(v.at)));
const written = new Map(); // what you made by hand and have not kept yet, by the passages it began with

/** The days on which the page became another: of copies that are the same in a row only the first, and none that is today's page. */
export function changes({ versions, currentExists }) {
  const out = [];
  for (const v of [...versions].reverse()) if (out.at(-1)?.sha256 !== v.sha256) out.push(v);
  if (currentExists && out.at(-1)?.sameAsCurrent) out.pop();
  return out.reverse();
}
/** The lines of both without what stands above a day of the daybook in its file. */
export function words(diff) {
  let a = 0, b = 0;
  if (!diff.length || diff[0].text.trim() !== '---') return diff;
  return diff.filter(({ type, text }) => {
    const past = (type === 'added' || a > 1) && (type === 'removed' || b > 1);
    if (text.trim() === '---') { if (type !== 'added') a++; if (type !== 'removed') b++; }
    return past;
  });
}

export function mount(main, route, ctx) {
  const path = (route.arg || '').split('/').map(decodeURIComponent).join('/'), isNote = path.startsWith('memory/notes/') && path.endsWith('.md');
  const head = h('header', { class: 'tw-head' }), tops = h('div', { class: 'tw-tops' }), text = h('div', { class: 'tw-text' });
  const scroll = h('div', { class: 'tw scroller', tabindex: '0', role: 'group', 'aria-label': 'Now, and the day you chose' }, text);
  const side = h('aside', { class: 'dy-side' }), page = h('div', { class: 'page two days' }, head, tops, scroll, side);
  main.append(page);
  let all = null, list = [], strip = null, open = null, parts = [], picks = [], back = null, gone = false, busy = false, turn = 0;
  const kept = new Map(); // version → what the archive said of it

  const press = (label, act, cls = '') => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act }, label);
  const home = () => (all?.currentExists && all.openRoute) || '#human-memory';
  function name() {
    if (all.domain !== 'memory') return all.title.split('/').pop();
    const day = /\d{4}-\d\d-\d\d/.exec(path)?.[0], m = A.get(decodeURIComponent((all.openRoute || '').split('/')[1] || ''));
    return (m?.title !== day && m?.title) || (day ? longDate(day) : all.title);
  }
  const fresh = () => refresh([{ kind: 'notes' }]).catch(e => console.error(e));

  async function act(what) {
    if (busy) return;
    busy = true;
    try { await what(); }
    catch (e) {
      if (e.status === 409) { kept.clear(); toast('It has just changed. Look again.', 6000); await read(open?.version.id, back && page.querySelector('.tw-hand')?.value); }
      else toast('Not saved. Try again.');
    }
    busy = false;
  }
  const restore = (versionId, rev, mode = 'replace') => api('POST', '/api/history/page/restore', { path, versionId, mode, expectedCurrentRev: rev });
  const bringBack = () => act(async () => {
    const done = await restore(open.version.id, open.currentRev);
    await fresh();
    if (!gone) go(open.openRoute || home(), { replace: true });
    toast('Brought back.', 8000, done.checkpointId ? { label: 'Undo', run: async () => {
      try { await restore('snap:' + done.checkpointId, done.newRev); await fresh(); go(open.openRoute || home()); toast('As it was.'); }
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
    const one = (which, a, b) => h('button', { type: 'button', class: 'tw-side', 'aria-pressed': String(picks[i] === which), 'aria-label': none(a) ? 'Nothing here' : null,
      onclick: e => {
        picks[i] = picks[i] === which ? undefined : which;
        [...row.children].forEach((s, k) => s.setAttribute('aria-pressed', String(picks[i] === ['mine', 'theirs'][k])));
        row.classList.toggle('chosen', !!picks[i]); page.classList.toggle('taking', picks.some(p => p === 'theirs'));
      } }, inside(a, b));
    const row = h('div', { class: 'tw-fork' + (picks[i] ? ' chosen' : ''), role: 'group', 'aria-label': 'Where they differ' }, one('mine', x.mine, x.theirs), one('theirs', x.theirs, x.mine));
    return row;
  }
  /** The day you chose, and today's page beside it. */
  function show() {
    back = null;
    const v = open.version, d = new Date(v.at), day = dayOf(v), here = open.currentExists, apart = parts.some(x => !('same' in x));
    let n = 0;
    page.classList.toggle('alone', !here); page.classList.toggle('taking', picks.some(p => p === 'theirs'));
    head.replaceChildren(h('h1', null, name()), ...(here && apart ? [press('Keep beside', beside), isNote ? press('Put together', byHand, 'tw-go') : null].filter(Boolean) : []));
    const then = h('div', null, h('div', { class: 'tw-who' }, h('b', null, longDate(day)), h('span', null, WEEK[new Date(day + 'T12:00').getDay()] + ', ' + clock(d))), here && !apart ? null : press('Bring it back', bringBack, 'tw-keep'));
    tops.replaceChildren(...(here ? [h('div', null, h('div', { class: 'tw-who' }, h('b', null, 'Now'), h('span', null, when(open.current.mtime))))] : []), then);
    text.replaceChildren(...parts.map((x, i) => ('same' in x ? same(x.same, { title: name(), path, first: i === 0, last: i === parts.length - 1, whole: !here || !apart }) : fork(x, n++))));
    scroll.scrollTop = 0;
    if (here && apart) { const f = text.querySelector('.tw-fork'); if (f && f.offsetTop > scroll.clientHeight * .7) f.scrollIntoView({ block: 'center' }); }
  }
  /** Today's page with the passages you want again, yours to finish by hand before it is kept. */
  function byHand(given) {
    const made = together(parts, parts.filter(x => !('same' in x)).map((_, i) => (picks[i] === 'theirs' ? { theirs: true } : { mine: true })));
    const from = path + '\n' + made, box = h('textarea', { class: 'tw-hand', 'aria-label': name(), spellcheck: 'true' });
    box.value = typeof given === 'string' ? given : written.get(from) ?? made;
    if (typeof given === 'string') written.set(from, given);
    const fit = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 'px'; };
    box.addEventListener('input', () => { fit(); written.set(from, box.value); });
    back = () => { show(); page.querySelector('.tw-go')?.focus(); };
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } });
    const save = () => act(async () => {
      const content = /\r\n/.test(open.currentText) ? box.value.replace(/\n/g, '\r\n') : box.value;
      await api('POST', '/api/history/snapshot', { name: 'Before an earlier day was put together' }); // the page as it stands is one of its days
      await api('PUT', '/api/notes/file', { path: path.slice('memory/notes/'.length), content, expectedRev: open.currentRev });
      written.delete(from); await fresh();
      if (!gone) go(home(), { replace: true });
      toast('Kept.');
    });
    page.classList.remove('taking');
    head.replaceChildren(h('h1', null, name()), press('Back to both', back), press('Keep this', save, 'main'));
    tops.replaceChildren(); text.replaceChildren(box);
    fit(); box.focus({ preventScroll: true }); box.setSelectionRange(0, 0); scroll.scrollTop = 0;
  }

  const get = id => { if (!kept.has(id)) kept.set(id, api('GET', '/api/history/page/version?path=' + encodeURIComponent(path) + '&versionId=' + encodeURIComponent(id))); return kept.get(id); };
  async function choose(id, given) {
    const mine = ++turn;
    replace(route.hash.split('?')[0] + '?v=' + encodeURIComponent(id)); // so that a reload, and Back, find this day
    await new Promise(r => setTimeout(r, open ? 60 : 0)); // going down the edge with a key held asks for the last one only
    if (mine !== turn || gone) return;
    let got;
    try { got = await get(id); } catch (e) { kept.delete(id); if (mine === turn && !gone) toast('It could not be read.'); return; }
    if (mine !== turn || gone) return;
    open = got; picks = [];
    const lines = got.diff.length || got.currentText === got.text ? got.diff : [{ type: 'removed', text: got.currentText }, { type: 'added', text: got.text }]; // too long to go through line by line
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
          await api('POST', '/api/history/forget', { path });
          toast('Forgotten.'); kept.clear(); open = null; await read();
        })), no);
      ask.replaceWith(box); no.focus();
      box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); no.click(); } });
    }, 'dy-forget');
    return ask;
  }
  const empty = (line, ...more) => { strip?.destroy(); strip = null; page.replaceChildren(h('div', { class: 'mind-empty' }, h('h1', null, line), ...more)); };
  async function read(want = route.query.get('v'), given) {
    try { all = await api('GET', '/api/history/page?path=' + encodeURIComponent(path)); }
    catch (e) { if (!gone) empty('It could not be read', press('Try again', () => { page.replaceChildren(head, tops, scroll, side); read(); }, 'main big')); return; }
    if (gone) return;
    list = changes(all);
    if (!list.length) return empty('No earlier days yet', h('a', { class: 'mbt main big', href: home() }, all.currentExists ? 'Back to the page' : 'Notes'));
    const first = list.find(v => v.id === want) || list[0];
    strip?.destroy();
    strip = edge(list.map(v => ({ key: v.id, at: v.source === 'snapshot' ? v.day + 'T' + (new Date(v.at).toTimeString().slice(0, 8)) : v.at, words: v.words })), { chosen: first.id, choose, now: all.currentExists ? all.currentWords : null });
    side.replaceChildren(strip.el, forget());
    await choose(first.id, given);
    if (!gone && !page.contains(document.activeElement)) side.querySelector('.ed-list').focus({ preventScroll: true });
  }
  read();
  ctx.onKey(['Escape'], () => (back ? back() : ctx.back()));
  return { focus: () => page.querySelector('.ed-list, a, button')?.focus(), destroy: () => { gone = true; strip?.destroy(); } };
}
