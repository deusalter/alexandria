/* The join: two open leaves and the thought between them. Discoveries, the reason behind a link in the graph,
   and two agents who disagree are all drawn with it. docs/design/mind.md says why it looks as it does. */
import { A, agentName } from '../archive.js';
import { called } from '../byline.js';
import { curly, h } from '../dom.js';
import { recall } from '../in-sight.js';
import { hrefFor } from '../router.js';
import { apart, placeOfWords } from '../../desk/withheld.js';
import { draftWords, HEADING, isNote, noteAsPage, readNotes } from './note-leaf.js';

const NS = 'http://www.w3.org/2000/svg';
export const svg = (tag, attrs) => {
  const el = document.createElementNS(NS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
};
/** How sure an agent is, in a word. The number is never shown. */
export const sureWord = s => (s >= 0.85 ? 'sure' : s >= 0.68 ? 'fairly sure' : 'a guess');

const HEIGHT = 0.42; // where on a leaf the lifted words stand
const FADE = 28; // how far the edge of a page that scrolls fades
const textOf = b => b.text || (b.lines || []).map(l => (typeof l === 'string' ? l : l.text)).join('\n');
const isVerse = s => s.includes('\n');
const rect = el => el.getBoundingClientRect();

/** Reads the chapters and the notes a join needs that are not in memory yet. True when one of them came. */
export async function readFor(nodes) {
  const notes = readNotes(nodes.map(n => n.ref));
  if (typeof A.loadText !== 'function') return notes;
  const read = id => (A.get(id)?.blocks || []).length > 0;
  const chapters = [...new Set(nodes.map(n => String(n.ref || '').split(/[:#]/)[0]))].filter(id => id.startsWith('t-'));
  // The archive may be read again meanwhile, as it is after every answer. Then what was here and what came is gone, and is asked for once more.
  let came = false;
  for (let from = null; from !== A.loadText;) {
    from = A.loadText;
    const missing = chapters.filter(id => !read(id));
    await Promise.all(missing.map(id => A.loadText(id).catch(() => null)));
    came = came || missing.some(read);
  }
  return (await notes) || came;
}

/** The book or the draft some words are in. A chapter that was not read yet goes by an id made from its book's. */
export function wholeOf(ref) {
  const [id] = String(ref || '').split(/[:#]/),
    t = A.get(id);
  if (t) return A.get(t.workId || t.manuscriptId) || null;
  const books = A.works.filter(w => id.startsWith('t-' + w.id.slice(2) + '-'));
  return books.sort((a, b) => b.id.length - a.id.length)[0] || null;
}

/* What you wrote in a margin or in your days, whole, with its own words lifted out. It never stands under the book's name.
   A letter somebody wrote to you is theirs. */
function writtenPage(n, type) {
  const x = A.get(n.ref),
    // Of a conversation only what one of you said: the other's words are not yours.
    all = [type === 'annotation' ? x.note || '' : [].concat(x.text || []).join('\n\n'), ...(x.turns || []).map(t => t.text)].find(t => t.includes(n.quote)) || '',
    start = all.slice(n.start, n.end) === n.quote ? n.start : all.indexOf(n.quote),
    work = type === 'annotation' && A.get(x.workId);
  return {
    name: n.title || (work ? `Your note on ${called(work)}` : called(x)),
    chapter: '',
    cloth: 'var(--p-you)',
    href: hrefFor(n.ref),
    text: start < 0 ? n.quote : all,
    start: Math.max(0, start),
    end: Math.max(0, start) + n.quote.length,
    blocks: [],
    at: -1,
    yours: type === 'annotation' || !(n.author ? n.author !== 'You' : x.voice === 'correspondent'),
  };
}

/* One side of a join: { ref, start, end, quote } from the archive, with the page it stands on.
   When the words are no longer where they were, they are looked for again; if they are gone, they stand alone. */
function pageOf(n) {
  if (isNote(n.ref)) return { ...noteAsPage(n), href: hrefFor(n.ref) };
  const type = A.get(n.ref) && A.typeOf(n.ref);
  if (n.quote && (type === 'annotation' || type === 'memory')) return writtenPage(n, type);
  const [textId] = String(n.ref || '').split(/[:#]/);
  const chapter = A.get(textId);
  // A chapter of your own has its paragraphs as plain text.
  const blocks =
    (chapter && chapter.manuscriptId
      ? apart(chapter.text || []).map((text, i) => ({ id: textId + ':' + (i + 1), kind: HEADING.test(text) && !text.trim().includes('\n') ? 'h' : 'p', text }))
      : chapter && chapter.blocks) || [];
  const work = wholeOf(n.ref);
  let at = blocks.findIndex(b => b.id === n.ref);
  if (at < 0 && n.quote) at = blocks.findIndex(b => textOf(b).includes(n.quote)); // only the chapter is known, and the words
  if (at < 0 && n.quote && chapter && chapter.manuscriptId) at = blocks.findIndex(b => placeOfWords(b.text, n.quote));
  const own = at < 0 ? '' : textOf(blocks[at]);
  let start = n.start,
    end = n.end;
  if (own && (!(end > start) || own.slice(start, end) !== n.quote)) {
    start = own.indexOf(n.quote);
    end = start + n.quote.length;
    if (start < 0 && chapter.manuscriptId) ({ start, end } = placeOfWords(own, n.quote) || { start, end });
  }
  const found = own && start >= 0 && end > start;
  const name = (work && called(work)) || n.title || '';
  // A passage, also when only its chapter is named: you come to look at it, and the place where you are reading stays yours.
  const mine = chapter && chapter.manuscriptId;
  const to = mine || !blocks.length ? (at < 0 ? textId : n.ref) : blocks[Math.max(at, 0)].id;
  // The Studio opens a draft at the words themselves, as they are written there.
  const written = at >= 0 && chapter.manuscriptId ? chapter.text[at] : '', there = written && placeOfWords(written, n.quote);
  return {
    name,
    chapter: chapter && chapter.title !== name ? chapter.title || '' : '',
    cloth: work && work.spineColor,
    href: there ? `${hrefFor(textId)}?at=${encodeURIComponent(written.slice(there.start, there.end))}` : chapter ? hrefFor(to) || '#reader/' + textId : null,
    text: found ? own : n.quote,
    start: found ? start : 0,
    end: found ? end : n.quote.length,
    blocks: found ? blocks : [],
    at,
    yours: !!(n.yours || mine),
    draws: mine ? draftWords : null, // its marks are drawn, not shown
  };
}

/** A paragraph as it is drawn, in three: what stands before the words from start to end, they, and what comes after. A mark that begins in one of them and ends in another holds in both. */
function inThree(text, start, end, say) {
  // What is not drawn, such as a source, is not looked for either.
  const draw = t => h('span', null, say(t)), all = draw(text), drawn = all.textContent,
    at = placeOfWords(drawn, draw(text.slice(start, end)).textContent, draw(text.slice(0, start)).textContent);
  if (!at) return null;
  const [from, to] = wholly(drawn, at.start, at.end);
  const spot = (i, ends) => {
    const texts = document.createTreeWalker(all, NodeFilter.SHOW_TEXT);
    for (let left = i, node; (node = texts.nextNode()); left -= node.length) if (left < node.length || (ends && left === node.length)) return [node, left];
    return [all, all.childNodes.length];
  };
  const cut = (a, b) => { const range = document.createRange(); range.setStart(...spot(a)); range.setEnd(...spot(b, true)); return range.extractContents(); };
  const goesOn = to + /^\s*/.exec(drawn.slice(to))[0].length, ends = drawn.slice(0, from).trimEnd().length;
  const after = goesOn < drawn.length ? cut(goesOn, drawn.length) : null;
  if (goesOn > to) cut(to, goesOn);
  const words = cut(from, to);
  if (from > ends) cut(ends, from);
  for (let bare; (bare = all.querySelector(':empty:not(br, img, input)')); ) bare.remove(); // a mark the words were taken out of
  return [[...all.childNodes], words, after];
}
/** A stop or a closing quotation mark belongs to the line it ends, not to the next one. */
function wholly(text, start, end) {
  while (/[.,;:!?”’)\]]/.test(text[end] || '')) end++;
  while (/[“‘(]/.test(text[start - 1] || '')) start--;
  return [start, end];
}

/** A leaf of a book with n's words lifted out of it. side: 'l' or 'r'. */
export function leaf(n, side) {
  const p = pageOf(n),
    say = p.say || p.draws || (text => text),
    before = [],
    after = [];
  let count = 0,
    k = p.at - 1;
  for (; k >= 0 && count < 1500 && p.blocks.length; k--) {
    before.unshift(p.blocks[k]);
    count += textOf(p.blocks[k]).length;
  }
  const opensChapter = p.blocks.length > 0 && k < 0;
  count = 0;
  for (k = p.at + 1; k < p.blocks.length && count < 2600; k++) {
    after.push(p.blocks[k]);
    count += textOf(p.blocks[k]).length;
  }

  const normHead = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const chapterNorm = normHead(p.chapter);
  if (
    opensChapter &&
    !p.say &&
    before.length > 0 &&
    (before[0].duplicateTitle || (chapterNorm && before[0].kind === 'h' && normHead(textOf(before[0])) === chapterNorm))
  ) {
    before.shift();
  }
  const showChapterTitle =
    opensChapter &&
    p.chapter &&
    !p.say &&
    !(p.at === 0 && (p.blocks[0]?.duplicateTitle || (p.blocks[0]?.kind === 'h' && chapterNorm && normHead(p.text) === chapterNorm)));

  const [start, end] = wholly(p.text, p.start, p.end),
    [first, lifted, last] = ((p.say || p.draws) && inThree(p.text, p.start, p.end, say)) || [say(p.text.slice(0, start).trimEnd()), say(p.text.slice(start, end)), say(p.text.slice(end).trimStart())];
  const said = p => p.textContent.trim(); // of a draft a paragraph may be a note to yourself, or a source, and nothing else
  const para = b =>
    h('p', { class: 'lf-p' + (b.kind === 'h' ? ' is-head' : '') + (isVerse(textOf(b)) ? ' is-verse' : '') }, say(textOf(b)));
  const words = h('span', null, lifted);
  const text = h(
    'div',
    { class: 'lf-text ' + (p.yours ? 'mk-you' : 'mk-book') },
    showChapterTitle ? h('p', { class: 'lf-title' }, p.chapter) : null,
    before.map(para).filter(said),
    h(
      'p',
      { class: 'lf-p' + (isVerse(p.text) ? ' is-verse' : '') },
      first,
      h('span', { class: 'lf-words' }, words),
      last,
    ),
    after.map(para).filter(said),
  );
  const view = h('div', { class: 'lf-view' }, text);
  const el = h(
    'article',
    { class: 'leaf ' + side + (p.yours ? ' own' : ''), style: { '--cloth': p.cloth || null } },
    h(
      p.href ? 'a' : 'div',
      { class: 'lf-head', href: p.href },
      h('span', { class: 'lf-book' }, p.name),
      h('span', { class: 'lf-chapter' }, p.chapter),
    ),
    view,
  );
  return Object.assign(el, { words, text, view });
}
/** A leaf that lies by itself in the middle of a page. One of a draft has the way to its words at its foot. */
export function midLeaf(n) {
  const el = leaf(n, 'l'), head = el.querySelector('a.lf-head');
  el.classList.add('mid');
  if (/^#studio\//.test(head?.getAttribute('href') || '')) el.append(h('a', { class: 'mbt lf-to', href: head.getAttribute('href') }, 'Open in the Studio'));
  return el;
}

/** The lines of an element's text alone: an element in it would count as one tall line. */
function linesOf(el) {
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), lines = [];
  while (texts.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    lines.push(...range.getClientRects());
  }
  return lines;
}
/** Where a thread from the page to its right meets what an agent said, level with y as far as it can, between top and foot:
    the edge of its patch, or where a theme draws none, the end of the line that reaches furthest. */
export function endOf(say, y, top, foot) {
  const s = rect(say), high = Math.max(s.top, top), low = Math.min(s.bottom, foot);
  const patch = [null, '::before', '::after'].some(part => {
    const drawn = getComputedStyle(say, part);
    return (!part || parseFloat(drawn.width) > s.width * 0.8) && !/^transparent$|, 0\)$/.test(drawn.backgroundColor);
  });
  const lines = patch ? [] : linesOf(say).filter(l => l.width && l.top > high - 2 && l.bottom < low + 2);
  if (!lines.length) return [s.right, Math.max(high + 12, Math.min(y, low - 12))];
  const furthest = Math.max(...lines.map(l => l.right)), off = l => Math.abs(l.top + l.height / 2 - y);
  const line = lines.filter(l => furthest - l.right < 14).reduce((x, l) => (off(l) < off(x) ? l : x));
  return [furthest + 9, line.top + line.height / 2];
}

/** Settles leaves now, and again when their room or a typeface changes, for as long as el is on the page. */
export function keepSettled(el, settle) {
  const again = () => {
    if (el.isConnected) return settle();
    document.fonts.removeEventListener('loadingdone', again);
    room.disconnect();
  };
  const room = new ResizeObserver(again);
  document.fonts.addEventListener('loadingdone', again);
  settle();
  room.observe(el);
}

/** Sets the leaf so its words stand at the given height, or up to half a line from it: a page that goes on from the one
    before begins with a whole line, at the same height as the page beside it, and shows whole lines only. Many words are set
    smaller, lines and all, down to a part of their size, so that every one is there to read; a page of them scrolls. */
export function settleLeaf(el, height = HEIGHT, least = 0.6) {
  const { view, text, words } = el;
  const box = words.parentElement;
  box.style.fontSize = '';
  if (least < 1) {
    const whole = parseFloat(getComputedStyle(box).fontSize);
    for (let size = whole; words.offsetHeight > view.clientHeight && size > whole * least;) box.style.fontSize = `${(size *= 0.94)}px`;
  }
  text.style.transform = 'none';
  view.style.clipPath = 'none';
  const was = view.classList.contains('long'),
    long = least < 1 && words.offsetHeight > view.clientHeight;
  view.classList.toggle('long', long);
  view.removeAttribute('tabindex');
  if (long) {
    view.tabIndex = 0;
    if (!was) view.scrollTop = rect(words).top - rect(view).top - FADE;
    return;
  }
  view.scrollTop = 0;
  const v = rect(view),
    w = rect(words);
  // On a small leaf the first of the words comes before their middle: they are never cut at the top.
  const y = Math.max(0, view.clientHeight * height - w.height / 2) - (w.top - v.top);
  text.style.transform = `translateY(${y}px)`;
  const lines = [],
    line = parseFloat(getComputedStyle(text).lineHeight) || 0,
    edge = line * 4;
  for (const p of text.children) {
    const r = rect(p);
    if (r.bottom < v.top - edge || r.top > v.bottom + edge || (r.top > v.top + edge && r.bottom < v.bottom - edge)) continue;
    // The lines of its text alone: an element in it would count as one tall line. Each with the air it is set in, as the
    // letters of some typefaces reach out of what the typeface says is theirs.
    const texts = document.createTreeWalker(p, NodeFilter.SHOW_TEXT),
      high = parseFloat(getComputedStyle(p).lineHeight) || 0;
    while (texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      const own = words.contains(texts.currentNode); // the words are set close
      for (const { top, bottom } of range.getClientRects()) {
        const air = own ? 0 : Math.max(0, (high - bottom + top) / 2);
        lines.push({ top: top - air - v.top, bottom: bottom + air - v.top, over: own ? 3 : 0 });
      }
    }
  }
  let by = 0;
  if (rect(text).top < v.top - 1) {
    const cut = lines.filter(l => l.top < -0.5 && l.bottom > 0.5).map(l => -l.top), // the line at the edge, if there is one
      down = cut.length ? Math.max(...cut) : Infinity,
      up = Math.min(...lines.filter(l => l.top >= -0.5).map(l => l.top));
    if (down < up && down <= v.bottom - rect(words).bottom) by = down;
    else if (up < line * 2 && up <= rect(words).top - v.top + 1) by = -up;
  }
  by = Math.round(y + by) - y; // letters stand on whole pixels
  text.style.transform = `translateY(${y + by}px)`;
  let top = 0,
    foot = v.height;
  for (const l of lines) {
    if (l.top + by < -1 && l.bottom + by > 1) top = Math.max(top, l.bottom + by);
    if (l.bottom + by > v.height + 1 && l.top + by < v.height) foot = Math.min(foot, l.top + by - l.over); // its tallest letters stand a little above it
  }
  view.style.clipPath = `inset(${top}px -20px ${v.height - foot}px -20px)`;
}

/** A dotted thread with its knot at x1, y1. Coordinates are the window's. With an edge it does not go straight there: it
    runs out level to that edge, down or up along it, and in again, so it crosses no line of the text. out: the edge of the
    page it leaves; as far as that it runs level, so that behind short words too it crosses none. */
export function thread(canvas, x1, y1, x2, y2, side, edge = null, out = null) {
  const box = canvas.parentElement,
    o = rect(box),
    top = o.top - box.scrollTop;
  const [ax, ay, bx, by] = [x1 - o.left, y1 - top, x2 - o.left, y2 - top],
    from = out == null ? ax : out - o.left,
    m = edge == null ? (from + bx) / 2 : edge - o.left;
  let d = `M${ax},${ay} H${from} C${m},${ay} ${m},${by} ${bx},${by}`;
  if (edge != null) {
    const out = Math.sign(m - ax),
      back = Math.sign(bx - m),
      down = Math.sign(by - ay),
      r = Math.min(22, Math.abs(by - ay) / 2, Math.abs(m - ax));
    d = `M${ax},${ay} H${m - out * r} Q${m},${ay} ${m},${ay + down * r}`;
    d += back ? ` V${by - down * r} Q${m},${by} ${m + back * Math.min(r, Math.abs(bx - m))},${by} H${bx}` : ` V${by}`;
  }
  const g = svg('g', { class: side });
  g.append(svg('path', { d }), svg('circle', { cx: ax, cy: ay, r: 3.4 }));
  canvas.append(g);
}
export const threads = () => svg('svg', { class: 'threads', 'aria-hidden': 'true' });

/* d: { title, agent, thesis, strength, status, nodes: [left, right], wrongIf? }. Without an agent nobody claims anything: the title stands there alone.
   talk: what you and the agents have said about it since. It scrolls in its place, so that the thought above it and what
   you can do below it stay in sight. below: what stands under that (the buttons).
   arriving: it is being handed over for the first time. Call settle() once it is in the page. */
export function join(d, { talk = null, below = [], arriving = false } = {}) {
  const left = leaf(d.nodes[0], 'l'),
    right = leaf(d.nodes[1], 'r');
  const set = d.agent ? curly : (x) => x;   // what an agent wrote; your own words stay as they are
  const title = d.title ? h('h1', { class: 'th-title' }, set(d.title)) : null,
    say = d.agent ? h('div', { class: 'th-say mk-agent mk-inferred', 'data-agent': d.agent }, h('p', null, set(d.thesis))) : title || [below].flat()[0];
  const doubt = d.wrongIf ? h('p', { class: 'th-doubt', hidden: true }, set(d.wrongIf)) : null;
  const sure =
    d.strength == null
      ? null
      : h(
          doubt ? 'button' : 'span',
          {
            class: 'th-sure',
            type: doubt ? 'button' : null,
            'aria-expanded': doubt ? 'false' : null,
            title: doubt ? 'What would make it wrong' : null,
            onclick: doubt
              ? () => {
                  doubt.hidden = !doubt.hidden;
                  sure.setAttribute('aria-expanded', String(!doubt.hidden));
                  settle();
                }
              : null,
          },
          sureWord(d.strength),
        );
  const spoken =
    talk && h('div', { class: 'th-talk', 'data-held': `${d.id} ${talk.length}`, role: 'group', 'aria-label': 'What was said about it', onscroll: () => faded() }, talk);
  const middle = h(
    'div',
    { class: 'thought', onscroll: () => settle() },
    title,
    d.agent && say,
    d.agent && h('div', { class: 'th-by' }, h('span', { class: 'mk-name', 'data-agent': d.agent }, agentName(d.agent)), sure),
    doubt,
    spoken,
    below,
  );
  let opened = false;
  /** Where more of it lies above or below, its edge is soft. */
  const faded = () => {
    spoken.toggleAttribute('data-above', spoken.scrollTop > 1);
    spoken.toggleAttribute('data-below', spoken.scrollTop + spoken.clientHeight < spoken.scrollHeight - 1);
  };
  /** The room there is: what was said gives way first, and only when little of it would be left, all of it scrolls. */
  const fit = () => {
    if (spoken) {
      spoken.style.setProperty('--all', '0px');
      spoken.style.setProperty('--all', spoken.scrollHeight + 'px');
      const long = spoken.scrollHeight > spoken.clientHeight + 1,
        last = spoken.querySelector('.th-answer:last-child');
      if (long) spoken.tabIndex = 0;
      else spoken.removeAttribute('tabindex');
      if (long && last && !opened && !recall(spoken)) spoken.scrollTop += rect(last).top - rect(spoken).top - 12; // the newest answer, from its first word
      opened = true;
      faded();
    }
    middle.toggleAttribute('data-tall', middle.scrollHeight > middle.clientHeight + 1);
  };
  const canvas = threads();
  const el = h('section', { class: 'join', 'data-agent': d.agent, 'data-status': d.status || 'new' }, left, middle, right, canvas);

  /* Both phrases stand level, and the thought stands between them. */
  function settle() {
    if (!el.isConnected || el.classList.contains('arriving') || el.classList.contains('waiting')) return; // the words are still rising: measured again when they have
    rect(el); // asks for the typefaces it is set in
    if (arriving && document.fonts.status === 'loading') {
      // It arrives in its own typeface, or in what there is after a second.
      el.classList.add('waiting');
      Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1000))]).then(() => {
        el.classList.remove('waiting');
        settle();
      });
      return;
    }
    settleLeaf(left);
    settleLeaf(right);
    const all = rect(el),
      level = rect(left.view).top + left.view.clientHeight * HEIGHT;
    middle.style.transform = 'none';
    fit();
    const s = rect(say),
      m = rect(middle);
    const shift = Math.max(all.top - m.top + 10, Math.min(level - (s.top + s.height / 2), all.bottom - m.bottom - 10));
    middle.style.transform = `translateY(${shift}px)`;
    // In a narrow window the leaves lie above and below the thought. A title nobody claims stands over both of them there.
    const narrow = rect(left).bottom <= rect(right).top,
      b = rect((narrow && !d.agent && [below].flat()[0]?.firstElementChild) || say),
      within = y => Math.max(b.top + 16, Math.min(y, b.bottom - 16));
    canvas.replaceChildren();
    canvas.setAttribute('width', all.width);
    canvas.setAttribute('height', all.height);
    const nearest = ({ words, view }, onLeft) => {
      // the end of the line that reaches furthest towards the thought, of those in sight
      const every = [...words.getClientRects()],
        seen = every.filter(l => l.bottom < rect(view).bottom + 2),
        lines = seen.length ? seen : every,
        edge = onLeft ? Math.max(...lines.map(l => l.right)) : Math.min(...lines.map(l => l.left));
      return lines
        .filter(l => Math.abs((onLeft ? l.right : l.left) - edge) < 14)
        .reduce((x, l) => (Math.abs(l.top + l.height / 2 - level) < Math.abs(x.top + x.height / 2 - level) ? l : x));
    };
    const a = nearest(left, true),
      z = nearest(right, false),
      ya = a.top + a.height / 2,
      yz = z.top + z.height / 2;
    if (narrow) {
      // The threads go round by the margins.
      const l = rect(left);
      thread(canvas, a.right + 9, ya, b.right + 4, (b.top + b.bottom) / 2, 'l', (l.right + all.right) / 2 + 2);
      thread(canvas, z.left - 9, yz, b.left - 4, (b.top + b.bottom) / 2, 'r', (l.left + all.left) / 2 - 2);
    } else {
      thread(canvas, a.right + 9, ya, b.left, within(ya), 'l');
      thread(canvas, z.left - 9, yz, b.right, within(yz), 'r');
    }
    if (arriving && matchMedia('(prefers-reduced-motion: reduce)').matches) arriving = false;
    if (arriving) {
      arriving = false;
      el.classList.add('arriving');
      setTimeout(() => {
        el.classList.remove('arriving');
        settle();
      }, 1500);
    }
  }
  return Object.assign(el, { settle });
}
