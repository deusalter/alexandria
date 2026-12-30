/* JSON Canvas (.canvas) viewer and lossless position mover: pan, zoom, read text/file/link/group
   nodes and SVG edges, and move nodes by pointer or keyboard with surgical JSON saves. */
import { api } from '../archive.js';
import { emit } from '../bus.js';
import { h } from '../dom.js';
import { arrow, openMenu } from '../menu.js';
import { toast } from '../pieces.js';
import { go } from '../router.js';
import { awaits, extractBlockSlice, extractHeadingSlice, onlyShown, parseEmbedTarget, pictureIn, placeAfter, spotAt } from './embed.js';
import { ask, asRead, b, isNote, startMoving, stem, throwAway, toFolder, toNote } from './folders.js';
import { keeps } from './keeping.js';
import { blocksOf, draw, opensPage } from './markdown.js';
import { margin } from './margin.js';
import { failed } from './undo.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PICTURE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const COLOR_PRESET_RE = /^[1-6]$/;
const COLOR_HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2.5;
const pendingSaves = new Map(); // relPath -> Promise of latest in-flight canvas save
const written = new Map(); // relPath -> rev of what was saved last from here
const unsaved = new Map(); // relPath -> hands over the moves of a canvas you left before they could be saved

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const svgEl = (tag, attrs) => {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v != null && v !== false) el.setAttribute(k, String(v));
    }
  }
  return el;
};

/**
 * Surgically updates numeric `"x"` and `"y"` properties of moved nodes inside raw JSON Canvas text
 * without reformatting indentation, key order, BOM, EOL, or unknown fields.
 * Falls back to structured JSON serialization (preserving BOM/EOL/indent) only if a moved node
 * lacked explicit `"x"` or `"y"` properties in the source text.
 */
export function patchCanvasPositions(rawText, movedMap) {
  if (!movedMap || movedMap.size === 0) return rawText;
  const hasBom = rawText.startsWith('\uFEFF');
  const body = hasBom ? rawText.slice(1) : rawText;
  const eol = body.includes('\r\n') && !/(^|[^\r])\n/.test(body) ? '\r\n' : '\n';

  // Tokenize JSON into strings, numbers, punctuation, and keywords with exact byte offsets.
  const tokens = [];
  let i = 0;
  const n = body.length;
  while (i < n) {
    const ch = body[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === ':' || ch === ',') {
      tokens.push({ type: ch, start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === '"') {
      const start = i++;
      while (i < n) {
        if (body[i] === '\\') i += 2;
        else if (body[i] === '"') {
          i++;
          break;
        } else i++;
      }
      let val = null;
      try {
        val = JSON.parse(body.slice(start, i));
      } catch {
        return null;
      }
      tokens.push({ type: 'str', start, end: i, val });
      continue;
    }
    const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(body.slice(i));
    if (numMatch) {
      tokens.push({ type: 'num', start: i, end: i + numMatch[0].length });
      i += numMatch[0].length;
      continue;
    }
    const kwMatch = /^(?:true|false|null)/.exec(body.slice(i));
    if (kwMatch) {
      tokens.push({ type: 'kw', start: i, end: i + kwMatch[0].length });
      i += kwMatch[0].length;
      continue;
    }
    return null;
  }

  // Locate top-level `"nodes": [ ... ]` array and inspect each direct object element.
  const edits = [];
  const patchedIds = new Set();

  function skipValue(idx) {
    const t = tokens[idx];
    if (!t) return idx;
    if (t.type === '{' || t.type === '[') {
      const close = t.type === '{' ? '}' : ']';
      let depth = 1;
      idx++;
      while (idx < tokens.length && depth > 0) {
        if (tokens[idx].type === t.type) depth++;
        else if (tokens[idx].type === close) depth--;
        idx++;
      }
      return idx;
    }
    return idx + 1;
  }

  if (tokens[0]?.type === '{') {
    let p = 1;
    while (p < tokens.length && tokens[p].type !== '}') {
      const keyTok = tokens[p];
      if (keyTok.type !== 'str' || tokens[p + 1]?.type !== ':') break;
      const valStart = p + 2;
      if (keyTok.val === 'nodes' && tokens[valStart]?.type === '[') {
        let q = valStart + 1;
        while (q < tokens.length && tokens[q].type !== ']') {
          if (tokens[q].type === '{') {
            let r = q + 1;
            let nodeId = null;
            let xTok = null;
            let yTok = null;
            while (r < tokens.length && tokens[r].type !== '}') {
              const nk = tokens[r];
              if (nk.type !== 'str' || tokens[r + 1]?.type !== ':') {
                r = skipValue(r);
                continue;
              }
              const nv = tokens[r + 2];
              if (nk.val === 'id' && nv?.type === 'str') nodeId = nv.val;
              else if (nk.val === 'x' && nv?.type === 'num') xTok = nv;
              else if (nk.val === 'y' && nv?.type === 'num') yTok = nv;
              r = skipValue(r + 2);
              if (tokens[r]?.type === ',') r++;
            }
            if (nodeId != null && movedMap.has(nodeId) && xTok && yTok) {
              const next = movedMap.get(nodeId);
              edits.push({ start: xTok.start, end: xTok.end, text: String(Math.round(next.x)) });
              edits.push({ start: yTok.start, end: yTok.end, text: String(Math.round(next.y)) });
              patchedIds.add(nodeId);
            }
            q = r + 1;
          } else {
            q = skipValue(q);
          }
          if (tokens[q]?.type === ',') q++;
        }
        break;
      }
      p = skipValue(valStart);
      if (tokens[p]?.type === ',') p++;
    }
  }

  if (patchedIds.size === movedMap.size) {
    edits.sort((a, b) => b.start - a.start);
    let out = body;
    for (const e of edits) {
      out = out.slice(0, e.start) + e.text + out.slice(e.end);
    }
    try {
      JSON.parse(out);
      return (hasBom ? '\uFEFF' : '') + out;
    } catch {
      // Fall through to structured serialization
    }
  }

  // Fallback only if a moved node lacked numeric x/y keys in the raw file.
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.nodes)) return null;
    for (const node of parsed.nodes) {
      if (node && typeof node.id === 'string' && movedMap.has(node.id)) {
        const next = movedMap.get(node.id);
        node.x = Math.round(next.x);
        node.y = Math.round(next.y);
      }
    }
    const indentMatch = /\n([ \t]+)"/.exec(body);
    const indent = indentMatch ? indentMatch[1] : body.includes('\n') ? 2 : 0;
    let serialized = JSON.stringify(parsed, null, indent);
    if (eol === '\r\n') serialized = serialized.replaceAll('\n', '\r\n');
    if (body.endsWith('\n') && !serialized.endsWith('\n')) serialized += eol;
    return (hasBom ? '\uFEFF' : '') + serialized;
  } catch {
    return null;
  }
}

export const readCanvas = text => {
  try {
    const it = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
    return it && typeof it === 'object' && !Array.isArray(it) ? it : null;
  } catch {
    return null;
  }
};
/** The text with your moves in it. A card that is no longer there is left out. Null when it is no canvas. */
function withMoves(text, moves) {
  const it = readCanvas(text);
  if (!it || !Array.isArray(it.nodes)) return null;
  const there = new Set(it.nodes.map(x => x?.id));
  return patchCanvasPositions(text, new Map([...moves].filter(([id]) => there.has(id))));
}

export function parseColor(c) {
  const s = String(c ?? '').trim();
  if (COLOR_PRESET_RE.test(s)) return { attr: s, hex: null };
  if (COLOR_HEX_RE.test(s)) return { attr: 'custom', hex: s };
  return { attr: null, hex: null };
}

export function applyCustomColor(el, color) {
  if (color && color.hex) {
    el.style.setProperty('--cv', `color-mix(in oklab, var(--ink) 34%, ${color.hex})`);
  }
}

function chooseSide(from, to) {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

function anchorOf(node, side) {
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y, nx: 0, ny: -1 };
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height, nx: 0, ny: 1 };
    case 'left':
      return { x: node.x, y: node.y + node.height / 2, nx: -1, ny: 0 };
    case 'right':
    default:
      return { x: node.x + node.width, y: node.y + node.height / 2, nx: 1, ny: 0 };
  }
}

/** cards, wide: where the words of an arrow, so wide, are not to lie. They stand in its middle, or at the free place next to it. */
export function edgeGeometry(from, to, edge, cards = [], wide = 0, tall = 26) {
  const fSide = edge.fromSide || chooseSide(from, to);
  const tSide = edge.toSide || chooseSide(to, from);
  const a = anchorOf(from, fSide);
  const b = anchorOf(to, tSide);
  const dist = clamp(Math.hypot(b.x - a.x, b.y - a.y) * 0.4, 32, 160);
  const c1x = a.x + a.nx * dist;
  const c1y = a.y + a.ny * dist;
  const c2x = b.x + b.nx * dist;
  const c2y = b.y + b.ny * dist;
  const d = `M ${a.x} ${a.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${b.x} ${b.y}`;
  const at = (t, p, q, r, s) => (1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * q + 3 * (1 - t) * t * t * r + t ** 3 * s;
  const on = t => [at(t, a.x, c1x, c2x, b.x), at(t, a.y, c1y, c2y, b.y)];
  const over = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c)),
    covered = ([x, y]) => cards.reduce((n, c) => n + over(x - wide / 2, x + wide / 2, c.x, c.x + c.width) * over(y - tall / 2, y + tall / 2, c.y, c.y + c.height), 0);
  // The words stand in the middle of the line, or as near to it as they lie on no card; where there is no such place, on as little as can be.
  let mid = on(0.5),
    least = wide && covered(mid);
  for (let i = 1; least && i < 96; i++)
    for (const next of [0.5 + i / 200, 0.5 - i / 200].map(on)) {
      const c = covered(next);
      if (c < least) [mid, least] = [next, c];
    }
  return { d, midX: mid[0], midY: mid[1] };
}

/** currentPath: the file the words are written in, which its links are meant from: the canvas, or the note a card shows. */
export function makeReadOnlyCtx(P, currentPath, picture) {
  const web = s => /^\s*(https?|mailto):/i.test(s);
  const plain = s => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const ctx = {
    link: (target, shown) => {
      const [rawTarget, ...subParts] = String(target || '').split('#');
      const clean = rawTarget.replace(/^\/+/, '');
      const hash = subParts.length ? '?at=' + encodeURIComponent(subParts.join('#')) : '';
      const fallbackPath = clean ? (/\.[a-z0-9]+$/i.test(clean) ? clean : clean + '.md') : isNote(currentPath) ? currentPath : '';
      if (!fallbackPath) return h('span', null, shown); // a heading of the canvas itself, which has none
      return h(
        'a',
        {
          class: 'wl',
          href: toNote(fallbackPath) + hash,
          onclick: e => {
            if (!rawTarget) return;
            e.preventDefault();
            e.stopPropagation();
            ask('/api/notes/resolve', { target, from: currentPath || '' })
              .then(res => {
                const resolved = res && res.resolvedPath;
                if (resolved) go(toNote(resolved) + spotAt(placeAfter(target, resolved)));
                else if (res?.chapter) go('#studio/' + res.chapter.id); // what you link to is in the Studio now
                else go(toNote(fallbackPath) + hash);
              })
              .catch(() => go(toNote(fallbackPath) + hash));
          },
        },
        shown,
      );
    },
    tag: t =>
      h(
        'button',
        {
          type: 'button',
          class: 'md-tag',
          onclick: e => {
            e.stopPropagation();
            P.seek('#' + t);
          },
        },
        '#' + t,
      ),
    address: (href, kids) =>
      web(href)
        ? h('a', { href: href.trim(), target: '_blank', rel: 'noreferrer noopener' }, kids)
        : ctx.link(plain(href.trim()), kids.map(k => k.textContent ?? k).join('')),
    // A picture is shown; anything else is named, and leads there.
    embed: (target, alt) => {
      const it = parseEmbedTarget(target, alt), file = pictureIn(it), name = it.alt || plain(it.targetPart);
      if (web(it.targetPart) || !file) return ctx.address(it.targetPart, [name]);
      const waits = now => awaits(ctx.link(file, name), file, currentPath, shown, now),
        shown = x => {
          const pic = picture(x.resolvedPath, { alt: it.alt, class: 'cv-img', width: it.width, height: it.height });
          pic.addEventListener('error', () => !pic.src && pic.replaceWith(waits(false)), { once: true }); // it has just been taken away
          return pic;
        };
      return waits(true);
    },
    tick: () => {},
  };
  return ctx;
}

export function renderMarkdownInto(container, src, ctx) {
  const blocks = blocksOf(src);
  const nodes = [];
  for (const blk of blocks) {
    if (blk.kind === 'front') continue;
    nodes.push(draw(blk, src, ctx));
  }
  container.replaceChildren(...onlyShown(nodes));
}

/** Opens a JSON Canvas `.canvas` file inside the Notes leaf. */
export async function canvasView(P, n, tools, before = null) {
  const { saveCopy, picture } = tools;
  // If a move on this canvas was still saving across a theme switch or quick reopen, wait and read fresh state.
  // The same when it was read before that save was done.
  if (!before && (pendingSaves.has(P.path) || (written.has(P.path) && written.get(P.path) !== n.rev))) {
    while (pendingSaves.has(P.path)) await pendingSaves.get(P.path).catch(() => {});
    if (!P.page.isConnected) return;
    const fresh = await ask('/api/notes/file', { path: P.path }).catch(() => null);
    if (!P.page.isConnected) return;
    if (fresh && fresh.note) n = fresh.note;
  }
  const name = P.path.split('/').pop();
  const titleText = stem(name).replace(/\.canvas$/i, '');
  const rawContent = typeof n.content === 'string' ? n.content : '';
  // Your moves that are in no file yet: since this was drawn last, or since you left it.
  const moves = before?.moves || unsaved.get(P.path)?.() || new Map(); // card -> { x, y }
  const withMine = moves.size ? withMoves(rawContent, moves) : null;
  let parsed = !withMine && !before && n.canvas && typeof n.canvas === 'object' ? n.canvas : null;
  if (!parsed && rawContent) parsed = readCanvas(withMine || rawContent);

  if (!parsed || (!Array.isArray(parsed.nodes) && parsed.nodes !== undefined)) {
    const broken = h(
      'div',
      { class: 'ns scroller is-canvas-error' },
      h(
        'header',
        { class: 'ns-head' },
        h('h1', { class: 'ns-title' }, titleText),
        b('Save a copy', saveCopy),
      ),
      h(
        'div',
        { class: 'mind-empty' },
        h('p', null, 'This canvas could not be read.'),
        rawContent ? h('pre', { class: 'cv-raw' }, h('code', null, rawContent.slice(0, 8000))) : null,
      ),
    );
    P.leaf.append(broken);
    margin(P, n, broken, null);
    return;
  }

  let savedText = rawContent;
  let currentText = withMine || rawContent;
  let mtime = n.mtimeMs;
  let rev = n.rev || null;
  let saveTimer = null;
  let busy = Promise.resolve();
  let under = 0;
  let left = false;
  let gone = false; // drawn anew, or opened again: another one has its moves now
  let hands = 0; // a card or the ground is being dragged
  let saveFailed = false;
  const safe = () => currentText === savedText;

  const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : [];
  const nodes = rawNodes
    .filter(x => x && typeof x === 'object' && typeof x.id === 'string')
    .map(x => ({
      raw: x,
      id: x.id,
      type: typeof x.type === 'string' ? x.type : 'unknown',
      x: Number.isFinite(Number(x.x)) ? Number(x.x) : 0,
      y: Number.isFinite(Number(x.y)) ? Number(x.y) : 0,
      width: Math.max(80, Number.isFinite(Number(x.width)) ? Number(x.width) : 240),
      height: Math.max(48, Number.isFinite(Number(x.height)) ? Number(x.height) : 120),
      color: parseColor(x.color),
      el: null,
    }));
  const byId = new Map(nodes.map(nd => [nd.id, nd]));
  const edges = rawEdges
    .filter(e => e && typeof e === 'object' && byId.has(e.fromNode) && byId.has(e.toNode))
    .map((e, idx) => ({
      raw: e,
      id: typeof e.id === 'string' ? e.id : `edge-${idx}`,
      fromNode: e.fromNode,
      toNode: e.toNode,
      fromSide: ['top', 'right', 'bottom', 'left'].includes(e.fromSide) ? e.fromSide : null,
      toSide: ['top', 'right', 'bottom', 'left'].includes(e.toSide) ? e.toSide : null,
      fromEnd: e.fromEnd === 'arrow' ? 'arrow' : 'none',
      toEnd: e.toEnd === 'none' ? 'none' : 'arrow',
      color: parseColor(e.color),
      label: typeof e.label === 'string' ? e.label : '',
      groupEl: null,
      pathEl: null,
      labelEl: null,
      labelBg: null,
    }));

  /** What a card is called: a note by its name, words by how they begin. */
  const nameOf = nd => {
    const { label, file, url, text } = nd.raw,
      words = asRead(String(text || '')).replace(/\s+/g, ' ').trim(),
      has = { group: label, file: file && stem(String(file)), link: url, text: words.length > 60 ? words.slice(0, 60).replace(/\s+\S*$/, '') + ' …' : words }[nd.type];
    return `${{ group: 'Group', file: 'File', link: 'Link' }[nd.type] || 'Card'} ${has || nd.id}`;
  };
  /** The lines between the cards, as they are heard on one of them. */
  const tiesOf = nd =>
    edges
      .filter(e => e.fromNode === nd.id || e.toNode === nd.id)
      .map(e => {
        const out = e.fromNode === nd.id,
          there = (out ? e.toEnd : e.fromEnd) === 'arrow',
          here = (out ? e.fromEnd : e.toEnd) === 'arrow',
          way = there === here ? 'Tied to' : there ? 'Leads to' : 'Comes from';
        return `${way} ${nameOf(byId.get(out ? e.toNode : e.fromNode))}${e.label ? `, “${e.label}”` : ''}.`;
      })
      .join(' ');

  // Undo / redo stacks of Map<nodeId, {x, y}> snapshots
  const undoStack = [];
  const redoStack = [];
  const snapshotPositions = () => new Map(nodes.map(nd => [nd.id, { x: nd.x, y: nd.y }]));

  const writeSave = async () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (gone || currentText === savedText) {
      if (!gone) moves.clear(); // each card is back where the file has it
      saveFailed = false;
      return true;
    }
    const textToWrite = currentText;
    const sent = [...moves];
    try {
      const res = await api('PUT', '/api/notes/file', {
        path: P.path,
        content: textToWrite,
        expectedMtimeMs: mtime,
        ...(rev ? { expectedRev: rev } : {}),
      });
      mtime = res.note.mtimeMs;
      rev = res.note.rev || null;
      written.set(P.path, rev);
      savedText = textToWrite;
      saveFailed = false;
      for (const [id, at] of sent) if (moves.get(id) === at) moves.delete(id);
      emit('notes:changed');
      return true;
    } catch (err) {
      if (err?.status === 409 && (await together())) return true;
      saveFailed = true;
      if (err && (err.status === 409 || err.status === 404)) {
        toast('This canvas changed somewhere else. Reload to see the latest version.', 6000);
      } else {
        toast('Not saved yet. Trying again.');
        saveTimer = setTimeout(() => enqueueSave(), 4000);
      }
      return false;
    }
  };
  /** Another program wrote in the file: what it wrote stays, and the cards you moved go where you put them. */
  async function together() {
    for (let i = 0; i < 4; i++) {
      const now = (await ask('/api/notes/file', { path: P.path }).catch(() => null))?.note;
      const sent = [...moves];
      const text = typeof now?.content === 'string' ? withMoves(now.content, moves) : null;
      if (text === null) return false;
      try {
        const { note } = text === now.content ? { note: now } : await api('PUT', '/api/notes/file', { path: P.path, content: text, expectedMtimeMs: now.mtimeMs, ...(now.rev ? { expectedRev: now.rev } : {}) });
        written.set(P.path, note.rev || null);
        for (const [id, at] of sent) if (moves.get(id) === at) moves.delete(id);
        emit('notes:changed');
        await anew({ ...now, content: text, mtimeMs: note.mtimeMs, rev: note.rev });
        return true;
      } catch (err) {
        if (err?.status !== 409) return false;
      }
    }
    return false;
  }
  /** Draws what the file has now where you are looking. */
  async function anew(now) {
    while (hands && !left) await new Promise(r => setTimeout(r, 60));
    if (left || !P.page.isConnected) {
      savedText = now.content;
      currentText = withMoves(savedText, moves) ?? savedText;
      mtime = now.mtimeMs;
      rev = now.rev || null;
      return;
    }
    const at = document.activeElement;
    retire();
    await canvasView(P, now, tools, { leaf, tx, ty, zoom, moves, button: buttons().indexOf(at), focus: at === viewport ? '' : leaf.contains(at) ? at.closest('.cv-node')?.dataset.nodeId : null });
  }
  /** The file changed while this is open. */
  async function catchUp() {
    if (gone || left || !P.page.isConnected) return;
    const now = (await ask('/api/notes/file', { path: P.path }).catch(() => null))?.note;
    if (gone || left || typeof now?.content !== 'string') return;
    if (now.content === savedText) {
      mtime = now.mtimeMs;
      rev = now.rev || null;
    } else if (currentText !== savedText) await writeSave();
    else if (Array.isArray(readCanvas(now.content)?.nodes)) moves.clear(), await anew(now);
  }
  const enqueueSave = () => {
    under++;
    const p = (busy = busy
      .then(writeSave, writeSave)
      .finally(() => {
        under--;
        if (pendingSaves.get(P.path) === p) pendingSaves.delete(P.path);
        if (left && safe()) finish();
      }));
    if (P.path) pendingSaves.set(P.path, p);
    return p;
  };
  const scheduleSave = movedIds => {
    const movedMap = new Map();
    for (const id of movedIds) {
      const nd = byId.get(id);
      if (nd) movedMap.set(id, { x: nd.x, y: nd.y });
    }
    for (const [id, at] of movedMap) moves.set(id, at);
    const patched = patchCanvasPositions(currentText, movedMap);
    if (patched == null) return;
    currentText = patched;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => enqueueSave(), 500);
  };

  let tx = 0;
  let ty = 0;
  let zoom = 1;
  const zoomLabel = h('span', { class: 'cv-zoom-read' }, '100%');
  const stage = h('div', { class: 'cv-stage' });
  const viewport = h('div', { class: 'cv', tabindex: '0', role: 'region', 'aria-label': `${titleText} canvas` }, stage);

  const applyTransform = () => {
    stage.style.transform = `translate(${Math.round(tx)}px, ${Math.round(ty)}px) scale(${zoom})`;
    const now = `${Math.round(zoom * 100)}%`;
    if (zoomLabel.textContent !== now) zoomLabel.textContent = now; // the same is not said again
  };

  const fitView = () => {
    const vw = viewport.clientWidth || 800;
    const vh = viewport.clientHeight || 540;
    if (!nodes.length) {
      tx = 0;
      ty = 0;
      zoom = 1;
      applyTransform();
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const nd of nodes) {
      minX = Math.min(minX, nd.x);
      minY = Math.min(minY, nd.y);
      maxX = Math.max(maxX, nd.x + nd.width);
      maxY = Math.max(maxY, nd.y + nd.height);
    }
    const pad = 32;
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    zoom = clamp(Math.min((vw - pad * 2) / bw, (vh - pad * 2) / bh, 1), MIN_ZOOM, MAX_ZOOM);
    tx = (vw - bw * zoom) / 2 - minX * zoom;
    ty = (vh - bh * zoom) / 2 - minY * zoom;
    applyTransform();
  };

  const zoomAt = (factor, cx, cy) => {
    const next = clamp(zoom * factor, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(next - zoom) < 1e-4) return;
    const rect = viewport.getBoundingClientRect();
    const px = cx != null ? cx - rect.left : rect.width / 2;
    const py = cy != null ? cy - rect.top : rect.height / 2;
    const wx = (px - tx) / zoom;
    const wy = (py - ty) / zoom;
    zoom = next;
    tx = px - wx * zoom;
    ty = py - wy * zoom;
    applyTransform();
  };

  // SVG edge layer (positioned in world coordinates, overflow visible so edges never clip).
  const markerEndId = `cv-arr-end-${Math.random().toString(36).slice(2, 8)}`;
  const markerStartId = `cv-arr-start-${Math.random().toString(36).slice(2, 8)}`;
  const defs = svgEl('defs');
  const mkEnd = svgEl('marker', {
    id: markerEndId,
    viewBox: '0 0 10 10',
    refX: '9',
    refY: '5',
    markerWidth: '7',
    markerHeight: '7',
    orient: 'auto',
  });
  mkEnd.append(svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: 'context-stroke' }));
  const mkStart = svgEl('marker', {
    id: markerStartId,
    viewBox: '0 0 10 10',
    refX: '1',
    refY: '5',
    markerWidth: '7',
    markerHeight: '7',
    orient: 'auto',
  });
  mkStart.append(svgEl('path', { d: 'M 10 1 L 0 5 L 10 9 z', fill: 'context-stroke' }));
  defs.append(mkEnd, mkStart);
  const edgeSvg = svgEl('svg', { class: 'cv-edges', width: '1', height: '1', 'aria-hidden': 'true' });
  edgeSvg.append(defs);
  // Labels sit in a separate SVG layer above cards so closely spaced cards never clip arrow words.
  const labelSvg = svgEl('svg', { class: 'cv-edge-labels', width: '1', height: '1', 'aria-hidden': 'true' });

  const solid = nodes.filter(nd => nd.type !== 'group');
  const updateEdges = () => {
    for (const e of edges) {
      const from = byId.get(e.fromNode);
      const to = byId.get(e.toNode);
      if (!from || !to || !e.pathEl) continue;
      const w = e.labelEl ? Math.max(28, (e.labelEl.getComputedTextLength?.() || e.label.length * 7.2) + 14) : 0;
      const tall = e.labelEl ? Math.max(22, Math.round((parseFloat(getComputedStyle(e.labelEl).fontSize) || 12) * 1.8)) : 0; // the words grow with the window
      const g = edgeGeometry(from, to, e, solid, w, tall + 4);
      e.pathEl.setAttribute('d', g.d);
      if (e.labelEl) {
        e.labelEl.setAttribute('x', String(Math.round(g.midX)));
        e.labelEl.setAttribute('y', String(Math.round(g.midY)));
        if (e.labelBg) {
          e.labelBg.setAttribute('x', String(Math.round(g.midX - w / 2)));
          e.labelBg.setAttribute('y', String(Math.round(g.midY - tall / 2)));
          e.labelBg.setAttribute('width', String(Math.round(w)));
          e.labelBg.setAttribute('height', String(tall));
        }
      }
    }
  };

  for (const e of edges) {
    const g = svgEl('g', {
      class: 'cv-edge',
      'data-edge-id': e.id,
      'data-color': e.color.attr,
    });
    applyCustomColor(g, e.color);
    const pathEl = svgEl('path', {
      fill: 'none',
      'marker-end': e.toEnd === 'arrow' ? `url(#${markerEndId})` : null,
      'marker-start': e.fromEnd === 'arrow' ? `url(#${markerStartId})` : null,
    });
    g.append(pathEl);
    e.groupEl = g;
    e.pathEl = pathEl;
    edgeSvg.append(g);
    if (e.label) {
      const lg = svgEl('g', {
        class: 'cv-edge-label-wrap',
        'data-edge-id': e.id,
        'data-color': e.color.attr,
      });
      applyCustomColor(lg, e.color);
      const bg = svgEl('rect', { class: 'cv-edge-label-bg' });
      const text = svgEl('text', {
        class: 'cv-edge-label',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      text.textContent = e.label;
      lg.append(bg, text);
      labelSvg.append(lg);
      e.labelBg = bg;
      e.labelEl = text;
    }
  }

  const mdCtx = makeReadOnlyCtx(P, P.path, picture);
  const placeNode = nd => {
    nd.el.style.left = `${Math.round(nd.x)}px`;
    nd.el.style.top = `${Math.round(nd.y)}px`;
    nd.el.style.width = `${Math.round(nd.width)}px`;
    nd.el.style.height = `${Math.round(nd.height)}px`;
  };

  const applySnapshot = snap => {
    const moved = [];
    for (const [id, pos] of snap.entries()) {
      const nd = byId.get(id);
      if (nd && (nd.x !== pos.x || nd.y !== pos.y)) {
        nd.x = pos.x;
        nd.y = pos.y;
        placeNode(nd);
        moved.push(id);
      }
    }
    if (moved.length) {
      updateEdges();
      scheduleSave(moved);
    }
  };

  const commitMove = (beforeSnap, movedIds) => {
    if (!movedIds.length) return;
    undoStack.push(beforeSnap);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
    scheduleSave(movedIds);
  };

  const doUndo = () => {
    if (!undoStack.length) return;
    redoStack.push(snapshotPositions());
    applySnapshot(undoStack.pop());
  };
  const doRedo = () => {
    if (!redoStack.length) return;
    undoStack.push(snapshotPositions());
    applySnapshot(redoStack.pop());
  };

  const buildNodeEl = nd => {
    const isGroup = nd.type === 'group';
    const attrs = {
      class: isGroup ? 'cv-node cv-group' : 'cv-node',
      'data-kind': ['text', 'file', 'link', 'group'].includes(nd.type) ? nd.type : 'unknown',
      'data-node-id': nd.id,
      'data-color': nd.color.attr,
      tabindex: '0',
      role: 'group',
      'aria-label': nameOf(nd),
      'aria-description': tiesOf(nd) || null,
    };
    const el = h('div', attrs);
    applyCustomColor(el, nd.color);
    nd.el = el;
    placeNode(nd);

    if (isGroup) {
      if (nd.raw.label) el.append(h('div', { class: 'cv-group-label' }, String(nd.raw.label)));
    } else if (nd.type === 'text') {
      const body = h('div', { class: 'cv-body' });
      renderMarkdownInto(body, String(nd.raw.text || ''), mdCtx);
      el.append(body);
    } else if (nd.type === 'file') {
      const target = String(nd.raw.file || '');
      const subpath = typeof nd.raw.subpath === 'string' ? nd.raw.subpath : '';
      const cleanPath = target.replace(/^\/+/, '');
      const isPicture = PICTURE.test(cleanPath);
      const label = (isPicture ? cleanPath.split('/').pop().replace(PICTURE, '') : stem(cleanPath)) + (subpath ? ' › ' + subpath.replace(/^#\^?/, '') : '');
      const href = cleanPath ? toNote(cleanPath) + (subpath ? '?at=' + encodeURIComponent(subpath.replace(/^#/, '')) : '') : '#';
      const head = h('div', { class: 'cv-node-head' }, h('a', { class: 'cv-file-title wl', href }, label || target));
      const body = h('div', { class: 'cv-body' });
      el.append(...(isPicture ? [body, head] : [head, body])); // under a picture its name, as under one in a book
      el.classList.toggle('is-picture', isPicture);
      if (isPicture) {
        // Not there yet: its card keeps its name, and shows it when it comes. Just after it was taken away it can still be said to be there: that is believed once.
        const shown = (path, again = false) => {
          const pic = picture(path, { alt: stem(path), class: 'cv-img' });
          pic.addEventListener('error', () => pic.replaceWith(awaits(h('span'), cleanPath, P.path, x => shown(x.resolvedPath), again)), { once: true });
          return pic;
        };
        body.append(shown(cleanPath, true));
      } else if (cleanPath && isNote(cleanPath)) {
        let shown = null,
          asked = 0;
        const itsCtx = makeReadOnlyCtx(P, cleanPath, picture);
        el.again = (turn = ++asked) => ask('/api/notes/file', { path: cleanPath })
          .then(res => {
            if (!el.isConnected || turn !== asked) return; // an older answer may come after a newer one
            const noteObj = res && res.note;
            if (!noteObj || typeof noteObj.content !== 'string' || noteObj.content === shown) return;
            if (noteObj.path && noteObj.path !== cleanPath) head.firstChild.href = href.replace(toNote(cleanPath), toNote(noteObj.path));
            shown = noteObj.content;
            let slice = noteObj.content;
            if (subpath.startsWith('#^')) {
              const found = extractBlockSlice(slice, subpath.slice(2));
              if (found != null) slice = found;
            } else if (subpath.startsWith('#')) {
              const found = extractHeadingSlice(slice, subpath.slice(1));
              if (found != null) slice = found;
            }
            renderMarkdownInto(body, slice, itsCtx);
          })
          .catch(err => {
            if (err?.status !== 404 || turn !== asked) return;
            shown = null;
            body.replaceChildren(); // the note is gone, its words too
            ask('/api/notes/resolve', { target: cleanPath, from: P.path }).then(r => r?.chapter && (head.firstChild.href = '#studio/' + r.chapter.id), () => {}); // or it is a chapter now
          });
        el.again();
      }
    } else if (nd.type === 'link') {
      const url = String(nd.raw.url || '');
      const safe = opensPage(url) && /^(https?|mailto):/i.test(url.trim());
      el.append(
        h(
          'div',
          { class: 'cv-body cv-link' },
          safe
            ? h('a', { href: url.trim(), target: '_blank', rel: 'noreferrer noopener' }, url.replace(/^https?:\/\/(www\.)?/, ''))
            : h('span', { class: 'cv-link-plain' }, url),
        ),
      );
    } else {
      el.append(h('div', { class: 'cv-body' }, String(nd.raw.text || nd.raw.label || nd.type)));
    }

    // Pressing a word twice opens the card for reading: its words are selected as anywhere, until you leave it.
    // Enter does the same from the keyboard, with all its words selected.
    const words = el.querySelector('.cv-body');
    const reads = on => el.classList.toggle('is-read', on);
    el.addEventListener('mousedown', e => e.detail > 1 && e.target.closest('.cv-body') && reads(true));
    el.addEventListener('focusout', e => !el.contains(e.relatedTarget) && reads(false));
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target === el && words?.textContent.trim()) {
        e.preventDefault();
        reads(true);
        getSelection().selectAllChildren(words);
      }
      if (e.key !== 'Escape' || !el.classList.contains('is-read')) return;
      e.stopPropagation();
      getSelection().removeAllRanges();
      reads(false);
    });

    // Pointer drag to move a node (and enclosed children when dragging a group without Alt). A link in it is taken hold of
    // like the rest of the card, and followed when you press it and stay.
    let dropped = false;
    el.addEventListener('dragstart', e => e.preventDefault());
    el.addEventListener('click', e => dropped && (e.preventDefault(), e.stopPropagation()), true);
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const onLink = !!e.target.closest('a');
      e.stopPropagation();
      const inWords = !!e.target.closest('.cv-body');
      if (el.classList.contains('is-read')) {
        if (inWords) return;
        getSelection().removeAllRanges();
        reads(false);
      }
      if (!onLink) el.focus({ preventScroll: true });
      const startX = e.clientX;
      const startY = e.clientY;
      const beforeSnap = snapshotPositions();
      const groupTargets = [nd];
      if (isGroup && !e.altKey) {
        for (const other of nodes) {
          if (other === nd) continue;
          const cx = other.x + other.width / 2;
          const cy = other.y + other.height / 2;
          if (cx >= nd.x && cx <= nd.x + nd.width && cy >= nd.y && cy <= nd.y + nd.height) {
            groupTargets.push(other);
          }
        }
      }
      hands++;
      const origins = groupTargets.map(t => ({ nd: t, x: t.x, y: t.y }));
      let dragging = false;

      const onMove = ev => {
        if (inWords && el.classList.contains('is-read')) return;
        const dx = (ev.clientX - startX) / zoom;
        const dy = (ev.clientY - startY) / zoom;
        if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
        if (!dragging) {
          dragging = true;
          el.classList.add('is-dragging');
          if (onLink) getSelection().removeAllRanges(), el.focus({ preventScroll: true });
        }
        for (const o of origins) {
          o.nd.x = Math.round(o.x + dx);
          o.nd.y = Math.round(o.y + dy);
          placeNode(o.nd);
        }
        updateEdges();
      };
      const onUp = () => {
        hands--;
        removeEventListener('pointermove', onMove);
        removeEventListener('pointerup', onUp);
        removeEventListener('pointercancel', onUp);
        el.classList.remove('is-dragging');
        if (dragging) {
          dropped = true; // the press that ends here is no press on the link
          setTimeout(() => (dropped = false));
          commitMove(
            beforeSnap,
            origins.map(o => o.nd.id),
          );
        }
      };
      addEventListener('pointermove', onMove);
      addEventListener('pointerup', onUp);
      addEventListener('pointercancel', onUp);
    });

    // Keyboard move on focused node: Arrow keys (10px), Shift+Arrow (40px).
    el.addEventListener('keydown', e => {
      if (el.classList.contains('is-read')) return;
      const step = e.shiftKey ? 40 : 10;
      let dx = 0,
        dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;
      e.preventDefault();
      e.stopPropagation();
      const beforeSnap = snapshotPositions();
      const targets = [nd];
      if (isGroup && !e.altKey) {
        for (const other of nodes) {
          if (other === nd) continue;
          const cx = other.x + other.width / 2;
          const cy = other.y + other.height / 2;
          if (cx >= nd.x && cx <= nd.x + nd.width && cy >= nd.y && cy <= nd.y + nd.height) targets.push(other);
        }
      }
      for (const t of targets) {
        t.x = Math.round(t.x + dx);
        t.y = Math.round(t.y + dy);
        placeNode(t);
      }
      updateEdges();
      commitMove(
        beforeSnap,
        targets.map(t => t.id),
      );
    });

    return el;
  };

  // Draw groups behind edges, edges behind regular nodes, and edge labels above cards.
  const groups = nodes.filter(nd => nd.type === 'group');
  const cards = nodes.filter(nd => nd.type !== 'group');
  for (const nd of groups) stage.append(buildNodeEl(nd));
  stage.append(edgeSvg);
  for (const nd of cards) stage.append(buildNodeEl(nd));
  stage.append(labelSvg);
  updateEdges();
  document.fonts.ready.then(() => P.page.isConnected && updateEdges()); // the words are as wide as their typeface makes them
  const resized = () => requestAnimationFrame(() => P.page.isConnected && updateEdges()); // and grow with a large window
  addEventListener('resize', resized);
  P.stop.push(() => removeEventListener('resize', resized));

  // Pan by dragging empty background.
  viewport.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.cv-node, a, button')) return;
    viewport.focus({ preventScroll: true });
    const startX = e.clientX;
    const startY = e.clientY;
    const origTx = tx;
    const origTy = ty;
    hands++;
    viewport.classList.add('is-panning');
    const onMove = ev => {
      tx = origTx + (ev.clientX - startX);
      ty = origTy + (ev.clientY - startY);
      applyTransform();
    };
    const onUp = () => {
      hands--;
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      viewport.classList.remove('is-panning');
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
  });

  // Wheel zoom around cursor (allow normal inner scrolling inside overflowing card bodies when not holding Ctrl).
  viewport.addEventListener(
    'wheel',
    e => {
      const innerBody = e.target.closest('.cv-body');
      if (innerBody && !e.ctrlKey && !e.metaKey && innerBody.scrollHeight > innerBody.clientHeight + 2) return;
      e.preventDefault();
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const dy = e.deltaY * ([1, 16, 120][e.deltaMode] || 1);
      if (!dy) return;
      const step = Math.max(-120, Math.min(120, dy));
      const wdy = typeof e.wheelDeltaY === 'number' ? e.wheelDeltaY : 0;
      const hasNotchWdy = wdy !== 0 && wdy * e.deltaY < 0 && Math.abs(wdy) % 120 === 0 && Math.abs(wdy + 3 * e.deltaY) > 3;
      const mouseCtrlWheel = e.ctrlKey && (e.deltaMode !== 0 || hasNotchWdy || (Number.isInteger(dy) && Math.abs(dy) >= 50));
      const rate = e.ctrlKey && !mouseCtrlWheel ? 0.009 : 0.00113;
      zoomAt(Math.exp(Math.max(-0.35, Math.min(0.35, -step * rate))), e.clientX, e.clientY);
    },
    { passive: false },
  );

  viewport.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        doUndo();
        return;
      }
      if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        doRedo();
        return;
      }
    }
    if (e.target !== viewport) return;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomAt(1.15);
    } else if (e.key === '-') {
      e.preventDefault();
      zoomAt(1 / 1.15);
    } else if (e.key === '0') {
      e.preventDefault();
      fitView();
    }
  });

  const toolbar = h(
    'div',
    { class: 'cv-tools', role: 'toolbar', 'aria-label': 'Canvas controls' },
    b('−', () => zoomAt(1 / 1.2)),
    zoomLabel,
    b('+', () => zoomAt(1.2)),
    b('Fit', fitView),
  );
  toolbar.children[0].setAttribute('aria-label', 'Zoom out');
  toolbar.children[2].setAttribute('aria-label', 'Zoom in');

  const backlinks = Array.isArray(n.backlinks) ? n.backlinks : [];
  const moreBtn = h(
    'button',
    {
      type: 'button',
      class: 'nc-more',
      'aria-label': 'This canvas',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: e => {
        const items = [
          { label: 'Save a copy', act: saveCopy },
          { label: 'Move', act: () => enqueueSave().then(() => startMoving(P.path)) },
          { label: 'Move to the trash', act: () => enqueueSave().then(() => throwAway(P.path, toFolder(P.folder))) },
        ];
        if (backlinks.length) {
          const seen = new Set();
          const unique = backlinks.filter(l => l && l.path && !seen.has(l.path) && seen.add(l.path));
          if (unique.length) {
            items.push(null);
            for (const l of unique.slice(0, 12)) {
              items.push({
                label: `Linked from: ${l.title || stem(l.path)}`,
                act: () => enqueueSave().then(() => go(toNote(l.path))),
              });
            }
          }
        }
        openMenu(e.currentTarget, items, { label: 'This canvas' });
      },
    },
    arrow(),
  );

  const leaf = before?.leaf || h('div', { class: 'ns is-canvas' });
  const buttons = () => [...leaf.querySelectorAll('.ns-head button')];
  leaf.replaceChildren(h('header', { class: 'ns-head' }, h('h1', { class: 'ns-title' }, titleText), h('div', { class: 'cv-end' }, toolbar, moreBtn)), viewport);
  if (before) {
    ({ tx, ty, zoom } = before);
    applyTransform();
    if (before.focus != null) (byId.get(before.focus)?.el || viewport).focus({ preventScroll: true });
    else buttons()[before.button]?.focus({ preventScroll: true });
  } else {
    P.leaf.append(leaf);
    requestAnimationFrame(fitView);
    setTimeout(() => zoomLabel.setAttribute('aria-live', 'polite'), 500); // from here on it is you who changes it
    margin(P, n, leaf, null);
  }

  const done = keeps(() => enqueueSave().then(() => safe()));
  let keepaliveSent = null;
  const flushLeaving = (e, { allowPrompt = false } = {}) => {
    if (safe()) return;
    const text = currentText;
    const older = under;
    const failedBefore = saveFailed;
    clearTimeout(saveTimer);
    saveTimer = null;
    if (older || failedBefore || text.length > 15000 || !P.path) {
      enqueueSave();
      if (allowPrompt && e) e.preventDefault();
      return;
    }
    if (keepaliveSent === text) return;
    keepaliveSent = text;
    const last = JSON.stringify({
      path: P.path,
      content: text,
      expectedMtimeMs: mtime,
      ...(rev ? { expectedRev: rev } : {}),
    });
    fetch('/api/notes/file', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: last, keepalive: true })
      .then(r => (r.ok ? r.json() : null))
      .then(res => {
        if (res && res.note) {
          mtime = res.note.mtimeMs;
          rev = res.note.rev || null;
          savedText = text;
          saveFailed = false;
          moves.clear();
        }
      })
      .catch(() => {});
  };
  const onBeforeUnload = e => flushLeaving(e, { allowPrompt: true });
  const onPageHide = e => flushLeaving(e, { allowPrompt: false });
  const onVis = () => {
    if (document.visibilityState !== 'hidden') return;
    keepaliveSent = null;
    flushLeaving(null, { allowPrompt: false });
  };
  addEventListener('beforeunload', onBeforeUnload);
  addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVis);
  function finish() {
    done();
    removeEventListener('beforeunload', onBeforeUnload);
    removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVis);
    if (unsaved.get(P.path) === handOver) unsaved.delete(P.path);
  }
  function retire() {
    gone = true;
    clearTimeout(saveTimer);
    finish();
  }
  const handOver = () => (retire(), moves);
  if (!safe()) saveTimer = setTimeout(() => enqueueSave(), 500);

  P.save = () => enqueueSave();
  P.follow = () => (busy = busy.then(catchUp, catchUp));
  P.stop.push(async () => {
    if (gone) return;
    unsaved.set(P.path, handOver);
    clearTimeout(saveTimer);
    await enqueueSave();
    left = true;
    if (safe()) finish();
  });
}
