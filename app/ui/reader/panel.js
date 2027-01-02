// The contents of the book, your marks, notes and bookmarks in it, and finding words in it: one list with one line to type in.
// It stands over the left margin and covers none of the text. Moving through it moves the page behind.
import { capitals, h, printed } from './set.js';
import { displayHeadingTitle, headingWithPage } from '../js/found-headings.js';
import { runs } from '../js/script.js';
import { calm, closeButton, registerOverlay } from '../js/overlay.js';
import { plainLine } from '../js/plain-markdown.js';
import { pattern } from './book.js';

/** Where a paragraph stands in its chapter: its number. The chapter itself is before all of them, a note at its foot after them. */
export const numberOf = (block) => (block && block.includes(':') ? Number(/:(\d+)$/.exec(block)?.[1] ?? Infinity) : -1);

const PART_NUM_WORDS = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?|hundred|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth';
const PART_TITLE_RE = new RegExp(`^part\\s+(?:the\\s+)?(\\d+(?:st|nd|rd|th)?|${PART_NUM_WORDS}|[ivxlcdm]+)(?=$|[\\s:.\\u2026\\-\\u2014\\u2013(\\[,;])`, 'i');
const PART_WORD_RE = new RegExp(`^(?:${PART_NUM_WORDS})$`, 'i');
const PART_ROMAN_RE = /^(?:(?:XL|X{0,3})(?:IX|IV|V?I{0,3})|L)$/;
function isPartTitle(title) {
  const m = PART_TITLE_RE.exec(String(title || '').trim());
  if (!m) return false;
  const tok = m[1];
  if (/^\d/.test(tok)) return true;
  if (PART_WORD_RE.test(tok)) return true;
  // Reject mixed-case words ("Civil", "Mix", "Mild", "Dim") and non-numeral words.
  if (tok !== tok.toUpperCase() && !/^[ivx]+$/.test(tok)) return false;
  const upper = tok.toUpperCase();
  return Boolean(upper) && PART_ROMAN_RE.test(upper);
}
const isPartChapter = (c) => Boolean(c.partHeading || /^part\s/i.test(c.label || '') || isPartTitle(c.title));

// o: { host, book, store, here(), width(), go(place), back(), stay(), bookmarks(), notes(), earlier: where your notes are as they were, or null, page: where they stand on a page of their own, or null, highlight(q), onClose() }
export function makePanel(o) {
  const lastTab = 'reader.tab.' + o.book.work.id;
  let tab = o.store.get(lastTab, 'contents'), rows = [], on = -1, open = false, moved = false, wait = 0, drawn = null, coming = '', cachedChapters = null, openedAs = 'contents';   // drawn: the words the list was made for; coming: what still waits for the book's, 'words' or a 'place'
  let lastSearch = { query: '', scrollTop: 0, on: -1 }, restoringSearch = false, redrawing = false;
  const field = h('input', { type: 'text', class: 'pp-find', 'aria-label': 'Find in this book', placeholder: 'Find', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pp-list' });
  const tabs = h('div', { class: 'pp-tabs', role: 'tablist' }), pageLink = o.page ? h('a', { href: o.page }, 'As a page') : null, foot = o.earlier ? h('div', { class: 'pp-foot', hidden: true }, pageLink, h('a', { href: o.earlier }, 'Earlier days')) : null, list = h('div', { class: 'pp-list', id: 'pp-list', role: 'listbox', tabindex: '-1' }), count = h('span', { class: 'pp-count', role: 'status' });
  let earlierKnown = null, earlierGen = 0;
  const closeBtn = closeButton(() => close(undefined, { reason: 'close-button', restoreFocus: true }), { label: 'Close' });
  const el = calm(h('aside', { class: 'page-panel even', 'aria-label': 'Contents', hidden: true }, h('div', { class: 'pp-top' }, field, count, closeBtn), tabs, list, ...(foot ? [foot] : [])), { from: 'left' }); o.host.append(el);
  const NAMES = { contents: 'Contents', marks: 'Marks', notes: 'Notes', questions: 'Questions', bookmarks: 'Bookmarks' };

  // The page stands apart in print. Give it the same separation in the name
  // of the option, including when the count settles with Contents open.
  function namePage(r) {
    const page = r.querySelector('.pp-p');
    if (!page) return r.removeAttribute('aria-label');
    const words = [...r.querySelectorAll('.pp-n, .pp-t, .pp-line, .pp-note, .pp-q, .pp-q-ask, .pp-q-ans')].map(el => el.textContent.trim()).filter(Boolean);
    r.setAttribute('aria-label', words.join(' ') + ', page ' + page.textContent);
  }
  const row = (place, cls, ...kids) => { const r = h('div', { class: 'pp-row ' + cls, role: 'option', id: 'pp-' + rows.length, 'aria-selected': 'false' }, ...kids); namePage(r); r._place = place; r.addEventListener('click', () => choose(rows.indexOf(r)).then(arrived)); rows.push(r); return r; };
  const pageBadge = (label) => (label ? h('span', { class: 'pp-p' }, label) : null);
  const chapterRow = c => {
    if (c.foundHeading) {
      const place = c.blockId ? { textId: c.textId, block: c.blockId, at: 0 } : { textId: c.textId };
      const text = c.title || '';
      return row(place, 'chapter',
        h('span', { class: 'pp-t' + (capitals(text) ? ' capitals' : ''), ...runs(text) }, printed(text, o.book.lang)),
        pageBadge(o.placePage?.({ textId: c.textId, block: c.blockId, frac: c.frac })));
    }
    const part = isPartChapter(c);
    const text = part ? [c.label, c.title].filter(Boolean).join(' · ') : c.title || c.label || '';
    return row({ textId: c.id }, part ? 'chapter pp-part' : 'chapter',
      c.label && !part ? h('span', { class: 'pp-n' }, short(c.label)) : null,
      h('span', { class: 'pp-t' + (capitals(text) ? ' capitals' : ''), ...runs(text), style: c.depth ? 'padding-left:' + c.depth + 'em' : null }, printed(text, o.book.lang)),
      pageBadge(o.chapterPage?.(c.id)));
  };
  const short = (l) => l.replace(/^(chapter|canto|letter|part|book|scene|act)\s+/i, '');

  function chapterRows() {
    const hds = o.book.headings || [];
    if (hds.length) {
      if (!cachedChapters || cachedChapters.length !== hds.length || !cachedChapters._found) {
        cachedChapters = hds.map((hd, i) => {
          const p = pageBadge(o.placePage?.({ textId: hd.textId, block: hd.blockId, frac: hd.frac }));
          const title = displayHeadingTitle(hd.title || '');
          const r = h('div', { class: 'pp-row chapter', role: 'option', id: 'pp-' + i, 'aria-selected': 'false' },
            h('span', { class: 'pp-t' + (capitals(title) ? ' capitals' : ''), ...runs(title) }, printed(title, o.book.lang)),
            p);
          r._place = hd.blockId ? { textId: hd.textId, block: hd.blockId, at: 0 } : { textId: hd.textId };
          r._badge = p; namePage(r);
          r.addEventListener('click', () => choose(rows.indexOf(r)).then(arrived));
          return r;
        });
        cachedChapters._found = true;
      } else {
        for (let i = 0; i < hds.length; i++) {
          const hd = hds[i], r = cachedChapters[i], label = o.placePage?.({ textId: hd.textId, block: hd.blockId, frac: hd.frac }) || '';
          r.classList.remove('here'); r.removeAttribute('aria-current'); r.setAttribute('aria-selected', 'false');
          if ((r._badge?.textContent || '') === label) continue;
          r._badge?.remove(); r._badge = pageBadge(label);
          if (r._badge) r.append(r._badge);
          namePage(r);
        }
      }
      rows = cachedChapters.slice();
      return rows;
    }
    const chs = o.book.chapters;
    if (!cachedChapters || cachedChapters.length !== chs.length || cachedChapters._found) {
      cachedChapters = chs.map((c, i) => {
        const p = pageBadge(o.chapterPage?.(c.id));
        const part = isPartChapter(c);
        const text = part ? [c.label, c.title].filter(Boolean).join(' · ') : c.title || c.label || '';
        const r = h('div', { class: part ? 'pp-row chapter pp-part' : 'pp-row chapter', role: 'option', id: 'pp-' + i, 'aria-selected': 'false' },
          c.label && !part ? h('span', { class: 'pp-n' }, short(c.label)) : null,
          h('span', { class: 'pp-t' + (capitals(text) ? ' capitals' : ''), ...runs(text), style: c.depth ? `padding-left:${c.depth}em` : null }, printed(text, o.book.lang)),
          p);
        r._place = { textId: c.id };
        r._badge = p; namePage(r);
        r.addEventListener('click', () => choose(rows.indexOf(r)).then(arrived));
        return r;
      });
    } else {
      for (let i = 0; i < chs.length; i++) {
        const r = cachedChapters[i], label = o.chapterPage?.(chs[i].id) || '';
        r.classList.remove('here'); r.removeAttribute('aria-current'); r.setAttribute('aria-selected', 'false');
        if ((r._badge?.textContent || '') === label) continue;
        r._badge?.remove(); r._badge = pageBadge(label);
        if (r._badge) r.append(r._badge);
        namePage(r);
      }
    }
    rows = cachedChapters.slice();
    return rows;
  }

  const saveSearch = () => {
    const q = field.value.trim();
    if (q) lastSearch = { query: field.value, scrollTop: list.scrollTop, on };
  };
  list.addEventListener('scroll', () => { if (open && !redrawing && field.value.trim()) lastSearch.scrollTop = list.scrollTop; }, { passive: true });
  function draw(reopening = false) {
    const q = field.value.trim();
    const keepingSearch = !reopening && !restoringSearch && Boolean(q) && drawn === q && (on >= 0 || list.scrollTop > 0);
    const keptOn = keepingSearch ? on : -1;
    const keptTop = keepingSearch ? list.scrollTop : 0;
    rows = []; on = -1; coming = ''; drawn = q; const here = o.here(); count.textContent = '';
    const searching = openedAs === 'search' || !!q;
    el.classList.toggle('pp-searching', searching);
    o.host.classList.toggle('panel-searching', open && searching);
    const all = o.notes(), groups = { marks: all.filter(x => !x.note?.trim() && x.quote?.trim()), notes: all.filter(x => x.note?.trim()), questions: o.questions?.() || [], bookmarks: o.bookmarks() };
    const kinds = ['contents', ...Object.keys(groups).filter(k => groups[k].length)]; if (!kinds.includes(tab)) tab = 'contents';
    list.setAttribute('aria-label', q ? 'Found' : tab === 'contents' ? 'Chapters' : NAMES[tab]);
    tabs.hidden = !!q || kinds.length < 2;
    if (foot) {
      const hasMarks = groups.notes.length > 0 || groups.marks.length > 0;
      if (hasMarks) earlierKnown = null;
      const onMarksTab = tab === 'notes' || tab === 'marks';
      if (pageLink) pageLink.hidden = !onMarksTab;
      if (q) foot.hidden = true;
      else if (onMarksTab) foot.hidden = false;
      else if (!hasMarks && tab === 'contents' && o.hasEarlier) {
        foot.hidden = !earlierKnown;
        if (reopening || earlierKnown === null) {
          const gen = ++earlierGen;
          o.hasEarlier().then((yes) => {
            if (gen !== earlierGen || !el.isConnected) return;
            earlierKnown = Boolean(yes);
            if (!field.value.trim() && tab === 'contents' && !o.notes().length) foot.hidden = !earlierKnown;
          });
        }
      } else foot.hidden = true;
    }
    tabs.replaceChildren(...kinds.map((k) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), tabindex: k === tab ? '0' : '-1', onclick: () => { tab = k; o.store.set(lastTab, k); draw(); field.focus({ preventScroll: true }); } }, NAMES[k])));
    if (q) {
      redrawing = true;
      try {
        list.replaceChildren(); find(q);
        if (restoringSearch && !coming && lastSearch.query.trim() === q) {
          const savedTop = lastSearch.scrollTop, savedOn = lastSearch.on;
          restoringSearch = false;
          if (savedOn >= 0 && savedOn < rows.length) select(savedOn, false);
          list.scrollTop = savedTop;
          lastSearch.scrollTop = list.scrollTop;
        } else if (keepingSearch && !coming) {
          if (keptOn >= 0 && keptOn < rows.length) select(keptOn, false);
          list.scrollTop = keptTop;
          lastSearch = { query: field.value, scrollTop: list.scrollTop, on };
        }
      } finally {
        redrawing = false;
      }
    }
    else if (tab === 'contents') {
      const built = chapterRows();
      // On reopening, the same chapters may have new marks and a new place.
      // Let the themes redraw their progress once, not on every page count.
      if (reopening || list.firstChild !== built[0] || list.childElementCount !== built.length) list.replaceChildren(...built);
      const i = o.book.headings?.length
        ? o.book.headingIndexAt(here)
        : o.book.chapters.findIndex((c) => c.id === here?.textId);
      if (i >= 0 && rows[i]) { rows[i].classList.add('here'); rows[i].setAttribute('aria-current', 'location'); select(i, false); }
    }
    else if (tab === 'questions') {
      list.replaceChildren();
      for (const g of grouped(groups.questions)) list.append(...g.map((x, i) => i ? row(x, 'words pp-question', h('div', { class: 'pp-body' }, ...questioned(x)), pageBadge(o.placePage?.(x))) : head(x)));
      if (here) nearest(here);
    }
    else {
      list.replaceChildren();
      const cls = tab === 'marks' ? 'words pp-mark' : 'words';
      for (const g of grouped(groups[tab])) list.append(...g.map((x, i) => i ? row(x, cls, h('div', { class: 'pp-body' }, ...noted(x)), pageBadge(o.placePage?.(x))) : head(x)));
      if (here) nearest(here);
    }
    o.highlight(q, on >= 0 ? rows[on]?._place : null);
  }
  const noted = (x, painted = null) => {
    const clean = x.note ? plainLine(x.note, { maxWords: 28, maxChars: 180 }) : '';
    return [clean ? h('span', { class: 'pp-note', ...runs(clean) }, painted || [clean]) : null, x.quote || !clean ? h('span', { class: 'pp-q', ...runs(x.quote) }, printed(x.quote || '', o.book.lang)) : null];
  };
  const questioned = (x) => [h('span', { class: 'pp-q-ask', ...runs(x.question) }, x.question), x.answer ? h('span', { class: 'pp-q-ans', 'data-agent': x.agent, ...runs(x.answer) }, x.answer) : null];
  // The list opens at where you are: at the last of them you have come to, or at the first.
  function nearest(here) {
    const nth = (p) => o.book.chapters.findIndex((c) => c.id === p.textId), at = [nth(here), numberOf(here.block), here.at || 0];
    const far = rows.findLastIndex(({ _place: p }) => { const x = [nth(p), numberOf(p.block), p.start ?? p.at ?? 0], i = x.findIndex((n, i) => n !== at[i]); return i < 0 || x[i] < at[i]; }); select(Math.max(0, far), false);
  }
  // Your own words are found too: they stand first, with those of the book they are about.
  function inNotes(q) {
    const re = pattern(q, { parted: true }); if (!re) return [];
    return o.notes().flatMap((x) => { const clean = x.note ? plainLine(x.note, { ellipsis: false }) : ''; const m = clean && [...clean.matchAll(re)].filter((m) => m[0]); if (!m?.length) return []; let at = 0; const parts = m.flatMap((m) => { const out = [clean.slice(at, m.index), h('b', null, m[0])]; at = m.index + m[0].length; return out; }); return [{ ...x, painted: [...parts, clean.slice(at)] }]; });
  }
  const head = (id) => {
    if (typeof id === 'number' && o.book.headings?.length) {
      const hd = id >= 0 ? o.book.headings[id] : null;
      if (!hd) return h('div', { class: 'pp-head', role: 'presentation' }, printed(o.book.work.short || o.book.work.title || '', o.book.lang));
      const pg = o.placePage?.({ textId: hd.textId, block: hd.blockId, frac: hd.frac }) || '';
      return h('div', { class: 'pp-head', role: 'presentation' }, headingWithPage(printed(displayHeadingTitle(hd.title), o.book.lang), pg));
    }
    const c = o.book.chapter(id);
    return h('div', { class: 'pp-head', role: 'presentation' }, printed([c?.label, c?.title].filter(Boolean).join('  '), o.book.lang));
  };
  function grouped(xs) {
    if (o.book.headings?.length) {
      const m = new Map();
      for (const x of xs) {
        const k = o.book.headingIndexAt(x);
        let arr = m.get(k);
        if (!arr) { arr = []; m.set(k, arr); }
        arr.push(x);
      }
      return [...m.keys()].sort((a, b) => a - b).map((k) => [k, ...m.get(k)]);
    }
    const m = Map.groupBy(xs, (x) => x.textId);
    return o.book.chapters.filter((c) => m.has(c.id)).map((c) => [c.id, ...m.get(c.id)]);
  }

  // "37%" and "page 214" / "214" are places. In print-page mode, only printed pages match; otherwise whole-book digital pages match (never mixed).
  function places(q) {
    const share = /^(\d{1,3}(?:[.,]\d+)?)\s*%$/.exec(q), n = share && parseFloat(share[1].replace(',', '.')), page = /^(?:(?:pages?|pp?)(?:\s+|\.\s*|(?=[\d[])))?(\[?(?:\d{1,3}(?:,\d{3})+|\d{1,5}|[ivxlc]+)\]?)$/i.exec(q);
    if (share) { if (n > 100) return []; const p = o.book.share(n / 100); return p && [p]; }
    if (!page) return [];
    if (o.printMode?.()) return o.book.page(page[1]);
    const clean = page[1].replace(/,/g, '');
    if (!/^\d{1,5}$/.test(clean)) return [];
    const hit = o.digitalPage?.(Number(clean));
    return hit ? [hit] : [];
  }
  const plainText = (s) => plainLine(s, { ellipsis: false });
  const paintText = (text, re) => {
    const ms = text ? [...text.matchAll(re)].filter((m) => m[0]) : [];
    if (!ms.length) return null;
    let at = 0;
    const parts = ms.flatMap((m) => { const out = [text.slice(at, m.index), h('b', null, m[0])]; at = m.index + m[0].length; return out; });
    return [...parts, text.slice(at)];
  };
  const snippetAround = (text, re) => {
    const clean = plainText(text);
    if (!clean) return null;
    const first = [...clean.matchAll(re)].find((m) => m[0]);
    if (!first) return null;
    const lo = Math.max(0, first.index - 36);
    const hi = Math.min(clean.length, first.index + first[0].length + 90);
    let raw = lo > 0 ? clean.slice(lo, hi).replace(/^\S*\s+/, '') : clean.slice(0, hi);
    if (hi < clean.length) {
      const sp = raw.lastIndexOf(' ');
      if (sp > 0) raw = raw.slice(0, sp);
    }
    const cut = (lo > 0 ? '…' : '') + raw.replace(/[,;:\s–—-]+$/, '').trim() + (hi < clean.length ? '…' : '');
    return { text: cut, painted: paintText(cut, re) || [cut] };
  };
  const leadWords = (text) => plainLine(text, { maxWords: 20, maxChars: 140 });
  // Your questions and their answers in this book are found too, listed after the hits in the text under one plain name.
  function inQuestions(q) {
    const re = pattern(q, { parted: true }); if (!re) return [];
    const out = [];
    for (const x of o.questions?.() || []) {
      const qPaint = paintText(x.question, re);
      let ansSnip = snippetAround(x.fullResponse, re);
      if (!ansSnip && Array.isArray(x.followups)) {
        for (const f of x.followups) {
          ansSnip = snippetAround(f?.text, re);
          if (ansSnip) break;
        }
      }
      if (!qPaint && !ansSnip) continue;
      const ansText = ansSnip ? ansSnip.text : leadWords(x.fullResponse);
      const ansNodes = ansSnip ? ansSnip.painted : (ansText ? [ansText] : null);
      out.push({ ...x, qNodes: qPaint || [x.question], ansText, ansNodes });
    }
    return out;
  }
  const foundLine = (x) => { const own = x.before + x.hit + x.after, line = printed(own, o.book.lang), at = x.before.length, to = at + x.hit.length; return h('span', { class: 'pp-line', ...runs(own) }, line.slice(0, at), h('b', null, line.slice(at, to)), line.slice(to)); };
  function find(q) {
    const names = o.book.named(q).slice(0, 8), enough = q.length > 1 || /[^\x00-\x7f]/.test(q), hits = enough ? o.book.find(q) : [], named = places(q);
    coming = !named ? 'place' : !hits ? 'words' : ''; if (coming) o.book.words().then(() => { if (open && field.value.trim() === q) draw(); }, (e) => { if (open && field.value.trim() === q) count.textContent = e.message; });
    for (const x of named || []) list.append(head(x.textId), row(x, 'words', h('div', { class: 'pp-body' }, h('span', { class: 'pp-q', ...runs(x.quote || q) }, printed(x.quote || q, o.book.lang))), pageBadge(x.pageLabel || (x.page ? String(x.page) : '') || o.placePage?.(x))));
    list.append(...names.map(chapterRow)); const own = enough ? inNotes(q) : [];
    for (const g of grouped(own)) list.append(...g.map((x, i) => i ? row(x, 'words', h('div', { class: 'pp-body' }, ...noted(x, x.painted)), pageBadge(o.placePage?.(x))) : head(x)));
    for (const g of grouped(hits || [])) list.append(...g.map((x, i) => i ? row(x, 'words', h('div', { class: 'pp-body' }, foundLine(x)), pageBadge(o.placePage?.(x))) : head(x)));
    const qs = enough ? inQuestions(q) : [];
    if (qs.length) {
      list.append(h('div', { class: 'pp-head pp-q-head', role: 'presentation' }, 'Questions'));
      for (const x of qs) list.append(row(x, 'words pp-question', h('div', { class: 'pp-body' }, h('span', { class: 'pp-q-ask', ...runs(x.question) }, ...x.qNodes), x.ansNodes ? h('span', { class: 'pp-q-ans', 'data-agent': x.agent, ...runs(x.ansText) }, ...x.ansNodes) : null), pageBadge(o.placePage?.(x))));
    }
    const many = (hits?.length || 0) + own.length + qs.length; count.textContent = !hits || !enough ? '' : many ? String(many) + (hits.length >= 400 ? '+' : '') : names.length || !named || named.length ? '' : 'Not in this book';
  }

  function select(i, move = true) {
    if (!rows.length) return; i = Math.max(0, Math.min(rows.length - 1, i)); rows[on]?.setAttribute('aria-selected', 'false'); on = i;
    rows[on].setAttribute('aria-selected', 'true'); field.setAttribute('aria-activedescendant', rows[on].id);
    if (move || on > 0 || list.scrollTop > 0) rows[on].scrollIntoView({ block: move ? 'nearest' : 'center' });
    if (field.value.trim()) saveSearch();
  }
  let going = null, shown = null;   // the row whose place the page behind is at, or on its way to
  function choose(i) { clearTimeout(wait); select(i); moved = true; shown = rows[on]; return going = Promise.resolve(o.go(shown._place)); }
  const later = (i) => { select(i); clearTimeout(wait); wait = setTimeout(() => choose(on), 90); };
  const arrived = (yes) => { if (yes !== false) stay(); };   // the place could be brought
  function stay() { clearTimeout(wait); const to = moved ? shown._place : null; if (moved) o.stay(); moved = false; close(to); }

  // Enter means what you typed, also when the list has not caught up with it. A place stands before the chapters whose
  // name has the same number, so it is waited for.
  async function enter() {
    const q = field.value.trim(); if (q !== drawn) { clearTimeout(wait); draw(); }
    if (coming === 'place' || (coming && !rows.length)) { await o.book.words().catch(() => {}); if (!open || field.value.trim() !== q) return; }
    if (on < 0 && rows.length) select(0); if (on >= 0) (moved && shown === rows[on] ? going : choose(on)).then(arrived);
  }
  field.addEventListener('input', () => {
    restoringSearch = false;
    if (!field.value.trim()) {
      openedAs = 'contents';
      lastSearch = { query: '', scrollTop: 0, on: -1 };
    }
    clearTimeout(wait); wait = setTimeout(draw, 60);
  });
  el.addEventListener('keydown', (e) => {
    const step = (!e.ctrlKey && !e.metaKey && !e.altKey) ? { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key] : 0;
    if (step) { e.preventDefault(); later(on + step); }
    else if (e.key === 'Enter' && !e.target.closest('button, a')) { e.preventDefault(); enter(); }
    else if (e.key === 'Escape') { e.preventDefault(); reg.close({ reason: 'escape', restoreFocus: true }); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.closest('.pp-tabs')) { const b = [...tabs.children], i = b.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : -1); if (b[i]) { b[i].click(); tabs.querySelector('[aria-selected=true]')?.focus({ preventScroll: true }); } }
    else return;
    e.stopPropagation();
  });

  let from = null, pendingTo;
  function shut({ reason = 'program', restoreFocus = true } = {}) {
    if (!open) return;
    clearTimeout(wait);
    if (field.value.trim()) saveSearch();
    let to;
    if (reason === 'escape') {
      if (moved) o.back();
      moved = false;
      to = null;
    } else if (pendingTo !== undefined) {
      to = pendingTo;
      moved = false;
    } else {
      to = moved ? shown?._place : null;
      if (moved) o.stay();
      moved = false;
    }
    const keepQuery = reason !== 'escape' && to && drawn ? drawn : '';
    pendingTo = undefined;
    open = false; el.hidden = true; o.host.classList.remove('has-panel', 'panel-searching'); if (!document.querySelector('.reading-host:not(.desk-host) > .page-panel:not([hidden])')) document.documentElement.classList.remove('contents-open');
    if (keepQuery) o.highlight(keepQuery, to, { keep: true });
    else o.highlight('');
    o.onClose(from, to, { restoreFocus, reason });
  }
  const reg = registerOverlay({
    el,
    group: 'panel',
    dismissOutside: true,
    ignoreOutside: (t) => Boolean(o.triggers?.().some((b) => b?.contains?.(t))),
    handleFocus: false,
    isOpen: () => open,
    onClose: (info) => shut(info),
  });
  function show(what, focus) {
    from = focus || document.activeElement;
    openedAs = what || 'contents';
    const w = o.width(); el.style.width = w + 'px'; el.hidden = false; open = true; moved = false; o.host.classList.add('has-panel'); document.documentElement.classList.add('contents-open');   // (rail.css)
    reg.open({ from, trigger: focus || null });
    if (what === 'search') {
      if (!field.value.trim() && lastSearch.query) field.value = lastSearch.query;
      restoringSearch = Boolean(field.value.trim() && lastSearch.query.trim() === field.value.trim());
      draw(true);
      field.focus({ preventScroll: true });
      field.select();
    } else {
      if (field.value.trim()) saveSearch();
      restoringSearch = false;
      field.value = '';
      draw(true);
      field.focus({ preventScroll: true });
    }
  }
  function close(to, { reason = 'program', restoreFocus } = {}) {
    if (!open) return;
    pendingTo = to;
    if (!reg.close({ reason, restoreFocus })) shut({ reason, restoreFocus: restoreFocus ?? true });
  }
  return { el, show, close, draw, get open() { return open; }, get moved() { return moved; }, resize() { if (open) el.style.width = o.width() + 'px'; },
    again() { if (!open) return; el.style.width = o.width() + 'px'; rows[on]?.scrollIntoView({ block: 'center' }); },   // drawn again: a list that was taken off the page stands at its top
    destroy() { reg.destroy(); clearTimeout(wait); el.remove(); o.host.classList.remove('has-panel', 'panel-searching'); if (open && !document.querySelector('.reading-host:not(.desk-host) > .page-panel:not([hidden])')) document.documentElement.classList.remove('contents-open'); } };
}
