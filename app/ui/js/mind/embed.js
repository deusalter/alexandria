/* Obsidian embeds (![[Note]], ![[Note#Heading]], ![[Note#^block]], ![[image|WxH]], ![[file.pdf#page=N]]).
   Transcluded notes are read-only and never rewrite their source file. */
import { on } from '../bus.js';
import { h, orWords } from '../dom.js';
import { dayAt, longDate, plain as asDay, toDay, wordsOf } from './daybook.js';
import { ask, called, isNote, ofNotes, stem, toNote } from './folders.js';
import { FILM, player, SOUND, tableOf, VALUES } from './media.js';
import { blocksOf, CALL, draw, fenceIn, headOf, linksByName, shuts } from './markdown.js';

const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const PDF = /\.pdf$/i;
const CANVAS = /\.canvas$/i;
const BASE = /\.base$/i;
const DRAWN = /\.excalidraw$/i;
const MAX_DEPTH = 4;
const SIZE_RE = /^(\d+)(?:x(\d+))?$/i;
const PDF_PLACE_RE = /^(?:page|height)=\d+(?:&\w+=[^&]*)*$/i;
const ITEM_RE = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;

const noteCache = new Map(); // resolvedPath -> Promise<note>
/** What is shown of another note is read again, on the page too. (canvas.js: its cards that are notes) */
function again() {
  noteCache.clear();
  for (const el of document.querySelectorAll('.md-embed, .cv-node')) el.again?.();
}
on('notes:changed', again);
on('archive:changed', again);
on('elsewhere', ({ changes }) => (!changes || changes.some(ofNotes)) && again());

/* A file that a note shows and nobody knows yet: its place is kept, and it is asked for again when files have come. */
let due = null,
  asking = false,
  more = false; // others came while it was being asked
/** now: whether it is asked for at once, or only when something has come. */
export function awaits(el, target, from, found, now = true) {
  el.dataset.awaits = target;
  el.seek = sync =>
    ask('/api/notes/resolve', { target, from: from || '', ...(sync ? { sync: 1 } : {}) })
      .then(x => x?.resolvedPath && el.parentNode && el.replaceWith(found(x)))
      .catch(() => {}); // its name stays
  if (now) queueMicrotask(() => el.parentNode && el.seek()); // what was only drawn to be compared has no place
  return el;
}
async function seek() {
  more = true;
  if (asking) return;
  asking = true;
  while (more) {
    more = false;
    const [first, ...rest] = [...document.querySelectorAll('[data-awaits]')].filter(el => el.seek);
    await first?.seek(true); // the change is told of before the list of notes has it: this brings the list up to date for all of them
    await Promise.all(rest.map(el => el.seek()));
  }
  asking = false;
}
on('elsewhere', ({ changes }) => {
  if (changes && !changes.some(c => ofNotes(c) && c.action !== 'removed')) return;
  clearTimeout(due);
  due = setTimeout(seek, 300); // many files may come at once
});

// A picture you changed in another program is shown as it is now, wherever it stands.
on('elsewhere', ({ changes }) => {
  for (const c of changes || []) {
    if (c.kind !== 'note-file' || !PICTURE.test(c.relPath)) continue;
    const from = rawUrl(c.relPath);
    window.__alexandriaLoadImage(null, from, true);
    if (c.action === 'removed') continue; // it is not shown anew; where it stands it stays, until its page is drawn again
    for (const img of document.images) if (img.dataset.from === from) window.__alexandriaLoadImage(img, from);
  }
});

function fetchEmbeddedNote(path) {
  if (!noteCache.has(path)) {
    const p = ask('/api/notes/file', { path })
      .then(res => res?.note || null)
      .catch(() => {
        noteCache.delete(path);
        return null;
      });
    noteCache.set(path, p);
  }
  return noteCache.get(path);
}

const rawUrl = p => '/api/notes/raw?path=' + encodeURIComponent(p);

function normalizeHeading(s) {
  return String(s || '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Obsidian leaves the # of a heading's own name out of a link to it: "C#" is linked as "C", "Issue #4" as "Issue 4". */
const withoutHash = s => normalizeHeading(String(s || '').replace(/#/g, ' '));

/** The headings of a text, each with the names it stands under. above: those over the callout or quotation the text is from. */
function headsOf(src, blocks, above = []) {
  const heads = [];
  const over = above.map(name => ({ startLevel: 0, name }));
  blocks.forEach((b, i) => {
    if (b.kind !== 'head') return;
    const { level, words } = headOf(b, src),
      head = { startIdx: i, startLevel: level, name: words };
    while (over.length && over.at(-1).startLevel >= head.startLevel) over.pop();
    head.path = [...over.map(x => x.name), head.name];
    over.push(head);
    heads.push(head);
  });
  return heads;
}

/** The heading that a path means (`Section` or `Parent#Child`). Headings in between can be left out, and a # may be part of a name. */
function headingAt(heads, query) {
  const all = String(query || '').split('#'),
    parts = all.filter(p => normalizeHeading(p));
  if (!parts.length) return null;
  // Two # together, or one at the end, stand first of all for a name that ends in one: C#.
  const ends = all.reduce((to, p) => (normalizeHeading(p) ? [...to, p] : to.length ? [...to.slice(0, -1), to.at(-1) + '#'] : to), []);

  const same = (a, b) => normalizeHeading(a) === normalizeHeading(b);
  const alike = (a, b) => withoutHash(a) === withoutHash(b);
  // The last name takes the last part, or several when it has a # itself; what is left is for the names above it.
  const leads = (eq, parts) => {
    const to = (path, rest) => rest.some((_, k) => eq(path.at(-1), rest.slice(k).join('#')) && (!k || path.some((_, i) => i && to(path.slice(0, i), rest.slice(0, k)))));
    return head => to(head.path, parts);
  };
  return heads.find(head => same(head.name, query)) || heads.find(leads(same, ends)) || heads.find(leads(same, parts)) || heads.find(leads(alike, parts)) || null;
}

/** What stands in a quotation or a callout, without its marks and its title. */
const quoted = raw =>
  raw
    .split(/\r?\n/)
    .map(l => l.replace(/^ {0,3}> ?/, ''))
    .join('\n')
    .replace(CALL, '');

/** The names over a block. */
const over = (heads, i, above) => heads.filter(x => x.startIdx < i).at(-1)?.path || above;

/** Extract the slice of Markdown belonging to a heading path. */
export function extractHeadingSlice(src, headingQuery, above = []) {
  const blocks = blocksOf(src),
    heads = headsOf(src, blocks, above);
  const found = headingAt(heads, headingQuery);
  if (!found) {
    for (const [i, b] of blocks.entries()) {
      const inner = b.kind === 'quote' ? extractHeadingSlice(quoted(src.slice(b.start, b.end)), headingQuery, over(heads, i, above)) : null;
      if (inner !== null) return inner;
    }
    return null;
  }
  const { startIdx, startLevel } = found;

  let endIdx = blocks.length;
  for (let i = startIdx + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === 'head' && headOf(b, src).level <= startLevel) {
      endIdx = i;
      break;
    }
  }

  // Skip the matched heading itself since `.md-embed-from` already carries the heading label
  const bodyBlocks = blocks.slice(startIdx + 1, endIdx);
  if (!bodyBlocks.length) return '';
  return src.slice(bodyBlocks[0].start, bodyBlocks.at(-1).end);
}

/** What tells a line that ends with `^id`, and one that is nothing else. */
function idMarks(blockId) {
  const target = String(blockId || '').replace(/^\^/, '').trim();
  if (!target) return null;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { tailRe: new RegExp(`(?:^|[ \\t])\\^${escaped}[ \\t]*$`), standaloneRe: new RegExp(`^[ \\t]*\\^${escaped}[ \\t]*$`) };
}

/** Which of these lines begin an item of the list, and not a line of code in one. */
function itemLines(lines) {
  let shut = -1;
  return lines.map((l, i) => {
    if (i <= shut) return false;
    const fence = fenceIn(l);
    if (fence) shut = lines.findIndex((x, k) => k > i && shuts(x, fence));
    return ITEM_RE.test(l);
  });
}
/** The items of a drawn list, without those of a list in a quotation in it. */
const itemsOf = list => [...list.querySelectorAll('li')].filter(x => !list.contains(x.closest('blockquote, .md-embed')));

/** Where the words of a drawn quotation or callout stand. */
const roomOf = el => el.querySelector(':scope > .md-call-body') || el;

/** The drawn heading of a path, the text itself before its callouts and quotations: as extractHeadingSlice looks for it. */
function headingIn(el, src, at, above = []) {
  const blocks = blocksOf(src),
    heads = headsOf(src, blocks, above),
    found = headingAt(heads, at);
  if (found) return el.children[found.startIdx];
  for (const [i, b] of blocks.entries()) {
    const inner = b.kind === 'quote' && el.children[i] ? headingIn(roomOf(el.children[i]), quoted(src.slice(b.start, b.end)), at, over(heads, i, above)) : null;
    if (inner) return inner;
  }
  return null;
}

/** Where `Section`, `Parent#Child` or `^id` stands in a note that is drawn: its heading, its block, or the item of a list. */
export function placeIn(el, src, at) {
  const blocks = blocksOf(src);
  if (!at.startsWith('^')) {
    const found = headingIn(el, src, at);
    if (found) return found;
    const drawn = [...el.querySelectorAll('[id^="h-"]')].filter(x => !x.closest('.md-embed')); // one in a list
    return drawn.find(x => normalizeHeading(x.textContent) === normalizeHeading(at)) || drawn.find(x => withoutHash(x.textContent) === withoutHash(at.split('#').pop() || at)) || null;
  }
  const marks = idMarks(at);
  for (let i = 0; marks && i < blocks.length; i++) {
    const lines = src.slice(blocks[i].start, blocks[i].end).split(/\r?\n/),
      k = lines.findIndex(l => marks.tailRe.test(l));
    if (k < 0) continue;
    if (blocks[i].kind === 'list') return itemsOf(el.children[i])[itemLines(lines.slice(0, k + 1)).filter(Boolean).length - 1] || el.children[i];
    if (blocks[i].kind === 'quote') {
      // one callout in another: the inner one is meant, also when the mark stands on a line of its own after it
      const inner = quoted(src.slice(blocks[i].start, blocks[i].end)),
        within = blocksOf(inner),
        said = b => (b ? inner.slice(b.start, b.end) : '');
      if (within.some((b, j) => b.kind === 'quote' && (said(b).split('\n').some(l => marks.tailRe.test(l)) || marks.standaloneRe.test(said(within[j + 1]))))) return placeIn(roomOf(el.children[i]), inner, at);
    }
    return el.children[lines.length === 1 && i && marks.standaloneRe.test(lines[0]) ? i - 1 : i];
  }
  return null;
}

/** Extract the exact block (or single list item) carrying Obsidian block ID `^id`. */
export function extractBlockSlice(src, blockId) {
  const marks = idMarks(blockId);
  if (!marks) return null;
  const { tailRe, standaloneRe } = marks;

  const blocks = blocksOf(src);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const chunk = src.slice(b.start, b.end);
    const lines = chunk.split(/\r?\n/);

    // Standalone `^id` paragraph immediately after a block (e.g. table/callout/code) refers to that preceding block
    if (lines.length === 1 && standaloneRe.test(lines[0]) && i > 0) {
      return src.slice(blocks[i - 1].start, blocks[i - 1].end);
    }

    if (b.kind === 'list') {
      const idx = lines.findIndex(l => tailRe.test(l));
      if (idx >= 0) {
        const baseIndent = (lines[idx].match(/^(\s*)/)?.[1] || '').replaceAll('\t', '    ').length;
        const picked = [lines[idx]];
        let code = fenceIn(lines[idx]);
        if (code && !lines.slice(idx + 1).some(l => shuts(l, code))) code = null;
        for (let k = idx + 1; k < lines.length; k++) {
          // Code in it goes on to its end, however far its lines are set in.
          if (code) {
            if (shuts(lines[k], code)) code = null;
            picked.push(lines[k]);
            continue;
          }
          // An empty line belongs to it when what comes after it does.
          const next = lines.slice(k).find(l => l.trim()) || '',
            ind = (next.match(/^(\s*)/)?.[1] || '').replaceAll('\t', '    ').length;
          if (ind <= baseIndent) break;
          picked.push(lines[k]);
          const fence = fenceIn(lines[k]);
          if (fence && lines.slice(k + 1).some(l => shuts(l, fence))) code = fence;
        }
        return picked.join('\n');
      }
    } else if (lines.some(l => tailRe.test(l))) {
      return chunk;
    }
  }
  return null;
}

/** Parse `Target#Subpath|AliasOrSize` into structured parts. */
export function parseEmbedTarget(rawTarget, explicitAlt) {
  const pipeIdx = String(rawTarget || '').indexOf('|');
  const targetPart = (pipeIdx >= 0 ? rawTarget.slice(0, pipeIdx) : String(rawTarget || '')).trim();
  const pipeSuffix = pipeIdx >= 0 ? rawTarget.slice(pipeIdx + 1).trim() : '';

  const hashIdx = targetPart.indexOf('#');
  const filePart = (hashIdx >= 0 ? targetPart.slice(0, hashIdx) : targetPart).trim();
  const subpath = hashIdx >= 0 ? targetPart.slice(hashIdx + 1).trim() : '';

  // The size is the last of what stands after a line, or all there is: `harbour|140`, `140x60`.
  const said = String(explicitAlt || pipeSuffix).split('|'),
    sizeMatch = SIZE_RE.exec(said.at(-1).trim());
  if (sizeMatch) said.pop();
  const width = sizeMatch ? parseInt(sizeMatch[1], 10) : null;
  const height = sizeMatch && sizeMatch[2] ? parseInt(sizeMatch[2], 10) : null;
  const alt = said.join('|').trim();

  let heading = '';
  let blockId = '';
  let pdfPage = null,
    pdfHeight = null;
  if (subpath) {
    if (subpath.startsWith('^')) blockId = subpath.slice(1).trim();
    else {
      const place = PDF_PLACE_RE.test(subpath) ? new URLSearchParams(subpath.toLowerCase()) : null;
      if (place) (pdfPage = parseInt(place.get('page'), 10) || null), (pdfHeight = parseInt(place.get('height'), 10) || null);
      else heading = subpath;
    }
  }

  return { raw: rawTarget, targetPart, filePart, subpath, heading, blockId, pdfPage, pdfHeight, width, height, alt };
}

function makePicture(path, { alt = '', width = null, height = null } = {}) {
  const attrs = { alt };
  if (width) attrs.width = width;
  if (height) attrs.height = height;
  if (width && height) attrs.style = { width: width + 'px', height: height + 'px', objectFit: 'contain', objectPosition: 'left' };
  const img = orWords(h('img', attrs), alt || path.split('/').at(-1));
  window.__alexandriaLoadImage(img, rawUrl(path));
  return img;
}

const pictureOf = (path, size) => h('span', { class: 'md-embed', 'data-kind': 'image' }, makePicture(path, size));

/* A picture in the daybook is asked for when its place comes on the page: years of days are drawn at once. */
let near = null;
/** The picture that is meant, or nothing. `Map #2.png` has its `#` in the name. */
export const pictureIn = ({ targetPart, filePart }) => [targetPart, filePart].map(plain).find(x => PICTURE.test(x));
/** What a day of the daybook shows of another file: a picture itself, anything else as a link. */
export function inDay(target, alt, link) {
  const parsed = parseEmbedTarget(target, alt);
  if (/^[a-z]+:/i.test(parsed.targetPart) || !parsed.filePart) return h('span', null, parsed.alt || parsed.targetPart);
  const file = pictureIn(parsed);
  if (!file) return link(parsed.targetPart, parsed.alt || parsed.targetPart.split('/').pop().replace(/#\^?/, ' › '));
  const el = h('span', { class: 'md-embed', 'data-kind': 'image' }, parsed.alt || parsed.filePart);
  el.come = () =>
    ask('/api/notes/resolve', { target: file.replace(/^(\.\.?\/)+/, '') }).then(
      x => PICTURE.test(x?.resolvedPath || '') && el.replaceChildren(makePicture(x.resolvedPath, parsed)),
      () => {},
    );
  near ||= new IntersectionObserver(seen => {
    for (const x of seen) if (x.isIntersecting) near.unobserve(x.target), x.target.come();
  });
  near.observe(el);
  return el;
}

/** A box in what is only shown here cannot be ticked, and says so. */
export function onlyShown(els) {
  for (const el of els) for (const box of el.querySelectorAll('.md-box')) box.disabled = true;
  return els;
}

const plain = s => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s; // a % that stands for itself
  }
};

/** The links of a note. [[Beds]] and Beds.md#Soil are one note, however the link is written; ./Beds.md is the one in the same folder, and can be another. */
export function linksOf(links) {
  const found = new Map();
  const learn = all => {
    // The words as they are written come last, so that they count more than what a % in them could mean.
    for (const read of [plain, t => t])
      for (const l of all || []) {
        if (l.subpath) found.set(bare(read(`${l.target}#${l.subpath}`)), l);
        if (l.matchedBy !== 'whole') found.set(bare(read(l.target)), l);
      }
  };
  learn(links);
  const find = target => {
    for (const t of [target, plain(target)])
      for (let left = t; ; left = left.slice(0, left.lastIndexOf('#'))) {
        const l = found.get(bare(left)); // a `#` can be part of a name: the longest that is known is the note
        if (l) return l;
        if (!left.includes('#')) break;
      }
  };
  return { learn, find };
}
const bare = t => t.replace(/\.md$/i, '').replace(/\s*#\s*/g, '#').trim();
/** That place, as it stands behind the address of a note. */
export const spotAt = place => (place ? '?at=' + encodeURIComponent(place) : '');
/** What a link says after the name of the note at `path`: a heading or a ^block, or nothing. */
export function placeAfter(target, path) {
  // Signs that Windows does not take are not in the name of a note that came from Obsidian: [[What? #1]] is called What #1 here.
  const name = t => bare(bare(t.replace(/^(?:\.{0,2}\/)+/, '')).replace(/[<>:"|?*]+/g, ' ').replace(/\s+/g, ' ')).normalize('NFC').toLowerCase(), whole = '/' + name(path);
  for (let i = target.length; i > target.indexOf('#') && i > 0; i = target.lastIndexOf('#', i - 1)) if (whole.endsWith('/' + name(target.slice(0, i)))) return target.slice(i + 1);
  return target.split('#').slice(1).join('#');
}

/** Render a block list read-only inside an embed container. */
export function renderReadOnlyMarkdown(src, { basePath, noteData, P, baseCtx, trail, skipLeadingTitle }) {
  const cleanSrc = src.replace(/\r\n/g, '\n');
  let blocks = blocksOf(cleanSrc).filter(b => b.kind !== 'front');
  if (skipLeadingTitle && blocks[0]?.kind === 'head') {
    const { level, words } = headOf(blocks[0], cleanSrc);
    if (level === 1 && normalizeHeading(words) === normalizeHeading(skipLeadingTitle)) {
      blocks = blocks.slice(1);
    }
  }
  if (!blocks.length) return [];

  const known = linksOf(noteData?.outgoingLinks);

  const innerCtx = {
    ...baseCtx,
    readOnly: true,
    links: linksByName(noteData?.content || cleanSrc),
    base: (text, how) => writtenBase(text, basePath, innerCtx, how),
    tick: () => {}, // read-only inside embeds: never rewrite the embedded note from here
    link: (target, shown) => {
      const l = known.find(target);
      const resolvedPath = l?.resolvedPath;
      if (resolvedPath) {
        return h(
          'a',
          {
            class: 'wl',
            href: toNote(resolvedPath) + spotAt(placeAfter(target, resolvedPath)),
          },
          shown,
        );
      }
      return h('a', { class: 'wl new', href: '#', onclick: e => (e.preventDefault(), baseCtx.follow(target, basePath)) }, shown);
    },
    address: (href, kids) => // [near](./Near.md) is meant from the note it is written in
      /^(https?|mailto):/i.test(href) ? baseCtx.address(href, kids) : innerCtx.link(plain(href.replace(/\.md(?=#|$)/i, '')), kids.map(k => k.textContent || k).join('')),
    embed: (raw, alt) =>
      renderEmbed(raw, alt, {
        P,
        currentPath: basePath,
        embedsList: noteData?.embeds || [],
        resolveLocal: known.find,
        baseCtx,
        trail,
      }),
  };

  return onlyShown(blocks.map(b => draw({ ...b, start: 0, end: b.end - b.start }, cleanSrc.slice(b.start, b.end), innerCtx)));
}

/** What a drawing shows and leads to, by the links of its note or by asking. (drawing.js, drawing-page.js) */
export function drawingWays(path, links) {
  const known = linksOf(links);
  return {
    picture: p => makePicture(p),
    find: target => known.find(target)?.resolvedPath || ask('/api/notes/resolve', { target, from: path }).then(x => x?.resolvedPath || null, () => null),
    to: target => {
      if (/^[a-z]+:/i.test(target)) return /^(https?|mailto):/i.test(target) ? { href: target, away: true } : null;
      const found = target[0] === '#' ? path : known.find(target)?.resolvedPath;
      return found ? { href: toNote(found) + spotAt(placeAfter(target, found)) } : null;
    },
  };
}
/** A drawing in a note, as wide as it was made or as you said. */
async function drawingIn(text, path, { subpath, width, height }, links) {
  const { drawing } = await import('./drawing.js'),
    it = drawing(text, { ...drawingWays(path, links), part: subpath });
  if (!it) return h('p', { class: 'md-embed-lost' }, 'This drawing could not be read.');
  if (width) it.el.style.width = `min(100%, ${width}px)`;
  if (width && height) it.el.style.aspectRatio = `${width} / ${height}`;
  return it.el;
}

/** A base written into a note itself, between two fences; or, how: 'dataview' or 'tasks', what the note asks in those words. */
export function writtenBase(text, self, ctx, how = 'base') {
  const wrap = h('div', { class: 'md-embed', 'data-kind': 'shown' });
  (how === 'base' ? import('./base.js') : import('./query.js')).then(m => {
    const el = m[how](text, { self, ctx });
    wrap.append(el);
    wrap.again = el.again;
  });
  return wrap;
}

/** A day of the daybook in a note: ![[2026-12-22]], or a part of it. */
function ofDay(parsed) {
  const day = dayAt(parsed.filePart),
    kind = parsed.blockId ? 'block' : parsed.heading ? 'heading' : 'note',
    body = h('div', { class: 'md-embed-body' }),
    wrap = h(
      'div',
      { class: 'md-embed', 'data-kind': kind },
      h('a', { class: 'md-embed-from wl', href: toDay(day) }, parsed.alt || [longDate(day.date), parsed.heading].filter(Boolean).join(' › ')),
      body,
    );
  let shown = null;
  wrap.again = () => {
    const now = dayAt(parsed.filePart),
      all = now ? wordsOf(now) : '',
      said = (parsed.heading ? extractHeadingSlice(all, parsed.heading) : parsed.blockId ? extractBlockSlice(all, parsed.blockId) : all) || '';
    if (said === shown) return;
    shown = said;
    body.replaceChildren(...onlyShown(blocksOf(said).map(b => draw(b, said, asDay))));
    if (body.querySelector('.md-math:not([data-math-done]), pre[data-lang="mermaid"]:not([data-mermaid-done])'))
      import('./enhance.js').then(m => m.enhance(body)).catch(() => {});
  };
  wrap.again();
  return wrap;
}

/** Build the clean named `.md-embed` DOM element for any Obsidian embed target. */
export function renderEmbed(rawTarget, explicitAlt, { P, currentPath, embedsList, resolveLocal, baseCtx, trail = new Set(), again = false }) {
  const parsed = parseEmbedTarget(rawTarget, explicitAlt);
  const web = s => /^(https?|mailto):/i.test(s);
  if (web(parsed.targetPart)) {
    return h('a', { href: parsed.targetPart, target: '_blank', rel: 'noreferrer noopener' }, parsed.alt || parsed.targetPart);
  }

  // Resolve target path (including self-embeds like ![[#Heading]] or ![[#^block]])
  let resolvedPath = null,
    known = false;
  if (!parsed.filePart && parsed.subpath && currentPath) {
    resolvedPath = currentPath;
  } else {
    const all = embedsList || [],
      match =
        all.find(x => x.raw === '![[' + rawTarget + ']]') ||
        all.find(x => x.matchedBy !== 'whole' && (x.target === parsed.filePart || x.target === parsed.targetPart)) ||
        resolveLocal(parsed.targetPart) ||
        null;
    resolvedPath = match?.resolvedPath || null;
    if (match?.matchedBy === 'whole') Object.assign(parsed, { filePart: parsed.targetPart, subpath: '', heading: null, blockId: null });
    known = !!match;
  }

  if (known && !resolvedPath && dayAt(parsed.filePart)) return ofDay(parsed);
  /* Its name. It may have been written a moment ago, or come later. now: whether that is asked at once. */
  const missing = now => {
    const lost = h(
      'span',
      {
        class: 'md-embed wl new',
        'data-kind': 'missing',
        'data-embed': rawTarget,
        'data-alt': explicitAlt || null,
      },
      parsed.alt || parsed.targetPart,
    );
    const found = x => renderEmbed(rawTarget, explicitAlt, { P, currentPath, resolveLocal: () => x, baseCtx, trail, again: true });
    return parsed.filePart ? awaits(lost, plain(parsed.targetPart), currentPath, found, now) : lost;
  };
  if (!resolvedPath) return missing(true);

  // Image embed
  if (PICTURE.test(resolvedPath)) {
    const el = pictureOf(resolvedPath, parsed);
    // Just after it was taken away it can still be said to be there: that is believed once. One that is there and cannot be drawn stays as it is.
    el.firstChild.addEventListener('error', e => !e.target.src && el.replaceWith(missing(!again)), { once: true });
    return el;
  }

  // PDF embed (reuses existing lazy pdf.js viewer)
  if (PDF.test(resolvedPath)) {
    const title = parsed.alt || (parsed.pdfPage ? `${stem(resolvedPath)} · p.\u00a0${parsed.pdfPage}` : stem(resolvedPath));
    const body = h('div', { class: 'md-embed-body', style: parsed.pdfHeight ? { maxHeight: parsed.pdfHeight + 'px' } : null });
    const wrap = h(
      'div',
      { class: 'md-embed', 'data-kind': 'pdf' },
      h('a', { class: 'md-embed-from wl', href: toNote(resolvedPath) }, title),
      body,
    );
    import('./pdf.js').then(m => m.pages(P, rawUrl(resolvedPath), body, { onlyPage: parsed.pdfPage })).then(
      el => el && wrap.isConnected && body.replaceChildren(el),
      () => body.replaceChildren(h('p', { class: 'md-embed-lost' }, 'This file could not be read.')),
    );
    return wrap;
  }

  // Markdown / text note embed (whole note, heading section, or block ID)
  if (isNote(resolvedPath)) {
    const kind = parsed.blockId ? 'block' : parsed.heading ? 'heading' : 'note';
    const label = parsed.alt || (parsed.heading ? `${stem(resolvedPath)} › ${parsed.heading}` : stem(resolvedPath));
    const href =
      toNote(resolvedPath) +
      (parsed.heading ? '?at=' + encodeURIComponent(parsed.heading) : parsed.blockId ? '?at=' + encodeURIComponent('^' + parsed.blockId) : '');
    const cycleKey = `${resolvedPath.toLowerCase()}#${parsed.subpath.toLowerCase()}`;

    // Guard against circular or overly deep embeds
    if (trail.has(cycleKey) || trail.size >= MAX_DEPTH) {
      return h(
        'div',
        { class: 'md-embed', 'data-kind': kind },
        h('a', { class: 'md-embed-from wl', href }, label),
      );
    }

    const nextTrail = new Set(trail);
    if (currentPath) nextTrail.add(`${currentPath.toLowerCase()}#`);
    nextTrail.add(cycleKey);

    const body = h('div', { class: 'md-embed-body' });
    const wrap = h(
      'div',
      { class: 'md-embed', 'data-kind': kind },
      h('a', { class: 'md-embed-from wl', href }, label),
      body,
    );

    let shown = null;
    const show = targetNote => {
      if (!wrap.isConnected || (shown !== null && targetNote?.content === shown)) return;
      shown = targetNote?.content ?? null;
      wrap.dataset.kind = kind;
      if (!body.isConnected) wrap.append(body);
      if (!targetNote || typeof targetNote.content !== 'string') {
        wrap.dataset.kind = 'missing';
        body.remove();
        return;
      }
      if (targetNote.frontMatter?.['excalidraw-plugin']) return void drawn(targetNote.content, targetNote.outgoingLinks);
      let slice = targetNote.content;
      if (parsed.heading) {
        slice = extractHeadingSlice(targetNote.content, parsed.heading);
      } else if (parsed.blockId) {
        slice = extractBlockSlice(targetNote.content, parsed.blockId);
      }
      if (slice == null) {
        wrap.dataset.kind = 'missing';
        body.remove();
        return;
      }
      const nodes = renderReadOnlyMarkdown(slice, {
        basePath: resolvedPath,
        noteData: targetNote,
        P,
        baseCtx,
        trail: nextTrail,
        skipLeadingTitle: kind === 'note' ? targetNote.title || stem(resolvedPath) : null,
      });
      if (nodes.length) {
        body.replaceChildren(...nodes);
        if (body.querySelector('.md-math:not([data-math-done]), pre[data-lang="mermaid"]:not([data-mermaid-done])')) {
          import('./enhance.js').then(m => m.enhance(body)).catch(() => {});
        }
      } else body.remove();
    };
    const drawn = (text, links) =>
      drawingIn(text, resolvedPath, parsed, links).then(el => {
        if (text !== shown) return;
        wrap.dataset.kind = 'shown';
        if (!parsed.alt) wrap.firstChild.textContent = called(resolvedPath);
        body.replaceChildren(el);
      });
    let asked = null; // an older answer may come after a newer one
    wrap.again = () => {
      const now = (asked = fetchEmbeddedNote(resolvedPath));
      now.then(note => now === asked && show(note));
    };
    wrap.again();

    return wrap;
  }

  const named = body => h('div', { class: 'md-embed', 'data-kind': 'shown' }, h('a', { class: 'md-embed-from wl', href: toNote(resolvedPath) }, parsed.alt || called(resolvedPath)), body);
  if (SOUND.test(resolvedPath) || FILM.test(resolvedPath)) return named(player(rawUrl(resolvedPath), resolvedPath, P?.stop));

  // A list of values, a canvas, and a drawing in a file of its own. They are read again when their file changes.
  if (VALUES.test(resolvedPath) || CANVAS.test(resolvedPath) || DRAWN.test(resolvedPath)) {
    const body = h('div', { class: 'md-embed-body' }),
      wrap = named(body),
      put = el => body.replaceChildren(el || h('p', { class: 'md-embed-lost' }, 'This file could not be read.'));
    let turn = 0;
    wrap.again = async () => {
      const mine = ++turn;
      try {
        const got = await fetch(rawUrl(resolvedPath));
        if (!got.ok) throw new Error();
        const prev = VALUES.test(resolvedPath) ? body.querySelector('.md-table') : null;
        const expanded = prev?.dataset?.all === '1';
        const text = await got.text(),
          el = VALUES.test(resolvedPath) ? tableOf(text, stem(resolvedPath), { all: expanded }) : DRAWN.test(resolvedPath) ? await drawingIn(text, resolvedPath, parsed) : (await import('./canvas-still.js')).canvasStill(P, resolvedPath, text, path => makePicture(path));
        if (mine === turn) {
          const cur = VALUES.test(resolvedPath) ? body.querySelector('.md-table') : null;
          const focused = Boolean(cur?.contains(document.activeElement));
          const wasMore = Boolean(document.activeElement?.matches?.('.md-more'));
          const scrollLeft = cur?.scrollLeft || 0;
          const scrollTop = cur?.scrollTop || 0;
          put(el);
          if (VALUES.test(resolvedPath) && el?.matches?.('.md-table')) {
            if (scrollLeft) el.scrollLeft = scrollLeft;
            if (scrollTop) el.scrollTop = scrollTop;
            if (focused) ((wasMore && el.querySelector('.md-more')) || el).focus({ preventScroll: true });
          }
        }
      } catch {
        if (mine === turn) put(null);
      }
    };
    wrap.again();
    return wrap;
  }

  if (BASE.test(resolvedPath)) {
    const body = h('div', { class: 'md-embed-body' }),
      wrap = named(body);
    let turn = 0,
      shown = null; // it keeps the view you look at when it is read again
    wrap.again = async () => {
      const mine = ++turn,
        [text, { base }] = await Promise.all([fetch(rawUrl(resolvedPath)).then(got => (got.ok ? got.text() : null)).catch(() => null), import('./base.js')]);
      if (mine !== turn) return;
      if (text !== null && shown) return shown.again(text);
      shown = text === null ? null : base(text, { view: parsed.heading || null, self: currentPath, ctx: baseCtx });
      body.replaceChildren(shown || h('p', { class: 'md-embed-lost' }, 'This file could not be read.'));
    };
    wrap.again();
    return wrap;
  }

  // Any other file: its name leads to it.
  return h(
    'span',
    { class: 'md-embed', 'data-kind': 'file' },
    h('a', { class: 'md-embed-from wl embed', href: toNote(resolvedPath) }, parsed.alt || called(resolvedPath)),
  );
}
