/* The join: two open leaves and the thought between them. Discoveries, the reason behind a link in the graph,
   and two agents who disagree are all drawn with it. docs/design/mind.md says why it looks as it does. */
import { A, agentName } from '../archive.js';
import { called } from '../byline.js';
import { h } from '../dom.js';
import { hrefFor } from '../router.js';
import { isNote, noteAsPage, noteWords, readNotes } from './note-leaf.js';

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
  const chapters = [...new Set(nodes.map(n => String(n.ref || '').split(':')[0]))].filter(id => id.startsWith('t-'));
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
  const [id] = String(ref || '').split(':'),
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
  const [textId] = String(n.ref || '').split(':');
  const chapter = A.get(textId);
  // A chapter of your own has its paragraphs as plain text.
  const blocks =
    (chapter && chapter.manuscriptId
      ? (chapter.text || []).map((text, i) => ({ id: textId + ':' + (i + 1), text }))
      : chapter && chapter.blocks) || [];
  const work = wholeOf(n.ref);
  let at = blocks.findIndex(b => b.id === n.ref);
  if (at < 0 && n.quote) at = blocks.findIndex(b => textOf(b).includes(n.quote)); // only the chapter is known, and the words
  const own = at < 0 ? '' : textOf(blocks[at]);
  let start = n.start,
    end = n.end;
  if (own && own.slice(start, end) !== n.quote) {
    start = own.indexOf(n.quote);
    end = start + n.quote.length;
  }
  const found = own && start >= 0 && end > start;
  const name = (work && called(work)) || n.title || '';
  return {
    name,
    chapter: chapter && chapter.title !== name ? chapter.title || '' : '',
    cloth: work && work.spineColor,
    href: chapter ? hrefFor(at < 0 ? textId : n.ref) || '#reader/' + textId : null,
    text: found ? own : n.quote,
    start: found ? start : 0,
    end: found ? end : n.quote.length,
    blocks: found ? blocks : [],
    at,
    yours: !!(n.yours || (chapter && chapter.manuscriptId)),
    draws: chapter && chapter.manuscriptId ? noteWords : null, // its marks are drawn, not shown
  };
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

  // A stop or a closing quotation mark belongs to the line it ends, not to the next one.
  let { start, end } = p;
  while (/[.,;:!?”’)\]]/.test(p.text[end] || '')) end++;
  while (/[“‘(]/.test(p.text[start - 1] || '')) start--;

  const para = b =>
    h('p', { class: 'lf-p' + (b.kind === 'h' ? ' is-head' : '') + (isVerse(textOf(b)) ? ' is-verse' : '') }, say(textOf(b)));
  const words = h('span', null, say(p.text.slice(start, end)));
  const text = h(
    'div',
    { class: 'lf-text ' + (p.yours ? 'mk-you' : 'mk-book') },
    showChapterTitle ? h('p', { class: 'lf-title' }, p.chapter) : null,
    before.map(para),
    h(
      'p',
      { class: 'lf-p' + (isVerse(p.text) ? ' is-verse' : '') },
      say(p.text.slice(0, start).trimEnd()),
      h('span', { class: 'lf-words' }, words),
      say(p.text.slice(end).trimStart()),
    ),
    after.map(para),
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

/** Sets the leaf so its words stand at the given height, and shows whole lines only. Many words are set smaller, lines and
    all, down to a part of their size, so that every one is there to read; a page of them scrolls. at: where in the leaf's
    view their first line begins, instead of the height. */
export function settleLeaf(el, height = HEIGHT, least = 0.6, at = null) {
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
  text.style.transform = `translateY(${Math.round((at ?? Math.max(0, view.clientHeight * height - w.height / 2)) - (w.top - v.top))}px)`;
  let top = v.top,
    foot = v.bottom;
  for (const p of text.children) {
    const r = rect(p);
    if (r.bottom < v.top - 2 || r.top > v.bottom + 2 || (r.top > v.top + 60 && r.bottom < v.bottom - 60)) continue;
    // The lines of its text alone: an element in it would count as one tall line.
    const texts = document.createTreeWalker(p, NodeFilter.SHOW_TEXT),
      lines = [];
    while (texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      lines.push(...range.getClientRects());
    }
    for (const l of lines) {
      if (l.top < v.top - 1 && l.bottom > v.top) top = Math.max(top, l.bottom + 4);
      if (l.bottom > v.bottom + 1 && l.top < v.bottom) foot = Math.min(foot, l.top - 3); // its tallest letters stand a little above it
    }
  }
  view.style.clipPath = `inset(${top - v.top}px -20px ${v.bottom - foot}px -20px)`;
}

/** Sets two leaves that lie beside each other: their words begin on one line, and a leaf with little on it is no longer
    than what stands there. Two such leaves are of one length. */
const AIR = 26;
/** Where the first line of some words stands, whatever their typeface. */
function baseOf(words) {
  const mark = h('i', { style: { display: 'inline-block' } });
  words.prepend(mark);
  const y = rect(mark).bottom;
  mark.remove();
  return y;
}
function settleTwo(both) {
  for (const l of both) Object.assign(l.style, { height: '', marginTop: '', alignSelf: '' });
  for (const l of both) settleLeaf(l);
  const [a, b] = both.map(rect);
  if (a.bottom <= b.top || both.some(l => l.view.classList.contains('long'))) return;
  const its = both.map(l => {
    const box = rect(l),
      v = rect(l.view),
      t = rect(l.text),
      base = baseOf(l.words),
      over = v.top - box.top + AIR + base - t.top, // from the leaf's edge to its first line
      under = t.bottom - base + AIR + box.bottom - v.bottom;
    return { l, room: box.height, head: v.top - box.top + base - rect(l.words).top, y: base - box.top, over, under, short: over + under <= box.height };
  });
  const room = its[0].room,
    short = its.filter(x => x.short),
    over = Math.max(0, ...short.map(x => x.over)),
    under = Math.max(0, ...short.map(x => x.under)),
    y = short.length === 2 ? Math.max(0, room - over - under) * HEIGHT + over : Math.max(over, Math.min(...its.map(x => x.y)));
  for (const x of its) {
    const cut = x.short && y + under <= room,
      top = cut ? y - over : 0;
    if (cut) Object.assign(x.l.style, { height: `${over + under}px`, marginTop: `${parseFloat(getComputedStyle(x.l).marginTop) + top}px`, alignSelf: 'start' });
    settleLeaf(x.l, HEIGHT, 0.6, y - top - x.head);
  }
}

/** A dotted thread with its knot at x1, y1. Coordinates are the window's. With an edge it does not go straight there: it
    runs out level to that edge, down or up along it, and in again, so it crosses no line of the text. */
export function thread(canvas, x1, y1, x2, y2, side, edge = null) {
  const box = canvas.parentElement,
    o = rect(box),
    top = o.top - box.scrollTop;
  const [ax, ay, bx, by] = [x1 - o.left, y1 - top, x2 - o.left, y2 - top],
    m = edge == null ? (ax + bx) / 2 : edge - o.left;
  let d = `M${ax},${ay} C${m},${ay} ${m},${by} ${bx},${by}`;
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
  const title = d.title ? h('h1', { class: 'th-title' }, d.title) : null,
    say = d.agent ? h('div', { class: 'th-say mk-agent mk-inferred', 'data-agent': d.agent }, h('p', null, d.thesis)) : title || [below].flat()[0];
  const doubt = d.wrongIf ? h('p', { class: 'th-doubt', hidden: true }, d.wrongIf) : null;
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
    talk && h('div', { class: 'th-talk', role: 'group', 'aria-label': 'What was said about it', onscroll: () => faded() }, talk);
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
      if (long && last && !opened) spoken.scrollTop += rect(last).top - rect(spoken).top - 12; // the newest answer, from its first word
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
    settleTwo([left, right]);
    const all = rect(el),
      lines = [left, right].map(l => rect(l.words)),
      level = Math.min(lines[0].top + lines[0].height / 2, lines[1].top + lines[1].height / 2);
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
    const nearest = ({ words, view }, onLeft, level) => {
      // the end of the line that reaches furthest towards the thought, of those in sight
      const every = [...words.getClientRects()],
        seen = every.filter(l => l.bottom < rect(view).bottom + 2),
        lines = seen.length ? seen : every,
        edge = onLeft ? Math.max(...lines.map(l => l.right)) : Math.min(...lines.map(l => l.left));
      return lines
        .filter(l => Math.abs((onLeft ? l.right : l.left) - edge) < 14)
        .reduce((x, l) => (Math.abs(l.top + l.height / 2 - level) < Math.abs(x.top + x.height / 2 - level) ? l : x));
    };
    const a = nearest(left, true, level),
      ya = a.top + a.height / 2,
      z = nearest(right, false, ya), // from the same line, where there is one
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
