/* The words you looked up in your books, set as a leaf of a dictionary: the newest first, each with the sentence it stood in.
   A press on a word gives its meaning again; the book under it leads to its place. The leaf turns, and never scrolls. */
import { printed } from '../../reader/set.js';
import { fold, meaning } from '../../reader/word.js';
import { A, api } from '../archive.js';
import { h } from '../dom.js';
import { keyed } from '../commands.js';
import { leaveAndRemove } from '../overlay.js';
import { nothing, toast } from '../pieces.js';
import { replace } from '../router.js';
import { runs } from '../script.js';
import { state } from '../state.js';
import { localDate } from './dates.js';

const month = d => d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const escaped = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The sentence as it stands in the book, drawn with a printer's marks, with the word in it set apart. One mark stands for one mark: the word is found in the book's own letters. */
function said(w, lang) {
  const own = String(w.quote || ''), shown = printed(own, lang).replace(/ …$/, '\u00a0…'), met = w.met && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(w.met).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'gu'), out = []; let at = 0;
  const plain = to => { shown.slice(at, to).split('\n').forEach((l, i) => out.push(i ? h('span', { class: 'wd-line' }, ' / ') : null, l)); at = to; };
  for (const m of met ? own.matchAll(met) : []) { plain(m.index); at += m[0].length; out.push(h('b', null, shown.slice(m.index, at))); }
  plain(shown.length); return out;
}

export async function words(P, ctx) {
  const guide = [h('span'), h('span')], turn = [['Newer', -1], ['Older', 1]].map(([name, by]) => h('button', { type: 'button', class: 'mbt', onclick: () => to(at + by) }, name));
  const run = h('div', { class: 'wd-run' }), blank = h('div', { class: 'wd-blank' }), page = h('div', { class: 'wd-page' }, h('header', { class: 'wd-guide', 'aria-hidden': 'true' }, guide), run, h('div', { class: 'wd-foot' }, turn));
  let all, at = 0, gone = false, none = null;
  P.page.classList.add('is-words');
  try { all = (await api('GET', '/api/words')).words; } catch (e) { P.leaf.append(h('div', { class: 'mind-empty' }, h('h1', null, 'Your words could not be read'), h('p', null, e.message))); return; }
  if (!P.page.isConnected) return;

  const wide = () => run.clientWidth + parseFloat(getComputedStyle(run).columnGap || 0);
  const leafOf = el => Math.max(0, Math.floor((el.getBoundingClientRect().left - run.getBoundingClientRect().left + run.scrollLeft + 1) / wide()));
  /** The last leaf. It is whole: where its words fill only one column, an empty one stands beside them, or it could not be turned to. */
  function last() {
    const n = +getComputedStyle(run).columnCount || 1, gap = wide() - run.clientWidth; blank.remove();
    const all = Math.round((run.scrollWidth + gap) / (wide() / n)), leaves = Math.ceil(all / n); if (all % n) run.append(blank);
    return Math.max(0, leaves - 1);
  }
  /** Brings a leaf, and says above it which words it goes from and to: where none begins, the one that goes on there. */
  function to(n) {
    if (!page.isConnected) return; const end = last(); at = Math.min(end, Math.max(0, n)); run.scrollLeft = at * wide();
    const upTo = [...run.querySelectorAll('.wd-word')].filter(b => leafOf(b) <= at), begin = upTo.filter(b => leafOf(b) === at), here = begin.length ? begin : upTo.slice(-1);
    guide.forEach((el, i) => { el.textContent = here.at(i ? -1 : 0)?.textContent || ''; });
    turn.forEach((b, i) => { const no = i ? at === end : !at; if (no && b === document.activeElement) turn[1 - i].focus(); b.disabled = no; b.hidden = !end; });
  }
  const again = () => { if (!gone && page.isConnected) { whole(); to(at); } };
  // An entry too short to leave three lines before the end of a column and two after it, with its book, stays whole: a browser asked for more than it has gives way.
  // No word is divided over the end of a column: an entry that goes over it has whole words only. What comes after it may move, and is looked at again.
  function whole() {
    for (const el of run.querySelectorAll('.wd.over')) el.classList.remove('over');
    const all = [...run.querySelectorAll('.wd')], few = all.map(el => !el.classList.contains('open') && el.querySelector('.wd-said').getClientRects().length < 5); all.forEach((el, i) => el.classList.toggle('few', few[i]));
    for (let n = 0; n < 6; n++) { const more = [...run.querySelectorAll('.wd:not(.over)')].filter(el => el.getClientRects().length > 1); if (!more.length) return; for (const el of more) el.classList.add('over'); }
  }

  /** Extracts sentence text immediately before and after the looked-up word in its saved quote. */
  function aroundWord(w) {
    const q = String(w.quote || ''), target = String(w.met || w.word || '');
    if (!q || !target) return {};
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(target).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu').exec(q);
    if (!m) return {};
    return { before: q.slice(Math.max(0, m.index - 120), m.index), after: q.slice(m.index + m[0].length, m.index + m[0].length + 120) };
  }

  function closeOpen(el, { restoreFocus = false } = {}) {
    if (!el || !el.classList.contains('open')) return false;
    const b = el.querySelector('.wd-word');
    const was = el.querySelector('.wd-means');
    el.querySelector('.wd-ipa')?.remove();
    el.querySelector('.wd-plain')?.remove();
    el.querySelector('.wd-close')?.remove();
    el.classList.remove('open');
    b?.setAttribute('aria-expanded', 'false');
    if (was) leaveAndRemove(was, again);
    else again();
    if (restoreFocus && b?.isConnected) b.focus({ preventScroll: true });
    return true;
  }

  function closeAll({ except = null, restoreFocus = false } = {}) {
    let closed = false;
    for (const el of [...run.querySelectorAll('.wd.open')]) {
      if (el === except) continue;
      if (closeOpen(el, { restoreFocus })) closed = true;
    }
    return closed;
  }

  async function open(w, el, b) {
    if (el.classList.contains('open')) { closeOpen(el, { restoreFocus: false }); return; }
    if (b.ariaBusy) return; b.ariaBusy = 'true';
    closeAll({ except: el, restoreFocus: false });
    try {
      const ctxWords = aroundWord(w);
      const { entries } = await api('GET', '/api/dictionary/lookup?' + new URLSearchParams({
        word: w.met || w.word,
        places: '0',
        ...(ctxWords.before ? { before: ctxWords.before } : {}),
        ...(ctxWords.after ? { after: ctxWords.after } : {}),
        ...(A.get(w.workId) ? { workId: w.workId, textId: w.textId, blockId: w.target } : {}),
      }));
      if (!el.isConnected) return;
      const primary = entries[0];
      const ipa = primary?.groups?.[0]?.ipa?.[0]?.value || '';
      const plain = primary?.plain || '';
      const closeBtn = h('button', {
        type: 'button',
        class: 'wd-close',
        'aria-label': 'Close',
        ...keyed('Esc', 'Close'),
        onclick: () => closeOpen(el, { restoreFocus: true }),
      }, '×');
      const means = h('div', { class: 'wd-means' }, entries.length ? entries.map(e => meaning(e, true)) : h('p', { class: 'lw-none' }, 'Not in the dictionary.'));
      el.querySelector('h3').after(
        ipa ? h('span', { class: 'lw-ipa wd-ipa' }, `/${ipa}/`) : '',
        plain ? h('span', { class: 'lw-plain wd-plain' }, `· ${plain}`) : '',
        closeBtn,
        means,
      );
      el.classList.add('open');
      b.setAttribute('aria-expanded', 'true');
      for (const one of means.querySelectorAll('.lw-entry')) fold(one, () => { whole(); to(leafOf(one)); });
      whole(); to(leafOf(b));
    } catch (e) { toast(e.message, 6000); } finally { b.ariaBusy = null; }
  }

  async function out(w, el) {
    try {
      const { trash } = await api('DELETE', '/api/words/' + encodeURIComponent(w.id)), i = all.indexOf(w), held = el.contains(document.activeElement);
      all.splice(i, 1); draw(); if (held) (run.querySelectorAll('.wd-word')[Math.min(i, all.length - 1)] || P.col.querySelector('.nc-day.on'))?.focus({ preventScroll: true });
      toast('Taken out.', 8000, { label: 'Undo', run: () => api('POST', `/api/words/${encodeURIComponent(w.id)}/restore`, { trash }).then(() => { A.meta.words = true; if (gone) return; all.splice(i, 0, w); draw(); to(leafOf(run.querySelector(`[data-id="${CSS.escape(w.id)}"] .wd-word`))); }).catch(e => toast(e.message, 6000)) });
    } catch (e) { toast(e.message, 6000); }
  }

  function entry(w) {
    const book = A.get(w.workId), by = book?.author || '', called = book ? book.short || book.title : w.title, last = by.split(' ').at(-1), name = last && called.startsWith(last + ', ') ? called.slice(last.length + 2) : called;
    // "Emerson, Essays" is Essays, after the author's name.
    const lang = /^en/i.test(book?.lang || book?.language || 'en') ? 'en' : 'und', from = [by ? h('span', { class: 'wd-by' }, by) : null, by ? ', ' : null, h('cite', null, printed(name, lang))];
    const el = h('article', { class: 'wd', 'data-id': w.id }, h('h3', null, h('button', { type: 'button', class: 'wd-word', 'aria-expanded': 'false', ...runs(w.word), onclick: e => open(w, el, e.currentTarget) }, printed(w.word, lang))),
      h('p', { class: 'wd-said', ...runs(w.quote || '') }, said(w, lang)),
      h('p', { class: 'wd-from' }, book ? h('a', { href: `#reader/${w.textId}?at=${w.target}&start=${w.start}&end=${w.end}${w.met ? '&words=' + encodeURIComponent(w.met) : ''}`, onclick: () => replace(location.hash, { state: { word: w.id } }) }, from) : from, h('button', { type: 'button', class: 'wd-out', 'aria-label': `Take out ${w.word}`, onclick: () => out(w, el) }, 'Take out')));
    return el;
  }

  function draw() {
    if (!all.length) A.meta.words = false;
    if (!all.length) { page.remove(); if (!none) P.page.append(none = nothing('No words yet', h('a', { class: 'primary', href: '#library' }, 'Go to the Library'))); return; }
    none?.remove(); none = null; let was = '';
    run.replaceChildren(...all.flatMap(w => { const m = w.date ? month(localDate(w.date)) : was, head = m === was ? null : h('h2', null, was = m); return [head, entry(w)].filter(Boolean); }));
    if (!page.isConnected) P.leaf.append(page);
    again();
  }

  P.leaf.append(h('h1', { class: 'sr-only' }, 'Words')); draw();
  // The keyboard goes from word to word, and the leaf it comes to is turned to.
  run.addEventListener('focusin', e => { const n = leafOf(e.target); if (n !== at || run.scrollLeft % wide()) to(n); });
  let sum = 0, rolledAt = -1e4, turnedDir = 0, lastWheelAt = -1e4, lastDelta = 0, trackpad = false, padLocked = false;
  run.addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    e.preventDefault();
    const unit = [1, 32, run.clientHeight || 600][e.deltaMode] || 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const horiz = Math.abs(dx) > Math.abs(dy);
    const raw = horiz ? e.deltaX : e.deltaY, delta = (horiz ? dx : dy);
    if (!delta) return;
    const t = performance.now(), gap = t - lastWheelAt, abs = Math.abs(delta), dir = delta > 0 ? 1 : -1;
    const prevDir = lastDelta > 0 ? 1 : lastDelta < 0 ? -1 : 0, reversed = prevDir !== 0 && dir !== prevDir;
    if (gap >= 360 || (gap >= 160 && (!padLocked || (Math.abs(lastDelta) <= 24 && abs >= Math.abs(lastDelta) * 1.4)))) { sum = 0; trackpad = false; padLocked = false; lastDelta = 0; }
    const stepped = e.deltaMode !== 0 || (!horiz && e.deltaX === 0 && abs >= 80 && Number.isInteger(raw) && (abs % 50 === 0 || abs % 60 === 0) && (!lastDelta || gap >= 30));
    if (reversed) { sum = 0; padLocked = false; }
    if (stepped && !trackpad) {
      lastWheelAt = t; lastDelta = delta; sum = 0; rolledAt = t; turnedDir = dir; padLocked = true;
      to(at + dir);
      return;
    }
    trackpad = true;
    const freshPush = padLocked && !reversed && gap > 90 && abs > Math.abs(lastDelta) * 1.6 && abs >= 24;
    if (freshPush) { padLocked = false; sum = 0; }
    lastWheelAt = t; lastDelta = delta;
    if (padLocked) return;
    sum += delta;
    if (Math.abs(sum) >= 60 && (dir !== turnedDir || t - rolledAt > 180)) {
      to(at + (sum > 0 ? 1 : -1));
      sum = 0; rolledAt = t; turnedDir = dir; padLocked = true;
    }
  }, { passive: false });
  ctx.onKey(['ArrowRight', 'PageDown'], () => to(at + 1)); ctx.onKey(['ArrowLeft', 'PageUp'], () => to(at - 1));
  const onEsc = (e) => {
    if (gone || e.key !== 'Escape' || e.defaultPrevented) return;
    const focused = document.activeElement?.closest?.('.wd.open');
    if (focused ? closeOpen(focused, { restoreFocus: true }) : closeAll({ restoreFocus: true })) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onOutside = (e) => {
    if (gone || !run.querySelector('.wd.open')) return;
    if (e.target?.closest?.('.wd-foot, .wd-word')) return;
    const inside = e.target?.closest?.('.wd.open');
    closeAll({ except: inside || null, restoreFocus: false });
  };
  document.addEventListener('keydown', onEsc, true);
  document.addEventListener('pointerdown', onOutside, true);
  const size = new ResizeObserver(again); size.observe(run); document.fonts?.ready.then(again);
  P.stop.push(() => { gone = true; size.disconnect(); document.removeEventListener('keydown', onEsc, true); document.removeEventListener('pointerdown', onOutside, true); });
  // The word you went to its book from: Back brings its leaf.
  const left = state.route.state?.word, back = left && run.querySelector(`[data-id="${CSS.escape(left)}"] .wd-from a`); if (left) state.route.state = null; if (back) { to(leafOf(back)); back.focus({ preventScroll: true }); }
}
