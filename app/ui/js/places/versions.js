/* A page with two versions: #versions/<id>. It is one text where they agree and parts into two where they do not. Take one
   version, keep both as two pages, or press the passages you want and make one page of them. Whatever you do not take
   goes to the archive's trash. */
import { A, agentName, api, known, refresh } from '../archive.js';
import { inside, none, same, when } from '../beside.js';
import { afterYou, on } from '../bus.js';
import { h } from '../dom.js';
import { calledOf, longDate } from '../mind/daybook.js';
import { nothing, toast } from '../pieces.js';
import { go } from '../router.js';
import { forks, together } from '../two.js';
import { look } from '../versions.js';

/** What the page is called where you know it from. */
function name(c) {
  const [, id] = (c.openRoute || '').split('/').map(decodeURIComponent), it = () => (c.domain === 'annotations' ? known(id) : A.get(id));
  if (c.domain === 'agent-memory') return agentName(c.relPath.split('/')[2]);
  if (c.domain === 'memory') { const m = it(), day = m?.date || /\d{4}-\d\d-\d\d/.exec(c.relPath)?.[0]; return calledOf(m) || (day ? longDate(day) : c.title.split('/').pop()); }
  return (/^(annotations|manuscript)/.test(c.domain) && it()?.title) || c.title.split('/').pop();
}
const WRITTEN_KEY = 'alexandria.versions.written';
const loadWritten = () => {
  try {
    const raw = sessionStorage.getItem(WRITTEN_KEY);
    if (!raw) return new Map();
    const entries = JSON.parse(raw);
    return Array.isArray(entries) ? new Map(entries.filter(e => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1]?.words === 'string')) : new Map();
  } catch { return new Map(); }
};
const written = loadWritten(); // what you made by hand and have not kept yet, { words, rev }, by the passages it began with, the last at the end: it outlives the page
const saveWritten = () => { try { sessionStorage.setItem(WRITTEN_KEY, JSON.stringify([...written])); } catch {} };
const left = new Map(); // id → { c, picks, hand }: the two as you saw them last and what you had taken, when the page is drawn anew
/** The words in a record of a list, such as a note beside a book. */
const wordsOf = r => (r && ['note', 'text', 'body', 'claim', 'title', 'quote'].map(k => r[k]).find(x => typeof x === 'string' && x.trim())) || '';

export function mount(main, route, ctx) {
  const page = h('div', { class: 'page two' }), id = decodeURIComponent(route.arg || '');
  main.append(page);
  let back = null; // from your hand to both
  let one = false; // it was settled elsewhere
  let asked = 0, waits = false; // the last question to the archive is the one that counts; the page follows when you let go of what you selected
  let c = null, parts = [], picks = [], gone = false, busy = false;

  const says = v => h('div', { class: 'tw-who' }, h('b', null, v.by || (v === c.current ? 'This page' : 'The other')), h('span', null, when(v.mtime)));
  const home = () => (c && c.openRoute) || '#human-memory';
  const press = (label, act, cls = '') => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act }, label);

  const rev = () => JSON.stringify(c.rev);
  /** The last you wrote by hand here, [where it began, { words, rev }]; of: only among some. */
  const lastWritten = (of = () => true) => [...written].filter(([k, x]) => k.startsWith(id + '\n') && of(k, x)).at(-1);
  const write = (from, words) => { written.delete(from); written.set(from, { words, rev: rev() }); saveWritten(); };
  const dropWritten = () => {
    let changed = false;
    for (const k of written.keys()) if (k.startsWith(id + '\n')) { written.delete(k); changed = true; }
    if (changed) saveWritten();
  };

  async function settle(body, said) {
    if (busy) return;
    busy = true;
    try {
      const done = await api('POST', `/api/sync/conflicts/${encodeURIComponent(id)}/resolve`, { ...body, rev: c.rev });
      await Promise.all([look(), refresh([{ kind: 'notes' }]).catch(e => console.error(e))]); // what every page knows of it
      left.delete(id);
      dropWritten();
      if (!gone) go(home(), { replace: true });
      toast(said(done));
    } catch (e) {
      const hand = page.querySelector('.tw-hand')?.value, mine = hand ?? lastWritten()?.[1].words;
      if (e.status === 404 && mine !== undefined && !gone) { look(); settled(mine); }
      else if (e.status === 404) { toast('There is one version now.'); await look(); if (!gone) go(home(), { replace: true }); }
      else if (e.status === 409) { const there = await read(); if (there && hand !== undefined) byHand(hand); if (there || !lastWritten()) toast('It has just changed. Look again.', 6000); }
      else toast('Not saved. Try again.');
    }
    busy = false;
  }
  const other = () => 'Kept. The other is in the trash.';
  const taken = () => picks.some(p => p && (p.mine || p.theirs));

  function fork(x, i) {
    if (c.recordConflicts) return h('div', { class: 'tw-fork' }, [[x.mine, x.theirs], [x.theirs, x.mine]].map(([a, b]) => h('div', { class: 'tw-side', 'aria-label': none(a) ? 'Nothing here' : null, role: none(a) ? 'group' : null }, inside(a, b, false))));
    const side = (name, a, b) => h('button', {
      type: 'button', class: 'tw-side', 'aria-pressed': String(!!picks[i]?.[name]),
      'aria-label': none(a) ? 'Nothing here' : null,
      onclick: e => { const p = (picks[i] ||= {}); p[name] = !p[name]; const took = picks[i][name]; e.currentTarget.setAttribute('aria-pressed', String(took)); row.classList.toggle('chosen', !!(picks[i].mine || picks[i].theirs)); page.classList.toggle('taking', taken()); if (!took) follow(); },
    }, inside(a, b));
    const row = h('div', { class: 'tw-fork' + (picks[i]?.mine || picks[i]?.theirs ? ' chosen' : ''), role: 'group', 'aria-label': 'Where they differ' }, side('mine', x.mine, x.theirs), side('theirs', x.theirs, x.mine));
    return row;
  }

  function both() {
    let n = 0;
    left.set(id, { c, picks, hand: false });
    back = null;
    const kids = parts.map((x, i) => ('same' in x ? same(x.same, { title: name(c), path: c.relPath, first: i === 0, last: i === parts.length - 1 }) : fork(x, n++)));
    page.classList.toggle('taking', taken());
    page.replaceChildren(
      h('header', { class: 'tw-head' }, h('h1', null, name(c)), press('Keep both', () => settle({ choice: 'keep-both' }, () => (c.recordConflicts ? 'Both are kept.' : 'Both are kept, as two pages.'))), c.recordConflicts ? null : press('Put together', byHand, 'tw-go')),
      h('div', { class: 'tw-tops' },
        h('div', null, says(c.current), press('Keep this', () => settle({ choice: 'keep-current' }, other), 'tw-keep')),
        h('div', null, says(c.other), press('Keep this', () => settle({ choice: 'keep-other' }, other), 'tw-keep'))),
      h('div', { class: 'tw scroller', tabindex: '0', role: 'group', 'aria-label': 'Both versions' }, h('div', { class: 'tw-text' }, kids)));
  }
  /** There is one version now, and words you wrote by hand are in none: they stay before you until you have put them somewhere. */
  function settled(words) {
    one = true;
    byHand(words);
    toast('It was settled somewhere else. Your words are still here: copy them before you leave.', 12000);
  }
  /** One page out of both, yours to finish by hand before it is kept. */
  function byHand(words) {
    const box = h('textarea', { class: 'tw-hand', 'aria-label': name(c), spellcheck: 'true' });
    const fresh = together(parts, picks);
    // Settled elsewhere there are no passages any more: what you go on with is what you wrote in last.
    const from = (one && lastWritten()?.[0]) || id + '\n' + fresh;
    // Whatever you wrote by hand stays until kept or thrown away on purpose; taking fresh passages starts from them.
    const last = lastWritten((k, x) => k === from || !taken());
    if (typeof words !== 'string' && last && last[1].rev !== rev()) toast('One of the two has changed since you wrote this.', 6000);
    box.value = typeof words === 'string' ? words : last?.[1].words ?? fresh;
    const fit = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 'px'; };
    const save = () => settle({ choice: 'save-merged', mergedText: /\r\n/.test(c.current.text) ? box.value.replace(/\n/g, '\r\n') : box.value }, () => 'Kept. Both versions are in the trash.');
    const keepBtn = one ? null : press('Keep this', save, 'main');
    const reset = one ? null : press('Start over', () => {
      dropWritten();
      box.value = fresh;
      fit();
      syncReset();
      box.focus({ preventScroll: true });
    });
    back = one ? null : () => { both(); page.querySelector('.tw-go').focus(); follow(); };
    const head = h('header', { class: 'tw-head' }, h('h1', null, name(c)), one ? h('a', { class: 'mbt', href: home() }, 'Open the page') : [press('Back to both', back), keepBtn]);
    const syncReset = () => {
      if (!reset) return;
      const show = box.value !== fresh || Boolean(lastWritten());
      if (show && !reset.isConnected) head.insertBefore(reset, keepBtn);
      else if (!show && reset.isConnected) reset.remove();
    };
    box.addEventListener('input', () => { fit(); write(from, box.value); syncReset(); });
    if (typeof words === 'string') write(from, words);
    syncReset();
    left.set(id, { c, picks: one ? left.get(id)?.picks || picks : picks, hand: true });
    box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back ? back() : ctx.back(); } });
    page.classList.remove('taking');
    page.replaceChildren(
      head,
      h('div', { class: 'tw scroller' }, h('div', { class: 'tw-text' }, box)));
    fit(); box.focus({ preventScroll: true }); box.setSelectionRange(0, 0);
  }
  /** One of the two was written elsewhere, or settled there. The page follows while you have taken nothing and written nothing. */
  const yours = () => busy || gone || !!back || !!lastWritten() || taken() || !!page.querySelector('.tw-hand');
  /** You have words selected: the page follows once you let them go. */
  function selecting() {
    if (getSelection()?.isCollapsed ?? true) return false;
    if (!waits) { waits = true; afterYou(300, () => { waits = false; follow(); }); }
    return true;
  }
  async function follow() {
    if (!c || yours() || selecting()) return;
    const mine = ++asked;
    let now = null;
    try { now = (await api('GET', '/api/sync/conflicts/' + encodeURIComponent(id))).conflict; } catch (e) { if (e.status !== 404) return; }
    if (mine !== asked || yours() || selecting() || (one && !now) || (now && !one && JSON.stringify(now.rev) === rev())) return;
    const top = page.querySelector('.tw')?.scrollTop || 0, all = () => [...page.querySelectorAll('button, .tw')], held = page.contains(document.activeElement), had = all().indexOf(document.activeElement), same = () => [...page.querySelectorAll('.tw-same')], opened = same().map(x => !x.querySelector('.tw-more'));
    show(now);
    if (same().length === opened.length) same().forEach((x, i) => opened[i] && x.querySelector('.tw-more')?.click());
    if (page.querySelector('.tw')) page.querySelector('.tw').scrollTop = top;
    if (held) (all()[had] || page.querySelector('.tw[tabindex]') || page.querySelector('a, button'))?.focus({ preventScroll: true }); // never by itself to a button that decides something
  }
  const stops = [on('elsewhere', ({ own }) => own || follow()), on('archive:changed', follow)];
  async function read() {
    asked++;
    let now = null;
    try { now = (await api('GET', '/api/sync/conflicts/' + encodeURIComponent(id))).conflict; }
    catch (e) {
      if (gone) return false;
      if (e.status !== 404) { back = null; page.replaceChildren(h('div', { class: 'mind-empty' }, h('h1', null, 'It could not be read'), press('Try again', read, 'main big'))); return false; }
    }
    return !gone && show(now);
  }
  /** Draws what there is now; null: one version. */
  function show(now) {
    const was = left.get(id), mine = lastWritten()?.[1].words;
    one = !now;
    if (one && mine !== undefined) { c ||= was.c; settled(mine); return false; }
    if (one) {
      back = null;
      page.replaceChildren(nothing('There is one version now', h('a', { class: 'primary', href: home() }, c ? 'Open the page' : 'Notes')));
      return false;
    }
    c = now;
    parts = c.recordConflicts ? c.recordConflicts.map(r => ({ mine: wordsOf(r.current), theirs: wordsOf(r.other) })) : forks(c.diff); picks = [];
    const still = was && JSON.stringify(was.c.rev) === rev();
    if (still) picks = was.picks;
    if (still && was.hand) byHand(mine); else both();
    return true;
  }
  read();
  return { focus: () => page.querySelector('button, a')?.focus(), closeOne: () => (back ? (back(), true) : false), destroy: () => { gone = true; stops.forEach(stop => stop()); } };
}
