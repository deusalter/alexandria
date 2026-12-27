/* What stands in the file of an Excalidraw drawing. Nothing here needs a page: the server takes its words from it too.
   Obsidian keeps a drawing as a note: words of yours first, when there are any, then the words in the drawing, the files it
   shows, and the drawing itself, mostly pressed together. The file is never written here. */

const FRONT = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;
const HEADS = 'Excalidraw Data|Text Elements|Element Links|Embedded [Ff]iles|Drawing';
/** Is this note a drawing? */
export const isDrawing = text => /^excalidraw-plugin[ \t]*:/m.test(FRONT.exec(text || '')?.[0] || '');

/** The parts of the file: where your own words end, and each part with where it begins. */
function partsOf(text) {
  const from = FRONT.exec(text)?.[0].length || 0,
    first = new RegExp(`^(?:%%[ \\t]*\\r?\\n)?#{1,2} (?:${HEADS})[ \\t]*$`, 'm').exec(text.slice(from)),
    data = first ? from + first.index : text.length,
    parts = new Map(),
    heads = [...text.slice(data).matchAll(new RegExp(`^#{1,2} (${HEADS})[ \\t]*\\r?$`, 'gm'))];
  heads.forEach((m, i) => {
    const start = data + m.index + m[0].length;
    parts.set(m[1].toLowerCase(), { head: data + m.index, start, end: i + 1 < heads.length ? data + heads[i + 1].index : text.length });
  });
  return { from, data, parts };
}
/** The line the plugin writes at the top for those who see the file and not the drawing. */
const NOTICE = /^==⚠[^\n]*$/m;

/** The words of a drawing in their places, and nothing but spaces where the rest stands. links: the notes and files it leads to are kept as well; own: only your words before it. */
export function wordsOnly(text, { links = false, own = false } = {}) {
  if (!isDrawing(text)) return text;
  const { from, data, parts } = partsOf(text),
    out = [],
    blank = s => s.replace(/[^\r\n]/g, ' '),
    said = parts.get('text elements');
  let at = 0;
  const upTo = (end, keep) => {
    if (end > at) out.push(keep ? text.slice(at, end) : blank(text.slice(at, end)));
    at = Math.max(at, end);
  };
  upTo(from, true);
  const notice = NOTICE.exec(text.slice(from, data));
  if (notice) upTo(from + notice.index, true), upTo(from + notice.index + notice[0].length, false);
  upTo(data, true);
  if (said && !own) upTo(said.start, false), upTo(said.end, true);
  if (links)
    for (const name of ['element links', 'embedded files']) {
      const part = parts.get(name);
      if (part) for (const m of text.slice(part.start, part.end).matchAll(/\[\[[^\]\n]*\]\]/g)) upTo(part.start + m.index, false), upTo(part.start + m.index + m[0].length, true);
    }
  upTo(text.length, false);
  // What closes over the drawing is no comment of yours, and the names of the words in it are no words.
  const all = out.join('').replace(/^%%([ \t]*)$/gm, '  $1');
  return all.slice(0, data) + all.slice(data).replace(NAME, blank);
}
const NAME = /[ \t]\^[\w-]{6,}(?=[ \t]*\r?$)/gm;
/** What is said in a drawing, piece by piece: yours before it, then the words in it. */
export function sayings(text) {
  const { from, data, parts } = partsOf(text),
    said = parts.get('text elements');
  return [text.slice(from, data).replace(NOTICE, ''), ...(said ? wordsOnly(text).slice(said.start, said.end).split(/\n\s*\n/) : [])].map(s => s.replace(/^%%[ \t]*$/gm, '').trim()).filter(Boolean);
}
/** A note with something done to your own words: of a drawing only to those before it, for the plugin has marks of its own in the rest. */
export function withOwnWords(text, change) {
  if (!isDrawing(text)) return change(text);
  const { from, data } = partsOf(text);
  return text.slice(0, from) + change(text.slice(from, data)) + text.slice(data);
}
/** All of that as one text, with what stands before a note's first word. Any other note is what it is. */
export const drawnWords = text => (isDrawing(text) ? FRONT.exec(text)[0] + sayings(text).join('\n\n') + '\n' : text);

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Text that lz-string pressed together, as base64. Null when it is none. */
export function unpressed(s) {
  const code = String(s).replace(/[\s=]+/g, '');
  let at = 0,
    left = 6,
    now = LETTERS.indexOf(code[0]);
  /** The next bits, the lowest first. */
  const bits = n => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      if (!left) (left = 6), (now = LETTERS.indexOf(code[++at] ?? 'A'));
      left--;
      v |= ((now >> left) & 1) << i;
    }
    return v;
  };
  const words = [null, null, null], // the first three numbers mean: a letter, a wide letter, the end
    out = [];
  let size = 3,
    room = 4,
    last = null;
  const learn = w => {
    words.push(w);
    if (--room === 0) room = 2 ** size++;
  };
  const first = bits(2);
  if (first > 1) return first === 2 ? '' : null;
  last = String.fromCharCode(bits(first ? 16 : 8));
  words.push(last);
  out.push(last);
  while (at <= code.length) {
    let c = bits(size);
    if (c === 2) return out.join('');
    if (c < 2) {
      learn(String.fromCharCode(bits(c ? 16 : 8)));
      c = words.length - 1;
    }
    const w = words[c] ?? (c === words.length ? last + last[0] : null);
    if (w == null) return null;
    out.push(w);
    learn(last + w[0]);
    last = w;
  }
  return null;
}

const num = (v, or = 0) => (Number.isFinite(v) ? v : or),
  flat = s => s.replace(/\s+/g, ' ').trim();
/** A drawing: { elements, files: id → what it shows ([[…]], $$…$$ or an address), ground: its colour, words: yours before it }. From a note or from a bare .excalidraw file. Null when it cannot be read. */
export function readDrawing(text) {
  let raw = String(text || ''),
    words = '';
  const files = new Map(),
    links = new Map(),
    named = new Map(); // id → the words as they stand in the note: Obsidian follows a new name there and not in the drawing
  if (isDrawing(raw)) {
    const { from, data, parts } = partsOf(raw),
      part = name => (parts.has(name) ? raw.slice(parts.get(name).start, parts.get(name).end) : '');
    words = raw.slice(from, data).replace(NOTICE, '').replace(/^%%[ \t]*$/gm, '').trim();
    for (const m of part('text elements').matchAll(/(?:^|\n)([\s\S]*?)[ \t]*\^([\w-]{6,})[ \t]*(?=\r?\n|$)/g)) named.set(m[2], m[1].replace(/^(?:[ \t]*\r?\n)+/, ''));
    for (const m of part('embedded files').matchAll(/^([\w-]+):[ \t]*(\S.*?)[ \t]*\r?$/gm)) files.set(m[1], m[2]);
    for (const m of part('element links').matchAll(/^([\w-]+):[ \t]*(\S.*?)[ \t]*\r?$/gm)) links.set(m[1], m[2]);
    const code = /^(`{3,}|~{3,})(compressed-)?json[ \t]*\r?\n([\s\S]*?)\r?\n?^\1/m.exec(part('drawing'));
    if (!code) return null;
    raw = code[2] ? unpressed(code[3]) : code[3];
  }
  let it;
  try {
    it = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!Array.isArray(it?.elements)) return null;
  const elements = it.elements
    .filter(e => e && typeof e.type === 'string' && !e.isDeleted && Number.isFinite(e.x) && Number.isFinite(e.y))
    .map(e => {
      const as = { ...e, width: num(e.width), height: num(e.height), angle: num(e.angle) },
        now = named.get(e.id);
      // A link in it that got another name is said by that one.
      if (e.type === 'text' && now != null && ![e.rawText, e.originalText, e.text].some(s => s && flat(s) === flat(now))) as.text = as.rawText = now;
      if (links.has(e.id)) as.link = links.get(e.id);
      return as;
    });
  return { elements, files, ground: it.appState?.viewBackgroundColor || null, words };
}

/** Where a thing in a drawing leads: a note, or an address. Null when nowhere. */
export function leadsTo(e) {
  const link = typeof e.link === 'string' ? e.link.trim() : '',
    all = [link, e.type === 'text' ? e.rawText || e.originalText || e.text || '' : ''];
  for (const s of all) {
    const m = /\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/.exec(s) || /\[[^\]\n]*\]\(([^)\s]+)\)/.exec(s);
    if (m) return m[1].trim();
  }
  return /^(?:https?|mailto):/i.test(link) ? link : null;
}
