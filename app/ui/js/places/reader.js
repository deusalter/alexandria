/* Reader: a book open, with your marks and notes on the right and the agents on the left. */
import { A, AGENTS, agentName, canOpen, date, defaultText, defaultWork, hasWords, isChapter, keepChapter, openChapter } from '../archive.js';
import { openAsk } from '../ask.js';
import { emit } from '../bus.js';
import { esc, h, lead, md } from '../dom.js';
import { hand } from '../hand.js';
import { addNote, changeNote, noteButton, noteError, noteForm, removeNote, whileBusy } from '../notes.js';
import { agentGloss, answersFor, closePage, followScroll, layoutMargins, readingPage, selectionBar, settle, standNote } from '../page.js';
import { emptyState, linkTo, toast } from '../pieces.js';
import { go, lastText, openTarget, redraw } from '../router.js';
import { chooseBook } from './library.js';

const blockOf = a => a.target || a.block || null;
const byData = (root, name, id) => root.querySelector('[data-' + name + '~="' + CSS.escape(id) + '"]');
const marksOf = id => document.querySelectorAll('mark[data-a~="' + CSS.escape(id) + '"]');
const light = (id, on) => marksOf(id).forEach(m => m.classList.toggle('lit', on));
const flash = el => { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); };
const blockText = b => (Array.isArray(b.lines) ? b.lines.map(l => (typeof l === 'string' ? l : l.text || '')).join('\n') : String(b.text || ''));

// ---------- the text, with your marks in it ----------
/** Your marks on a block as { id, s, e, kind }: where they were made, or where their words are now. */
function marksIn(blockId, text) {
  const out = [];
  for (const a of A.annotations) {
    if (blockOf(a) !== blockId) continue;
    let s = a.start, e = a.end;
    if (!(s >= 0 && e > s && e <= text.length) || (a.quote && text.slice(s, e) !== a.quote)) {
      s = a.quote ? text.indexOf(a.quote) : -1; e = s + (a.quote || '').length;
    }
    if (s >= 0 && e > s) out.push({ id: a.id, s, e, kind: a.note ? 'note' : a.kind || 'mark' });
  }
  return out;
}
/** Text with your marks in it, and what the book does to its words: em, strong and sc (small capitals) are
    [start, end] pairs, refs are footnote signs { at, id, mark }, dropcap is { chars }. */
function markup(text, marks, { em, strong, sc, refs, dropcap } = {}) {
  [em, strong, sc, refs] = [em, strong, sc, refs].map(x => x || []);
  const n = text.length;
  if (!n) return '';
  const big = dropcap && dropcap.chars > 0 && dropcap.chars <= n ? dropcap.chars : 0;
  const cuts = new Set([0, n, big, ...[...em, ...strong, ...sc].flat(), ...refs.map(r => r.at), ...marks.flatMap(m => [m.s, m.e])]);
  const pts = [...cuts].filter(x => x >= 0 && x <= n).sort((x, y) => x - y);
  const signs = at => refs.filter(r => Math.max(0, Math.min(n, r.at)) === at).map(r => `<sup class="fnref" data-fn="${esc(r.id)}">${esc(r.mark || '*')}</sup>`).join('');
  let out = signs(0);
  for (let i = 0; i < pts.length - 1; i++) {
    const s = pts[i], e = pts[i + 1], within = pairs => pairs.some(([x, y]) => x <= s && e <= y);
    let seg = esc(text.slice(s, e)).replace(/\n/g, '<br>');
    if (e <= big) seg = '<span class="dropcap">' + seg + '</span>';
    if (within(sc)) seg = '<span class="smcap">' + seg + '</span>';
    if (within(strong)) seg = '<strong>' + seg + '</strong>';
    if (within(em)) seg = '<em>' + seg + '</em>';
    const on = marks.filter(m => m.s <= s && e <= m.e);
    if (on.length) {
      const primary = on.find(m => m.kind === 'note') || on[0];
      seg = `<mark class="hl k-${esc(primary.kind)}" data-a="${on.map(m => esc(m.id)).join(' ')}">${seg}</mark>`;
    }
    out += seg + signs(e);
  }
  return out;
}

/** Indented verse: a line is an element of its own. Its <br> shows nothing, and counts as the line's end when you select. */
function verseLines(b, marks) {
  let from = 0;
  return b.lines.map((line, i) => {
    const text = String((line && line.text) ?? line ?? ''), at = from, to = at + text.length;
    from = to + 1;
    const here = pairs => (pairs || []).filter(([s, e]) => e > at && s < to).map(([s, e]) => [Math.max(0, s - at), Math.min(text.length, e - at)]);
    const own = marks.filter(m => m.e > at && m.s < to).map(m => ({ ...m, s: Math.max(0, m.s - at), e: Math.min(text.length, m.e - at) }));
    const refs = (b.refs || []).filter(r => r.at >= at && r.at <= to).map(r => ({ ...r, at: r.at - at }));
    return h('div', { class: 'verse-line', style: line && line.indent ? { paddingLeft: line.indent * 1.5 + 'em' } : null,
      html: markup(text, own, { em: here(b.em), strong: here(b.strong), sc: here(b.sc), refs }) + (i < b.lines.length - 1 ? '<br>' : '') });
  });
}

const caption = b => (b.caption ? h('figcaption', { class: 'blk-caption label' }, b.caption) : null);
const rowsOf = (rows, cell) => rows.map(row => h('tr', null, row.map(c => h(cell, null, c))));

/** One block of a text. Its shapes are in CONTRACT.md. */
function renderBlock(b, idx, workId) {
  const plain = blockText(b), marks = marksIn(b.id, plain);
  const words = () => markup(plain, marks, { em: b.em, strong: b.strong, sc: b.sc, refs: b.refs, dropcap: b.dropcap });
  const el = (tag, cls, ...kids) => h(tag, { class: ('blk ' + cls).trim(), 'data-block': b.id }, kids);
  const set = (tag, cls, before = '', after = '') => h(tag, { class: ('blk ' + cls).trim(), 'data-block': b.id, html: before + words() + after });
  const level = 'h' + Math.max(2, Math.min(6, Number(b.level) || 2));
  const draw = {
    break: () => h('div', { class: 'blk blk-break', 'data-block': b.id, role: 'separator' }, b.text || '· · ·'),
    image: () => {
      const srcUrl = b.src && workId ? `/api/works/${encodeURIComponent(workId)}/${b.src}` : '';
      let imgEl = null;
      if (srcUrl) {
        const attrs = { alt: b.alt || b.caption || '', loading: 'lazy', width: b.width || null, height: b.height || null };
        if (typeof window.__alexandriaLoadImage === 'function') {
          imgEl = h('img', attrs);
          window.__alexandriaLoadImage(imgEl, srcUrl);
        } else {
          imgEl = h('img', { ...attrs, src: srcUrl });
        }
      }
      return el('figure', 'blk-image', imgEl, caption(b));
    },
    table: () => el('figure', 'blk-table', caption(b), h('div', { class: 'blk-table-wrap' }, h('table', null,
      b.headers && b.headers.length ? h('thead', null, rowsOf(b.headers, 'th')) : null, b.rows && b.rows.length ? h('tbody', null, rowsOf(b.rows, 'td')) : null))),
    h: () => set(level, 'blk-h blk-' + level),
    letter: () => set('div', 'blk-letter'),
    quote: () => { const q = set('blockquote', 'blk-quote'); if (b.attribution) q.append(h('footer', { class: 'blk-attrib label' }, '— ' + b.attribution)); return q; },
    verse: () => (Array.isArray(b.lines) && b.lines.some(l => l && l.indent) ? el('div', 'stanza', verseLines(b, marks)) : set('div', 'stanza')),
    speech: () => set('p', 'speech', b.speaker ? `<span class="speaker">${esc(b.speaker)} </span>` : ''),
    para: () => set('p', '', '', b.fn && b.fn.length && !(b.refs && b.refs.length) ? '<sup class="fnref">*</sup>' : ''),
  };
  const kind = { heading: 'h', blockquote: 'quote', stanza: 'verse' }[b.kind || b.type] || b.kind || b.type;
  const block = (draw[kind] || draw.para)();
  if (b.dir === 'rtl' || b.dir === 'ltr') block.setAttribute('dir', b.dir);
  if (b.lang) block.setAttribute('lang', b.lang);
  if (!['break', 'image', 'table', 'h'].includes(kind)) block.prepend(h('span', { class: 'pn', 'aria-hidden': 'true' }, b.n != null ? b.n : idx + 1));
  return block;
}

// ---------- what you have selected ----------
const skipped = node => node.nodeType === 1 && node.matches('.pn, .speaker, .fnref, .fnmark, .blk-attrib, .blk-caption'); // printed, but not the book's text
function plainText(blk) {
  let out = '';
  function walk(node) {
    if (skipped(node)) return;
    if (node.nodeType === 3) { out += node.data; return; }
    if (node.nodeType === 1) {
      if (node.tagName === 'BR') { out += '\n'; return; }
      for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
    }
  }
  walk(blk);
  return out;
}

function offsetInBlock(blk, container, offset) {
  let pos = 0;
  let found = false;
  function walk(node) {
    if (found) return;
    if (skipped(node)) {
      if (node === container || (node.contains && node.contains(container))) { found = true; }
      return;
    }
    if (node === container) {
      if (node.nodeType === 3) {
        pos += Math.min(offset, node.data.length);
        found = true;
        return;
      }
      if (node.nodeType === 1) {
        const kids = node.childNodes;
        const limit = Math.min(offset, kids.length);
        for (let i = 0; i < limit; i++) walk(kids[i]);
        found = true;
        return;
      }
    }
    if (node.nodeType === 3) {
      pos += node.data.length;
      return;
    }
    if (node.nodeType === 1) {
      if (node.tagName === 'BR') { pos += 1; return; }
      for (let c = node.firstChild; c; c = c.nextSibling) {
        walk(c);
        if (found) return;
      }
    }
  }
  walk(blk);
  return pos;
}

/** The selected words: { blk, block, start, end, quote }, with the places counted in the archive's text. */
function selected(P) {
  const s = getSelection();
  if (s.isCollapsed || !P.col.contains(s.anchorNode)) return null;
  const range = s.getRangeAt(0), blockAt = n => (n.nodeType === 1 ? n : n.parentElement).closest('[data-block]');
  const blk = blockAt(range.startContainer) || blockAt(range.endContainer);
  if (!blk || !P.col.contains(blk)) return null;
  const plain = plainText(blk), text = A.textOf(blk.dataset.block) || plain;
  let start = blk.contains(range.startContainer) ? offsetInBlock(blk, range.startContainer, range.startOffset) : 0;
  let end = blk.contains(range.endContainer) ? offsetInBlock(blk, range.endContainer, range.endOffset) : plain.length;
  while (start < end && /\s/.test(plain[start])) start++;
  while (end > start && /\s/.test(plain[end - 1])) end--;
  const quote = plain.slice(start, end);
  if (!quote) return null;
  if (text.slice(start, end) !== quote && text.includes(quote)) { start = text.indexOf(quote); end = start + quote.length; }
  return { blk, block: blk.dataset.block, start, end, quote };
}
const saved = (P, sel, kind, note) => addNote({ workId: P.workId, textId: P.kind === 'text' ? P.textId : null, block: sel.block, start: sel.start, end: sel.end, quote: sel.quote, kind, note });

/** What M and N act on: the selection, or the one you had when you pressed a button over it. */
function takeSelection(P, key) {
  const sel = selected(P) || P.lastSelection;
  P.lastSelection = null; P.selbar.hide();
  if (!sel) toast('Select some words first, then ' + key + '.');
  return sel;
}
async function mark(P) {
  const sel = takeSelection(P, 'M');
  if (!sel) return;
  getSelection().removeAllRanges();
  try { await saved(P, sel, 'mark', ''); redraw(); toast('Marked.'); } catch (e) { toast(e.message); }
}
function writeNote(P) {
  const sel = takeSelection(P, 'N');
  if (!sel) return;
  closeMarkCard(P);
  if (P.writing && !P.writing.text.value.trim()) P.writing.cancel(); // one empty form at a time; words you have begun stay
  const cancel = () => { P.writing = null; away(); };
  const form = noteForm({
    label: 'Your note', placeholder: 'Your note…', empty: 'Write a note first, or Cancel.', cancel, changed: () => layoutMargins(P),
    save: async words => { await saved(P, sel, 'note', words); redraw(); toast('Kept in your notes.'); },
  });
  const away = standNote(P, h('div', { class: 'note mk-you writing' }, h('div', { class: 'nd label' }, 'today · note on “' + lead(sel.quote, 12).lead + '”'), form.parts), sel.blk, { inline: P.inline });
  P.writing = { text: form.parts[0], cancel };
  layoutMargins(P); form.focus();
}

// ---------- your notes ----------
function noteCard(P, a) {
  const el = h('div', { class: 'note mk-you k-' + (a.kind || 'note'), 'data-a': a.id, 'data-id': a.id });
  const head = () => h('div', { class: 'nd label' }, [date(a.date), a.kind === 'highlight' || a.kind === 'mark' ? 'marked' : a.kind || 'note'].filter(Boolean).join(' · '));
  const changed = () => { if (P.body.isConnected) layoutMargins(P); };
  const view = () => {
    const error = noteError();
    const edit = noteButton('Edit', write);
    const del = noteButton('Delete', () => whileBusy({ button: del, doing: 'Removing…', controls: [edit, del], error, changed },
      async () => { await removeNote(a.id); redraw(); toast('Note removed.'); }), 'live-note-act live-note-del');
    el.classList.remove('editing');
    el.replaceChildren(head(), h('div', { class: 'nt', html: md(a.note || '') }), ...((a.links || []).length ? [h('div', { class: 'nl' }, a.links.map(l => linkTo(l)))] : []),
      h('div', { class: 'live-note-acts' }, edit, del), error);
    changed();
  };
  const write = () => {
    const form = noteForm({
      value: a.note || '', label: 'Edit note', empty: 'Write something, or use Delete to remove.', cancel: view, changed,
      save: async note => { await changeNote(a.id, { note }); redraw(); toast('Note updated.'); },
    });
    el.classList.add('editing');
    el.replaceChildren(head(), ...form.parts);
    changed(); form.focus();
  };
  view();
  el.addEventListener('mouseenter', () => light(a.id, true));
  el.addEventListener('mouseleave', () => light(a.id, false));
  return el;
}

/** A mark with no note yet: write one, or take the mark away. */
function openMarkCard(P, a, markEl) {
  if (P.markCard && P.markCard.id === a.id) return P.markCard.focus();
  closeMarkCard(P);
  const form = noteForm({
    label: 'Add a note to this mark', placeholder: 'Add a note to this mark…', rows: 2, empty: 'Write a note first, or click Remove mark.',
    saveLabel: 'Save note', cancelLabel: 'Close', cancel: () => closeMarkCard(P), changed: () => layoutMargins(P),
    save: async note => { await changeNote(a.id, { kind: 'note', note }); redraw(); toast('Note saved.'); },
    remove: async () => { await removeNote(a.id); redraw(); toast('Mark removed.'); },
  });
  const el = h('div', { class: 'note mk-you writing live-mark-card', 'data-a': a.id }, h('div', { class: 'nd label' }, [date(a.date), 'marked'].filter(Boolean).join(' · ')), form.parts);
  P.markCard = { id: a.id, focus: form.focus, away: standNote(P, el, markEl, { id: a.id, inline: P.inline }) };
  light(a.id, true); layoutMargins(P); form.focus();
}
function closeMarkCard(P) {
  if (!P.markCard) return;
  const card = P.markCard; P.markCard = null;
  light(card.id, false); card.away();
}

// ---------- the agents ----------
/** What agents hold about these blocks: their readings, and the answers they gave you. */
function glossesFor(ids, textId, first) {
  const readings = AGENTS.flatMap(agent => (((A.agent(agent) || {}).memory || {}).interpretations || []).filter(x => ids.has(x.target)).map(x => {
    const { lead: text, rest } = lead(x.text, 34);
    return { agent, id: x.id, target: x.target, el: agentGloss(agent, {
      kind: 'reading', title: x.title, text, fullText: rest ? x.text : null,
      foot: h('a', { href: '#agent-memory/' + agent + '/' + x.id }, 'in ' + agentName(agent) + '’s memory →'),
    }) };
  }));
  return readings.concat(answersFor(to => (ids.has(to.ref) ? to.ref : ids.has(to.block) ? to.block : textId && to.textId === textId ? first : null)));
}

// ---------- chapters ----------
const chapterName = (t, i) => t.title || t.label || t.short || 'Section ' + (i + 1);
function chapterNav(work, text, chapters) {
  const at = chapters.indexOf(text);
  if (at >= 0 && chapters.length > 1) {
    const button = (label, to) => h('button', { type: 'button', class: 'live-chap-btn', disabled: !to, onclick: () => go('#reader/' + to.id) }, label);
    const choose = h('select', { class: 'live-chap-select', 'aria-label': 'Chapter', onchange: () => go('#reader/' + choose.value) },
      chapters.map((t, i) => h('option', { value: t.id, selected: t === text }, chapterName(t, i))));
    return h('nav', { class: 'live-chap-nav', 'aria-label': 'Chapters' }, button('← Prev', chapters[at - 1]), h('span', { class: 'live-chap-select-wrap' }, choose),
      button('Next →', chapters[at + 1]), h('a', { class: 'live-chap-lib', href: '#library/' + work.id }, 'Library'));
  }
  const others = A.works.filter(w => w !== work && w.anchorTexts && w.anchorTexts.length).slice(0, 6);
  return others.length ? h('div', { class: 'desk label' }, others.map(w => h('a', { href: '#reader/' + w.anchorTexts[0] }, w.short || w.title))) : null;
}

/** For a book with no text on file: what else in the archive touches the same things. */
function nearby(work) {
  const near = h('div', { class: 'near' });
  const used = new Set();
  const fresh = x => !used.has(x.id) && used.add(x.id);
  (work.motifs || []).forEach(mid => {
    const mo = (A.motifs || []).find(m => m.id === mid);
    if (!mo) return;
    const on = x => (x.motifs || []).includes(mid);
    const books = (A.works || []).filter(w => w.id !== work.id && on(w) && ((w.passages && w.passages.length) || (w.anchorTexts && w.anchorTexts.length)) && !used.has(w.id)).slice(0, 3).filter(fresh);
    const mems = (A.memories || []).filter(x => on(x) && !used.has(x.id)).slice(0, 2).filter(fresh);
    const discs = (A.discoveries || []).filter(x => on(x) && !used.has(x.id)).slice(0, 1).filter(fresh);
    if (!books.length && !mems.length && !discs.length) return;
    near.append(h('section', { class: 'near-m' },
      h('h3', { class: 'near-h label' }, mo.name),
      h('ul', null,
        ...books.map(w => h('li', null, h('a', { href: openTarget(w.id) }, w.title), w.author ? h('span', { class: 'label' }, ' · ' + w.author) : null)),
        ...mems.map(m => h('li', { class: 'mk-you' }, h('a', { href: '#human-memory/' + m.id }, m.title || lead((m.text || [])[0], 24).lead), m.date ? h('span', { class: 'label' }, ' · ' + date(m.date)) : null)),
        ...discs.map(d => h('li', null, h('a', { href: '#discovery/' + d.id }, d.title), h('span', { class: 'label' }, ' · ' + agentName(d.agent)))))));
  });
  return near.children.length ? near : null;
}

// ---------- the place ----------
/** What an address opens: a chapter (perhaps one of which only the id is known yet), or a book of which only passages are on file. */
function whatToOpen(arg) {
  const chapter = id => A.get(id) || { id };
  const id = [arg, lastText('reader'), defaultText(), defaultWork()].find(x => canOpen(x) && (isChapter(x) || A.typeOf(x) === 'work'));
  if (!id) return null;
  if (isChapter(id)) return chapter(id);
  const work = A.get(id), first = (work.anchorTexts || [])[0];
  return !(work.passages || []).length && canOpen(first) ? chapter(first) : work;
}
/** The book a chapter is in. */
const bookOf = text => A.get(text.workId) || A.works.find(w => (w.anchorTexts || []).includes(text.id))
  || { id: text.id, title: text.title, author: text.author, anchorTexts: [text.id] };
const chaptersOf = work => (work.anchorTexts || []).map(id => A.get(id)).filter(Boolean);

/** What stands over a text: its book, its place in it, its title, and the way to the other chapters. */
function textHead(work, open, line, nav) {
  const title = open.title || work.title || '';
  const running = [work.author, work.title, work.yearLabel || work.year].filter(Boolean).join(' · ');
  return h('header', { class: 'text-head' },
    running ? h('div', { class: 'running label' }, running) : null,
    line && line.trim().toLowerCase() !== title.trim().toLowerCase() ? h('div', { class: 'chap label' }, line) : null,
    title ? h('h1', { class: 'text-title' }, title) : null, nav);
}

/** A chapter whose words are not here yet: its title and place at once, and the page as soon as they are. */
function mountWaiting(main, open, ctx) {
  const work = bookOf(open), chapters = chaptersOf(work), P = readingPage('reader');
  P.col.append(textHead(work, open, open.label, chapters.length > 1 ? chapterNav(work, open, chapters) : null));
  P.col.style.minHeight = '100vh'; // the paper is there before the words
  main.append(h('div', { class: 'scroller' }, P.page));
  settle(P);
  let left = false, failed = null;
  let here; const arriving = new Promise(done => { here = done; });
  const draw = () => { ctx.again(); here(); };
  const bring = () => openChapter(open.id).then(() => { if (!left) draw(); }, e => {
    if (left) return;
    if (!canOpen(open.id)) return draw(); // not in the archive any more: open what is
    failed = emptyState(e.message, { label: 'Try again', onclick: () => { failed.remove(); bring(); } });
    P.col.append(failed);
  });
  bring();
  return { page: P, arriving, destroy: () => { left = true; closePage(P); }, focus: () => (failed && failed.querySelector('button')) || P.col.querySelector('button:not([disabled]), a[href]') };
}

let arrivedAt = null; // the arrival whose ?at= has been shown: drawing the place again must not jump there again

export function mount(main, r, ctx) {
  const open = whatToOpen(r.arg);
  if (!open) {
    const empty = emptyState('No book open.', { label: 'Import EPUB', onclick: chooseBook });
    main.append(h('div', { class: 'scroller' }, h('div', { class: 'page reading reader live-reader-empty' }, empty)));
    return { focus: () => empty.querySelector('button') };
  }
  const isText = isChapter(open.id);
  if (isText && !hasWords(open.id)) return mountWaiting(main, open, ctx);
  const work = isText ? bookOf(open) : open;
  const chapters = chaptersOf(work), footnotes = open.footnotes || [];
  const blocks = isText ? open.blocks : (work.passages || []).map((p, i) => ({ id: p.id, n: p.n || i + 1, kind: p.form === 'verse' ? 'verse' : 'para', text: p.text, loc: p.loc }));

  const P = readingPage('reader'), L = hand.layout;
  const title = open.title || work.title || '';
  Object.assign(P, { title, textId: open.id, workId: work.id, kind: isText ? 'text' : 'work', inline: L.notes === 'inline' });
  if (L.glosses === 'folded') P.page.classList.add('glosses-folded');
  if (isText) P.cleanups.push(keepChapter(open.id));

  // ----- the text -----
  P.col.append(textHead(work, open, isText ? open.label : blocks.length ? 'Your passages from this book' : '', chapterNav(work, open, chapters)));
  if (!isText && !blocks.length) {
    const none = h('p', { class: 'no-text label' }, 'No text on file.');
    P.col.append(none);
    if (work.note) standNote(P, h('div', { class: 'note mk-you k-note book-note' }, h('div', { class: 'nd label' }, 'Your note on the book'), h('div', { class: 'nt', html: md(work.note) })), none, { id: work.id, inline: P.inline });
    const near = nearby(work);
    if (near) P.col.append(near);
  }
  blocks.forEach((b, i) => { if (b.loc) P.col.append(h('div', { class: 'loc label' }, b.loc)); P.col.append(renderBlock(b, i, work.id)); });
  if (footnotes.length) P.col.append(h('div', { class: 'fn-head label' }, 'Notes'));
  footnotes.forEach(f => {
    const paras = f.paragraphs || [f.text || ''], marks = marksIn(f.id, paras.join('\n\n'));
    P.col.append(h('div', { class: 'blk footnote', 'data-block': f.id, html: (f.mark != null ? '<span class="fnmark">' + esc(f.mark) + ' </span>' : '') + paras.map((p, i) => markup(p, i ? [] : marks, { em: (f.em && f.em[i]) || [] })).join('<br><br>') }));
  });
  const next = chapters[chapters.indexOf(open) + 1];
  P.col.append(h('div', { class: 'end label' }, isText ? 'End of ' + (open.label || title) + '. ' : null,
    isText && next ? [h('a', { href: '#reader/' + next.id }, 'Next chapter →'), ' · '] : null, h('a', { href: '#library/' + work.id }, 'Back to the shelf')));

  // ----- the margins -----
  const ids = new Set([...blocks, ...footnotes].map(b => b.id));
  const under = new Map(); // notes set inline stand together under their paragraph
  for (const a of A.annotations) {
    const anchor = a.note && ids.has(blockOf(a)) && (byData(P.col, 'a', a.id) || byData(P.col, 'block', blockOf(a)));
    if (!anchor) continue;
    const el = noteCard(P, a), blk = anchor.closest('[data-block]');
    if (!P.inline) { standNote(P, el, anchor, { id: a.id }); continue; }
    if (!under.has(blk)) { under.set(blk, h('div', { class: 'inline-notes' })); blk.after(under.get(blk)); }
    el.classList.add('inline'); under.get(blk).append(el);
  }
  for (const g of glossesFor(ids, isText ? open.id : null, blocks.length ? blocks[0].id : null)) {
    P.left.append(g.el);
    P.items.left.push({ el: g.el, anchor: byData(P.col, 'block', g.target), agent: g.agent, summons: g.id });
  }
  P.col.addEventListener('click', e => {
    const markEl = getSelection().isCollapsed && e.target.closest('mark.hl[data-a]');
    if (!markEl) return;
    const anns = markEl.dataset.a.split(' ').map(id => A.get(id)).filter(Boolean), bare = anns.find(a => !a.note);
    if (bare) return openMarkCard(P, bare, markEl);
    const note = anns[0] && P.page.querySelector('.note[data-a="' + CSS.escape(anns[0].id) + '"]');
    if (note) flash(note);
  });

  // ----- on screen -----
  const scroller = h('div', { class: 'scroller' }, P.page);
  main.append(scroller);
  settle(P);
  followScroll(P, scroller, open.id);
  P.selbar = selectionBar(P, [['M', 'Mark', () => mark(P)], ['N', 'Note', () => writeNote(P)], ['@', 'Ask an agent', openAsk]]);
  const onSelect = () => {
    const sel = selected(P);
    if (sel || !P.selbar.el.contains(document.activeElement)) P.lastSelection = sel;
    emit('selection', { page: P, quote: sel ? sel.quote : '' });
    if (!sel) return P.selbar.hide();
    const at = getSelection().getRangeAt(0).getBoundingClientRect(), page = P.page.getBoundingClientRect();
    P.selbar.at(at.left - page.left + at.width / 2, at.top - page.top - 44);
  };
  document.addEventListener('selectionchange', onSelect);
  P.cleanups.push(() => document.removeEventListener('selectionchange', onSelect));

  const at = !r.restored && arrivedAt !== r && r.query.get('at');
  if (at) {
    const timer = setTimeout(() => { // once the page has settled
      arrivedAt = r;
      const el = byData(P.col, 'a', at) || byData(P.col, 'block', at);
      if (!el) return;
      scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 220;
      flash(el);
      const note = P.page.querySelector('.note[data-a="' + CSS.escape(at) + '"]');
      if (note) flash(note);
    }, 420);
    P.cleanups.push(() => clearTimeout(timer));
  }

  const turn = by => {
    if (isText && chapters.length > 1) {
      const to = chapters[chapters.indexOf(open) + by];
      return to ? go('#reader/' + to.id) : toast(by > 0 ? 'Last chapter of this book.' : 'First chapter of this book.');
    }
    const books = A.works.filter(w => w.anchorTexts && w.anchorTexts.length), i = books.indexOf(work); // a book of one chapter: the next book
    if (books.length > 1) go('#reader/' + books[i < 0 ? 0 : (i + by + books.length) % books.length].anchorTexts[0]);
  };
  const scroll = top => scroller.scrollBy({ top });
  ctx.onKey([']'], () => turn(1));
  ctx.onKey(['['], () => turn(-1));
  ctx.onKey(['j', 'ArrowDown'], () => scroll(120));
  ctx.onKey(['k', 'ArrowUp'], () => scroll(-120));
  ctx.onKey([' '], e => scroll((e.shiftKey ? -1 : 1) * (scroller.clientHeight - 120)));
  ctx.onKey(['m', 'M'], () => mark(P));
  ctx.onKey(['n', 'N'], () => writeNote(P));
  return { page: P, destroy: () => closePage(P), focus: () => { P.col.tabIndex = -1; return P.col; } };
}
