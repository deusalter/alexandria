// What you closed to agents is not named to them either: a link to it in an open note goes as [[…]], with the words
// you gave the link kept. Applied where text leaves for an agent: the prompt and the MCP answers. Under all the ways to
// write a link lies names-net.mjs, which finds a private file by its path or its name with the ending wherever it stands.
import fs from 'node:fs/promises';

import { lettersOf } from '../bare.mjs';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { ensureNoteIndexReady } from '../notes/index-db.mjs';
import { formerNames } from '../notes/moved-outside.mjs';
import { evaluateAgentAccess } from '../notes/privacy.mjs';
import { withArchiveLock } from './lock.mjs';
import { decoded, leadToOpen, netOf, unsigned } from './names-net.mjs';
import { exclusionsForAgents, matchExclusion } from './privacy.mjs';

const FORMER_TITLES_REL = ['.alexandria', 'former-titles.json'];

async function readFormerTitles(archiveDir) {
  const raw = await readJsonIfExists(safeResolve(archiveDir, ...FORMER_TITLES_REL), null).catch(() => null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    const clean = list.filter((x) => typeof x === 'string' && x.trim());
    if (clean.length) out[id] = clean;
  }
  return out;
}

/** Remember previous titles of a book or manuscript in `.alexandria/former-titles.json`. */
export async function rememberFormerTitles(archiveDir, id, titles) {
  if (typeof id !== 'string' || !/^[\w.-]+$/.test(id)) return;
  const fresh = (Array.isArray(titles) ? titles : [titles])
    .filter((t) => typeof t === 'string' && fold(t))
    .map((t) => t.trim());
  if (!fresh.length) return;
  await withArchiveLock(archiveDir, 'former-titles', async () => {
    const current = await readFormerTitles(archiveDir);
    const list = Array.isArray(current[id]) ? [...current[id]] : [];
    const seen = new Set(list.map(fold));
    let changed = false;
    for (const t of fresh) {
      const k = fold(t);
      if (seen.has(k)) continue;
      seen.add(k);
      list.push(t);
      changed = true;
    }
    if (!changed) return;
    current[id] = list;
    await atomicWriteJson(safeResolve(archiveDir, ...FORMER_TITLES_REL), current);
  }).catch(() => {});
}

/** Names are compared without regard to case, accents, spacing, signs that show nothing, or the way the accents are written. */
const fold = (s) => lettersOf(s).toLowerCase().replace(/\s+/g, ' ').trim();
const bare = (s) => s.replace(/\.(md|markdown)$/, '');
/** The last step of a path, without what says which kind of file it is: the name as you would say it. */
const FILE = /\.(?:md|markdown|txt|csv|tsv|canvas|base|excalidraw|pdf|epub|docx?|html?|png|jpe?g|gif|webp|svg|avif|bmp|ico|mp3|wav|ogg|m4a|flac|aac|mp4|webm|mov|mkv)$/;
const spoken = (s) => bare(s.replace(/\/$/, '').split('/').pop()).replace(FILE, '');
/** Any other ending, for what is known to be a file: a book, a folder or a page may be called "Node.js". */
const ENDING = /(?<=[^/])(?:\.tar)?\.[a-z0-9]{1,10}$/;
/** What a file is, under the ending that says how it is packed or kept: sums.sql.gz, sums.json.bak. */
const PACKED = /(?<=[^/])\.(?:sql|sqlite3?|db|dump|jsonl?|xml|ya?ml|log|tar|xlsx?|pptx?|od[tsp]|rtf|heic|tiff?|tex|ics|vcf|eml|mbox)$/;
/** Whether words say what a file is called. Without its second ending it may be a short word: that counts as a word of its own. */
function saysFile(words, file) {
  const name = bare(file.replace(/\/$/, '').split('/').pop()).replace(ENDING, '');
  if (spoken(name) && words.includes(spoken(name))) return true;
  const alone = (t) => ` ${t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  for (let one = name; ENDING.test(one);) {
    one = one.replace(ENDING, '');
    if (alone(one).trim() && alone(words).includes(alone(one))) return true;
  }
  return false;
}

// Every way to write a link: what it points at, and the words for it. A text may also come as it stands in JSON, with
// \" for a quotation mark and \n for a new line.
const TITLE = String.raw`(?:\\"(?:(?!\\")[^\n]){0,600}\\"|"(?:[^"\\]|\\[\s\S]){0,600}"|'(?:[^'\\]|\\[\s\S]){0,600}'|\((?:[^()\\]|\\[\s\S]){0,600}\))`;
/** What stands between an address and its title: a space, or a new line, also in a quotation. */
const GAP = String.raw`(?:[ \t]+|[ \t]*(?:\r?\n|\\n)[ \t>]*)`;
/** The address in the brackets of a link. One with a space in it is no link everywhere, but it says the name. */
const TARGET = String.raw`(<[^<>\n]*>|(?:\\[()]|\\(?![()])|[^()\s\\]|\((?:[^()\n]|\([^()\n]*\))*\)| (?=[^\s)])(?!${TITLE}\s*\)))+)(?:${GAP}(${TITLE}))?\s*\)`;
const WIKI = /(!?)\[\[((?:[^[\]]|\\n){1,600})\]\]/g;
/** The words of a link, which may hold brackets of their own. */
const SAID = String.raw`(?:\\[\s\S]|[^[\]\\])`;
const INLINE = new RegExp(String.raw`(!?\[(?:${SAID}|\[(?:${SAID}|\[${SAID}*\])*\]){0,600}\])\(\s*${TARGET}`, 'g');
/** An address whose link words were cut off before it. */
const ADDRESS = new RegExp(String.raw`\]\(\s*${TARGET}`, 'g');
/**
 * [label]: address "title", also in a quotation or a list, or after other words: "Note: [label]: address". The beginning and
 * the end of a line are `(…)|` and not `(…)?`, which would not say that it was there when it is empty.
 */
const DEFINITION = new RegExp(
  String.raw`(?:((?:^\uFEFF?|\\n|")(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)]|\[[ xX]\])(?=[ \t])))*[ \t]*)|)(?<!\])\[((?:\\.|[^[\]\n\\]){1,600})(\]:[ \t]*(?:\r?\n[ \t>]*|\\n[ \t>]*)?)`
  + String.raw`(<[^<>\n]*>|(?!\S*:)(?:(?!\\n)[^\n"<>])+?\.(?:(?:md|markdown)(?=[ \t\r\n\\"]|$)|[a-zA-Z0-9]{1,10}(?=(?:[ \t]+${TITLE})?[ \t]*(?:\r?\n|\\n|"|$)))|(?:(?!\\n|\\?")\S)+)(${GAP}${TITLE}(?=[ \t]*(?:\r?\n|\\n|"|$)))?(?:([ \t]*(?=\r?\n|\\n|$|"[ \t]*(?:\r?\n|$)))|)`,
  'gm',
);

/** [words][label], [label][] and [label], which stand for what the definition of the label points at. */
const REFERENCE = new RegExp(String.raw`(?<!(?<!\\)\[)(\[((?:${SAID}|\[${SAID}*\]){1,600})\])(\[(${SAID}{0,600})\])?(?!\])`, 'g');
/** A tag of HTML with what stands in it, and one that has words for what it points at, or what a cut left of them. */
const INSIDE = String.raw`((?:"[^"]{0,2000}"|'[^']{0,2000}'|[^"'<>]){0,2000})`;
const TAG = new RegExp(String.raw`<(?!archive-material\b)([a-z][a-z0-9-]*)\b${INSIDE}>`, 'gi');
const ANCHOR = new RegExp(String.raw`<(a|object|iframe|video|audio|blockquote|q|ins|del|form|button)\b${INSIDE}>(?:((?:(?!<\/\1\s*>)[\s\S]){1,2000})(?=<\/\1\s*>)|((?:(?!\\n|<\/archive-material|"\s*(?:[,}\]]|$))[^\n…]){1,200}))`, 'gi');
const POINTS = /((?:^|[\s"'])(?:[\w-]+[-:])?(?:href|src|data|poster|cite|action)\s*=\s*)(\\?"[^"]*"|'[^']*'|[^\s"'<>]+)/gi;
/** The same in a tag that is cut or broken. */
const HTML = /\b((?:href|src)\s*=\s*)(\\?"[^"\n]*"|'[^'\n]*'|[^\s"'<>]+)/gi;

// What is left of a link when a text is cut short inside it. Snippets and excerpts are cut in many places, before
// they reach the gate.
const CUT = String.raw`(?:(?!\\n|\\"|…|\.\.\.)`;
const EDGE = String.raw`(?:^|\n|\\n|…|\.\.\.|"|>)`;
const STOP = String.raw`(?=\\n|\\"|\n|…|\.\.\.|"|<|$)`;
/** `[[Na` with its end cut off. */
const CUT_END = new RegExp(String.raw`\[\[(?![^[\]\n]{0,600}\]\])(${CUT}[^[\]\n"<]){1,600})`, 'g');
/** `me]]` with its beginning cut off. */
const CUT_START = new RegExp(String.raw`(${EDGE}\[?)(${CUT}[^[\]\n"<>]){1,600})(?=\]\])`, 'g');
/** `[Na` cut inside the words of a link, or right behind them. Words in brackets that are closed again are words: [March 1851]. */
const CLOSED = String.raw`(?:(?!\\n\\n|\n[ \t]*(?:\n|[-*] )|<\/archive-material)[^[\]]){0,600}\](?!\()`;
const CUT_WORDS = new RegExp(String.raw`(?<!\[)\[(?!\[)(${CUT}[^[\]\n"<]){4,600}?)(\]\((?!<[^<>\n]*>|…|\.\.\.\w)<?[./]*)?${STOP}(?:(?="\s*[,}\]])|(?!${CLOSED}))`, 'g');
/** The words of a link whose address was hidden, with their `[` or cut off before it. */
const WORDS = new RegExp(String.raw`(\[|${EDGE})(${CUT}[^[\]\n"<>]){1,600})(?=\]\((?:<?(?:obsidian|file):\/*)?…)`, 'gi');
/** `](path/Na` and `th/Name.md)`. */
const CUT_ADDRESS_END = new RegExp(String.raw`\]\(\s*<?(${CUT}[^()\n"<>]){1,600})>?${STOP}`, 'g');
const CUT_ADDRESS_START = new RegExp(String.raw`(${EDGE}\]?\(?<?)(${CUT}[^()[\]\n"<>]){1,600})(?=>?(?:\s+"[^"\n]*")?\))`, 'g');

// What a note asks of others in a block of its own: a base, a query, tasks, dataview, a drawing whose boxes are links.
// There a folder or a page is named without a link, in quotation marks or after a word like path:.
// In JSON a new line is \n, and the first word after it begins there.
/** Such a block to its end, or as far as it goes. */
const ASKED = /(?<![`~])(`{3,}|~{3,})[ \t]*(base|dataview(?:js)?|query|tasks|mermaid)\b([\s\S]*?)(?=(?:\n|\\n)[ \t>]*\1|$)/gi;
/** What one asks of a file, in a line of writing or where the rest of the block was cut off. */
const ASKS = /(?<![\p{L}\p{N}_]|\\(?!n))(?:n(?<=\\n))?(?:(?:inFolder|hasLink|link|file|image|pages?)\(\s*|file\.(?:path|name|basename|folder|link|links|embeds)\b[^"'`\n\\]{0,40}|FROM\s+-?\(?)(?:\\?"(?:(?!\\?")[^\n]){1,600}(?:\\?")?|'(?:[^'\n"\\]|\\+'|'(?=\p{L})){1,600}'?|`[^`\n"\\]{1,600}`?)/gu;
/** What stands before the name of a file without quotation marks: path:Diary, "path includes Diary", the name of a view. */
const KEYED = /(?:(?:path|file|filename|folder|root|section|heading|content|line|block|name|displayName):[ \t]*|(?:path|filename|folder|root|heading|description)[ \t]+(?:does not include|includes?|regex (?:matches|does not match))[ \t]+)\\?["'(]?$/i;
const KEYED_HEAD = /(?:^|[\s([{-])(?:(?:path|file|filename|folder|root|section|heading|content|line|block|name|displayName):[ \t]*|(?:path|filename|folder|root|heading|description)[ \t]+(?:does not include|includes?|regex (?:matches|does not match))[ \t]+)/gi;
function inKeyedExpr(lineBefore) {
  let last = null;
  KEYED_HEAD.lastIndex = 0;
  for (let m; (m = KEYED_HEAD.exec(lineBefore));) last = m;
  if (!last) return false;
  const after = lineBefore.slice(last.index + last[0].length);
  if (!after) return true;
  if (/^\s*\(/.test(after)) {
    let depth = 0;
    for (const ch of after) {
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
    }
    return depth > 0;
  }
  if (/[)\]}]|(?:&&|\|\|)/.test(after)) return false;
  if (/\s(?:tag|task|status|due|done|scheduled|starts|created|priority|limit|sort|group):/i.test(after)) return false;
  return true;
}
/** Where even a part of a file's name can only be meant as one. */
const OF_A_FILE = /(?:(?:path|file|filename):[ \t]*|(?:path|filename)[ \t]+(?:does not include|includes?)[ \t]+|file\.(?:path|name|basename)\b[^"'\n]{0,40}|hasLink\(\s*)\\?["'(]?$/i;
/** The names of the boxes of a drawing that are links. */
const LINKED = /(?:\b|(?<=\\n))class[ \t]+((?:(?!\\n)[^\n;]){1,300}?)[ \t]+internal-link\b|([^\s;&[\](){}|"]{1,300})(?:[[({][^\n]{0,600}?[\])}])?:::internal-link\b/g;
/** The properties at the head of a note, wherever the note stands: after words of ours, in JSON, behind a mark of its encoding. */
const FRONT = /(?<=^|["\n>\uFEFF]|\\n)---[ \t]*(?:\r?\n|(?:\\r)?\\n)(?=(?:\s|\\[rn])*(?:#|[^\s:"\\][^\n:"\\]{0,60}:(?:\s|\\|$)))[\s\S]*?(?=(?:\n|\\n)---|$)/g;
/** Where a value ends in any case: with its line, or with the quotation. In JSON both are written with a \. */
const VALUE_END = /\n|"|(?<=(?<!\\)(?:\\\\)*)\\[nrt"]/g;
/** A line that is a property, or one of its list: what stands in it, up to its end. */
const PROPERTY = /((?:^|["\n\uFEFF]|\\n)[ \t]*(?:-[ \t]+|[^\s:"'\\#>[\]-][^\n:"\\[\]]{0,60}:[ \t]+))(\[[^\]\n]{1,600}\]?|\\"(?:(?!\\n|\\")[^\n"]){1,600}\\"|"[^"\n]{1,600}"|(?:[^\n"\\]|\\(?![n"])){1,600})(?=[ \t]*(?:\\n|\r?\n|"|$))/g;

/** Without the \ before a sign. */
const unslashed = (t) => t.replace(/\\(?=[^\p{L}\p{N}\\])/gu, '');
const spaced = (t) => t.replace(/\+/g, ' ');

/** Every way a piece of a link may be meant: encoded once or more, with a \ or an &amp; for a sign, in any order. */
function readings(piece, ways = [decoded, unsigned, unslashed]) {
  const all = new Set([piece]);
  for (const t of all) {
    for (const way of ways) if (all.size < 24) all.add(way(t));
  }
  return [...all];
}
/** The same for a part of an address, where a + may stand for a space. */
const partReadings = (part) => readings(part, [decoded, unsigned, spaced, unslashed]);

/** A link's target as a name: no heading, no %20, no ./ before it. */
function targetName(target) {
  const t = String(target).replace(/\\n|\r?\n[ \t]*/g, ' ').replace(/(?:[#^]|(?<=\.(?:md|markdown))\?)[\s\S]*$/i, '');
  return asPath(decoded(t));
}
const asPath = (t) => fold(t).replace(/[\\/]+/g, '/').replace(/^(?:\.{0,2}\/)+/, '').replace(/\/+$/, '');

/** Whether your words for a link spell out the name of what it points at. */
const spells = (words, target) => saysFile(fold(words), targetName(target).split('/').pop());

/** Where a path that steps up leads from the folder it is written in, or null: ../March in Diary/Open is Diary/March. */
function upFrom(folder, target) {
  if (folder === null || !/^\s*<?(?:\.[\\/]+)*\.\.[\\/]/.test(target)) return null;
  const steps = folder.split('/').filter(Boolean);
  for (const step of target.trim().replace(/^<|>$/g, '').replace(/[#^?][\s\S]*$/, '').split(/[\\/]+/)) {
    if (step === '..') { if (!steps.length) return null; steps.pop(); } else if (step && step !== '.') steps.push(step);
  }
  return steps.join('/') || null;
}

/**
 * A link as it is sent when what it names is closed: your own words for it stay, unless they only say its name.
 */
export function hiddenLink(raw) {
  const wiki = /^(!?)\[\[([\s\S]*)\]\]$/.exec(raw);
  if (wiki) {
    const bar = wiki[2].search(/\\?\|/);
    const words = bar < 0 ? '' : wiki[2].slice(bar);
    return `${wiki[1]}[[…${words && !spells(words, wiki[2].slice(0, bar)) ? words : ''}]]`;
  }
  const inline = /^(!?)\[([\s\S]*?)\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)[\s\S]*\)$/.exec(raw);
  if (!inline) return '[[…]]';
  return `${inline[1]}[${spells(inline[2], inline[3].replace(/^<|>$/g, '')) ? '…' : inline[2]}](…)`;
}

/** An address that opens a page in Obsidian, or its file, says the page's name: obsidian://open?vault=Mine&file=Diary%2FMarch */
const PAGE_ADDRESS = /(?:obsidian:(?=[/%]|[\w-]+\?)|file:(?=\/))(?:(?!(?:obsidian|file):\/|\\")[^\s<>"])+/gi;
const SCHEME = /^\s*(?:obsidian:(?=[/%]|[\w-]+\?)|file:(?=\/))\/*/i;
/** A web address that may carry an encoded or plain obsidian:// or file:// address inside it. */
const WEB_URL = /https?:\/\/(?:(?!\\")[^\s<>"])+/gi;
const EMBEDDED_PAGE_START = /(?:obsidian|file)(?:%(?:25)*3a|:)/i;
/** The end of such an address, where a text begins in the middle of one. */
const CUT_PAGE_START = /^((?:…|\.\.\.)?)(?!(?:https?|ftp):\/\/)((?:(?!obsidian:|file:\/)[^\s<>"()[\]…])*(?:%[0-9a-f]{2}|[?&][\w-]+=)(?:(?!obsidian:|file:\/)[^\s<>"])*)/i;

/**
 * The parts of an address that may each name a page, as [from, to]: its path, and whatever it asks for (file, path,
 * name, query, heading …) but the vault it stands in.
 */
function partsOf(address) {
  const start = SCHEME.exec(address)[0].length;
  const keys = [...address.slice(start).matchAll(/[?&#;](?:amp;|#38;|#x26;)*([^=?&#;/\s]{1,60})=/gi)];
  const path = address.slice(start, keys[0] ? start + keys[0].index : undefined);
  // obsidian://open?…, obsidian://vault/Mine/…
  const lead = /^file/i.test(address.trim()) ? '' : /^vault\/[^/]*\/|^[\w-]*\?/i.exec(path)?.[0] ?? (keys[0] && /^[\w-]*\/?$/.exec(path)?.[0]) ?? '';
  return [
    [start + lead.length, start + path.length],
    ...keys.filter((key) => key[0][0] === '#' || decoded(key[1]).toLowerCase() !== 'vault')
      .map((key) => [start + key.index + key[0].length, start + (keys[keys.indexOf(key) + 1]?.index ?? address.length - start)]),
  ].filter(([from, to]) => to > from);
}

/** What one reading names, by as much of its path as is known here: { is: 'closed' | 'open' | 'folder', name } or null. */
function named(names, reading) {
  if (names.is(fold(reading))) return { is: 'closed', name: fold(reading) };
  let folder = null;
  for (const read of [reading, reading.replace(/\\n/g, ' ')]) {
    for (const whole of new Set([asPath(read), asPath(read.replace(/[#^][\s\S]*$/, ''))])) {
      const steps = whole.split('/');
      for (let i = 0; i < steps.length; i += 1) {
        const name = steps.slice(i).join('/');
        if (!name) continue;
        if (names.is(name) || names.is(bare(name))) return { is: 'closed', name };
        const inside = names.inside(name);
        // Within a closed folder only a page you opened there is open, not one of the same name elsewhere.
        if ((names.open(name) || names.open(bare(name))) && (inside || !folder)) return { is: 'open', name };
        if (inside) folder ||= { is: 'folder', name };
      }
    }
  }
  return folder;
}

/** The same for a part of an address: closed if any way to read it is. */
function namedBy(names, part) {
  const all = partReadings(part);
  const of = (some) => {
    const found = some.map((reading) => named(names, reading)).filter(Boolean);
    return ['closed', 'open', 'folder'].map((is) => found.find((one) => one.is === is)).find(Boolean) || null;
  };
  // Then without what a search puts before a name: file:, a quotation mark.
  return of(all) || of(all.map((reading) => reading.replace(/^(?:[^\p{L}\p{N}]|(?:file|path):)+/iu, '')));
}

/** Whether a text may hold a link, and a sign that ends a sentence. ’ is none: it stands in names. */
const LINKS = /[[\]]|obsidian:|file:\/|\b(?:href|src|data|poster|cite|action)\s*=/i;
const SENTENCE_END = /^(?:\\n|[。．，、！？；：）」』】〉》”»›]|…(?![\p{L}\p{N}]))/u;

/** Where a path goes on, and where a step of it has ended. */
const STEP = /(?:[\\/]|%(?:25)*(?:2f|5c))$/i;
const GOES_ON = /^(?:[\\/]|%(?:25)*(?:2f|5c))[^\p{L}\p{N}%]*[\p{L}\p{N}%]/iu;

/**
 * The closed names in the links that a part of an address brings along, or null when there is none. An address may bring
 * another one along, and that one more: nobody writes three within each other, so what lies deeper is not sent.
 */
let depth = 0;
const brought = new Map(); // what was answered while one address is read: its readings bring the same ones along again and again
function broughtNames(names, part) {
  if (!depth) {
    brought.clear();
    try { return readBrought(names, part); } finally { brought.clear(); }
  }
  const key = `${depth} ${part}`;
  if (!brought.has(key)) brought.set(key, readBrought(names, part));
  return brought.get(key);
}
function readBrought(names, part) {
  const some = partReadings(part).filter((reading) => LINKS.test(reading));
  if (!some.length) return null;
  if (depth === 3) return [];
  depth += 1;
  try {
    const said = new Set();
    return some.filter((reading) => hideIn(reading, names, { within: true, said }) !== reading).length ? [...said] : null;
  } finally { depth -= 1; }
}

/**
 * How far the name of something closed goes in a part of an address: { end, names }, or null. The end of a name is not
 * marked: whatever stands there may belong to it or to the sentence. So the longest beginning that names a page decides.
 */
function closedIn(names, part) {
  // A text it brings along may hold links.
  const brings = () => {
    const said = broughtNames(names, part);
    return said && { end: part.replace(/[^\p{L}\p{N}]+$/u, '').length, names: said };
  };
  const all = (end, name) => ({ end, names: [name, ...(brings()?.names || [])] });
  const ends = [part.length]; // the longest first
  for (let i = part.length - 1; i > 0; i -= 1) {
    // Not where the path goes on: a folder on the way is not what it points at.
    if (!/[a-z0-9]/i.test(part[i]) && (!GOES_ON.test(part.slice(i, i + 40)) || part.startsWith('\\n', i))) ends.push(i);
  }
  if (ends.length > 40) {
    const said = partReadings(part).map((reading) => asPath(reading)).join('\n');
    if (!names.some((name) => said.includes(name.replace(/\/$/, '')))) return brings();
    if (ends.length > 1000) return { end: part.length, names: brings()?.names || [] };
  }
  let folder = null;
  for (const end of ends) {
    const found = namedBy(names, part.slice(0, end));
    const rest = part.slice(end);
    const escaped = /^(?:%[0-9a-f]{2}[a-z0-9]*)+/i.exec(rest)?.[0] || '';
    // In a closed folder, what follows the folder's own name is still a name.
    if (found?.is === 'closed' && folder && (!names.inside(found.name) || GOES_ON.test(rest) || STEP.test(part.slice(0, end)))) return folder;
    if (found?.is === 'closed') return all(end + escaped.length, found.name);
    if (found?.is === 'folder') folder ||= all(part.length, found.name);
    // In a closed folder only a sign that ends a sentence shows that the name of an open page ends here.
    const ended = folder && (!SENTENCE_END.test(rest) || /\.(?:md|markdown)\b/i.test(decoded(rest))) ? rest : escaped;
    if (found?.is === 'open' && !/[\p{L}\p{N}]/u.test(decoded(ended))) return brings();
  }
  return folder || brings();
}

/** Whether what is left of a name in an address that was cut short could be the beginning of a closed one. */
function beginsIn(names, part, cutHere) {
  const could = (left, least) => partReadings(left.replace(/(?:%(?:25)*[0-9a-f]?)$/i, '')).some((reading) => {
    const steps = asPath(reading.replace(/\uFFFD+$/, '')).split('/');
    return steps.some((_, i) => {
      const tail = steps.slice(i).join('/');
      return tail.length >= least && names.some((name) => name.startsWith(tail));
    });
  });
  const [left] = part.split(/…|\.\.\./);
  if (left.length < part.length) {
    // Unless the dots are the end of an open page's name.
    const dots = part[left.length] === '…' ? 1 : 3;
    return namedBy(names, part.slice(0, left.length + dots))?.is !== 'open' && could(left, 1);
  }
  // Not marked as cut: then only what names no page of yours, and says enough of the name to tell it.
  const line = part.split('\\n')[0];
  return (cutHere || line.length < part.length) && namedBy(names, line)?.is !== 'open' && could(line, 4);
}

/** What an address says of something closed: the last part that does as { from, to, last }, and all the names; or null. */
function closedPart(names, address, cutHere = false) {
  const parts = partsOf(address);
  const said = new Set();
  let found = null;
  for (const [from, to] of parts) {
    const last = to === parts.at(-1)[1];
    const closed = closedIn(names, address.slice(from, to));
    closed?.names.forEach((name) => said.add(name));
    if (closed) found = { from, to: from + closed.end, last };
    else if (beginsIn(names, address.slice(from, to), cutHere && last)) found = { from, to: address.length, last };
  }
  return found && { ...found, names: [...said] };
}

/** A page's address in a text, without the name if the page is closed. */
function hideAddress(raw, names, cutHere, said) {
  const found = closedPart(names, raw, cutHere);
  if (!found) return raw;
  found.names.forEach((name) => said?.add(name));
  const rest = raw.slice(found.to);
  return `${SCHEME.exec(raw)[0]}…${found.last && !broughtNames(names, rest) ? rest : /[^\p{L}\p{N}]*$/u.exec(raw)[0]}`;
}

/** Extract any obsidian:// or file:// addresses embedded (plain or encoded) inside a web URL. */
function embeddedPageAddresses(url) {
  const first = url.search(EMBEDDED_PAGE_START);
  if (first < 0) return [];
  const tail = url.slice(first);
  const out = new Set();
  const scan = (s) => {
    for (const reading of partReadings(s)) {
      PAGE_ADDRESS.lastIndex = 0;
      for (let m; (m = PAGE_ADDRESS.exec(reading));) out.add(m[0]);
    }
  };
  scan(tail);
  for (const seg of url.split(/[?&#;]/).slice(1)) {
    const eq = seg.indexOf('=');
    const val = eq >= 0 ? seg.slice(eq + 1) : seg;
    if (EMBEDDED_PAGE_START.test(val)) scan(val);
  }
  return [...out];
}

function hideWebWithPage(raw, names, cutHere, said) {
  const embedded = embeddedPageAddresses(raw);
  if (!embedded.length) return raw;
  let hit = false;
  for (const addr of embedded) {
    const part = closedPart(names, addr, cutHere);
    if (part) {
      hit = true;
      part.names.forEach((name) => said?.add(name));
    }
  }
  if (!hit) return raw;
  const idx = raw.search(EMBEDDED_PAGE_START);
  if (idx < 0) return raw;
  return `${raw.slice(0, idx)}…${/[^\p{L}\p{N}]*$/u.exec(raw)[0]}`;
}

/** What `target`, as a link or a canvas in `folder` gives it, says of something closed: { names }, or null. */
function closedTarget(names, target, folder = null) {
  const found = new Set();
  let any = false;
  for (const reading of readings(String(target), [unsigned, unslashed])) {
    const t = targetName(reading);
    // A title first, as it stands or without its heading: it may hold a # or begin like an address ("Data: a diary").
    if (names.is(fold(reading)) || names.is(t)) found.add(t);
    else if (SCHEME.test(reading)) {
      const part = closedPart(names, reading.trim());
      any ||= Boolean(part);
      part?.names.forEach((name) => found.add(name));
    // A web address is no name of yours, unless it carries an embedded obsidian:// or file:// address.
    } else if (/^\s*(?:https?|ftp):\/\//i.test(reading)) {
      for (const addr of embeddedPageAddresses(reading.trim())) {
        const part = closedPart(names, addr);
        if (part) {
          any = true;
          part.names.forEach((name) => found.add(name));
        }
      }
    } else if (!/^\s*(?:[a-z][a-z0-9+.-]*:\/\/|(?:mailto|tel|data):)/i.test(reading)) {
      // Nothing need be there yet for its name to be private: the folder it would lie in is closed.
      const up = readings(reading).map((one) => upFrom(folder, one)).filter(Boolean);
      if (names.shut(...up)) up.forEach((rel) => found.add(fold(rel)));
      for (const one of readings(reading)) {
        // As it stands, and without what it asks for: Mom?v=1
        for (const name of new Set([targetName(one), targetName(one.replace(/\?[\s\S]*$/, ''))])) {
          if (!name) continue;
          if (names.has(name) || names.has(bare(name))) found.add(name);
          else if (names.open(name) || names.open(bare(name))) break;
        }
      }
    }
  }
  return any || found.size ? { names: [...found] } : null;
}

/** The closed names that are long enough to be known in the middle of other words, without their folders. */
const LONG = new WeakMap();
function longNames(names) {
  if (!LONG.has(names)) {
    const long = new Set();
    names.some((name) => {
      const file = spoken(name);
      if (file.length >= 4) long.add(file);
      return false;
    });
    LONG.set(names, [...long]);
  }
  return LONG.get(names);
}

/** Whether `target`, written in `folder`, names something closed. `names` is what `closedNames` answered. */
export const namesClosed = (names, target, folder = null) => Boolean(closedTarget(names, target, folder));


/** The words that closed and open names begin with, and how long a name may be as it is written. */
const known = new WeakMap();
const TWO = /^([^\p{L}\p{N}]*[\p{L}\p{N}]+)[^\p{L}\p{N}]+[\p{L}\p{N}]+/u;
/** The next step of a path. A \ before a sign belongs to the sign. */
const GOES_ON_AT = /^(?:\/+[^\s\\/,;:|)\]}'"`]|\\+[\p{L}\p{N}])/u;
function beginnings(names) {
  let got = known.get(names);
  if (!got) {
    got = { first: new Set(), two: new Set(), longest: 0 };
    names.each((name) => {
      const word = /^[^\p{L}\p{N}]*[\p{L}\p{N}]+/u.exec(name)?.[0];
      if (word) got.first.add(word);
      const more = TWO.exec(name)?.[0];
      if (more) got.two.add(more);
      if (name.length > got.longest) got.longest = name.length;
    });
    got.longest = Math.min(600, got.longest + 20);
    known.set(names, got);
  }
  return got;
}

/** Whether it is a definition: words after [label]: are words, unless they are a path or the one word on a line of its own. */
const isDefinition = ([, start, label, , url, title, end]) => /[/%\uF5E0]|\.md\b/i.test(url)
  || !(start === undefined || start.startsWith('"') || label.startsWith('^') || (title === undefined && end === undefined));

/** What the definitions in a text say, for another that stands over it or beside it: only them, as a text of their own. */
export const definitionsIn = (text) => (/\]:/.test(text) ? [...text.matchAll(DEFINITION)].filter(isDefinition).map((match) => match[0]).join('\n') : '');

/**
 * The text with every link to a closed name hidden. `names` is what `closedNames` answered, `beside` a text whose definitions
 * hold here too, and `said` gets the names that were hidden. In a text that is `whole` nothing was cut: an open bracket
 * there is yours, as in [start, end) or in a list over several lines, and no rest of a link. `folder` is where the note
 * lies whose text it is: a path in it may step up from there. `json`: 'each' where every text in it has been here already, 'broken'
 * where that may not be all of it.
 */
function hideIn(text, names, { within = false, beside = '', said = null, whole = false, folder = null, json = null } = {}) {
  // First the net: a name it finds stands as one sign from here on, which no rule for links can tear apart, and is … at the end.
  const held = new Map();
  const hold = (t, more) => names.net(t, { folder, whole, sure: true, json: Boolean(json), ...more, put: (raw, at, name) => {
    if (!held.has(raw)) held.set(raw, { sign: `\uF5E0${String.fromCharCode(0xF600 + (held.size >> 8), 0xF600 + (held.size & 255))}\uF5E1`, names: [asPath(unsigned(decoded(raw))), name] });
    return held.get(raw).sign;
  } });
  const heldIn = (t) => (held.size && t.includes('\uF5E0') ? [...held.values()].filter(({ sign }) => t.includes(sign)).flatMap((one) => one.names) : []);
  const letGo = (t) => (held.size ? t.replace(/\uF5E0[\uF600-\uF6FF]{2}\uF5E1/g, '…') : t);
  if (!within && json !== 'each') { text = hold(text, { said }); beside &&= hold(beside); }
  const closed = (target) => namesClosed(names, target);
  const address = (url) => {
    const its = heldIn(url), found = closedTarget(names, url.replace(/^\\?["'<]|\\?["'>]$/g, ''), folder);
    found?.names.forEach((name) => said?.add(name));
    return its.length ? { names: [...its, ...(found?.names || [])] } : found;
  };
  /** A page's address in a text that holds such a sign: nothing of it stays but what comes after the name. */
  const addressHeld = (raw) => {
    const end = raw.lastIndexOf('\uF5E1') + 1, rest = raw.slice(end), lead = SCHEME.exec(raw)?.[0] ?? '';
    return end && heldIn(raw).length ? `${lead}…${/^(?:#|%23|\^|[?&;])|[?&#;][^=\s]{1,60}=/i.test(rest) || broughtNames(names, rest) ? /[^\p{L}\p{N}]*$/u.exec(rest)[0] : rest}` : null;
  };
  /** The same with what looks like a title: it may belong to the name, as in "Old ledger (new)". */
  const target = (url, title) => address(url) || (title?.startsWith('(') ? address(`${url} ${title}`) : null);
  /** Whether your words for a hidden link say the name of anything closed, or a shorter one that the link points at. */
  const tells = (words, found) => {
    // What lies in a closed folder and is not known by its name is a file too.
    const isFile = (name) => names.file(name) || !names.is(name), others = found.names.filter((name) => !isFile(name)).map(spoken).filter(Boolean);
    const tellsIt = (said) => others.some((name) => said.includes(name)) || found.names.some((name) => isFile(name) && saysFile(said, name));
    // As it stands, and without what makes a part of it bold.
    const some = [words, words.replace(/<[^<>]*>/g, '')].flatMap((said) => [said, said.replace(/[*~=`]/g, ''), said.replace(/[*~=`_]/g, '')]);
    return [...new Set(some)].flatMap((one) => readings(one)).some((one) => says(one) || tellsIt(fold(one)));
  };
  const labels = new Map(); // what the definitions are called: null for one that points at nothing closed
  /** What a definition points at, if it is closed. */
  const defined = (match) => {
    const [, , label, , url] = match;
    const found = isDefinition(match) ? address(url) : null;
    const told = Boolean(found) && tells(label, found);
    if (!labels.get(fold(label))) labels.set(fold(label), found && { found, told });
    return found && { told };
  };
  /** A tag of HTML without its address, when that is closed. */
  const tag = (name, inside) => {
    const to = [...inside.matchAll(POINTS)].filter(([, , url]) => address(url));
    return to[0] ? `<${name} ${to[0][1].replace(/^[\s"']/, '')}${quoted(to[0][2])}>` : null;
  };
  const quoted = (url) => `${/^\\?["']/.exec(url)?.[0] || ''}…${/\\?["']$/.exec(url)?.[0] || ''}`;
  /** Whether what is left of a target could be a closed name: its beginning, or its end. */
  const begins = (part) => {
    const t = targetName(part.replace(/%[0-9a-f]?$/i, ''));
    return Boolean(t) && names.some((name) => name.startsWith(t));
  };
  const ends = (part) => {
    const t = targetName(part.replace(/^[0-9a-f]?(?=%)/i, ''));
    return Boolean(t) && names.some((name) => name.endsWith(t));
  };
  const insideLink = (all, at) => {
    const open = all.lastIndexOf('[[', at);
    return open >= 0 && open > all.lastIndexOf(']]', at) && open > all.lastIndexOf('\n', at);
  };
  /** Whether words left beside a hidden or cut link still say a closed name. */
  const says = (words) => {
    const w = fold(words).replace(/^\.\.\.|\.\.\.$/g, '').trim();
    if (!w) return false;
    return closed(w) || longNames(names).some((name) => w.includes(name));
  };
  /** Whether the words of a link break off partway through a closed name, after words of your own. */
  const breaksOff = (words) => {
    const w = fold(words).replace(/\.\.\.$/, '').trim();
    return [...w.matchAll(/(?<![\p{L}\p{N}])[\p{L}\p{N}]/gu)]
      .some(({ index }) => w.length - index >= 4 && names.some((name) => name.startsWith(w.slice(index))));
  };
  /**
   * A text that asks for files, with every closed name in it hidden: the longest name that begins at a word is the one that
   * is meant, so an open "Journal 2025" stays where a "Journal" is closed. paths: only what is written as a path or a file.
   * boxes: the names of the boxes of a drawing that are links. cut: it may have gone on.
   */
  const sweep = (all, { from = 0, paths = false, boxes = null, cut = false } = {}) => {
    const { first, two, longest } = beginnings(names);
    const letter = (c) => c !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(c);
    let out = all.slice(0, from), done = from, stop = -1;
    const starts = /[^\s"'`\\,:;=!&|<>]/gu;
    starts.lastIndex = from;
    for (let m; (m = starts.exec(all));) {
      const i = m.index, was = all[i - 1];
      if (letter(was) && letter(all[i])) { const rest = /[^\p{L}\p{N}\p{M}_]|$/gu; rest.lastIndex = i; starts.lastIndex = rest.exec(all).index; if (starts.lastIndex >= all.length) break; continue; }
      if (was === '\\' && /[nrt]/.test(all[i])) { if (letter(all[i + 1])) { starts.lastIndex = i + 1; tryAt(i + 1); } continue; }
      tryAt(i);
    }
    return out + all.slice(done);

    function tryAt(i) {
      const web = /^(?!obsidian|file)[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*/i.exec(all.slice(i, i + 600));
      // Web addresses are no names, and a link has its own rules.
      const link = web || (all[i] === '[' && /^(?:!?\[\[[^[\]]{1,600}\]\]|\[[^[\]]{0,600}\]\([^()]{1,600}\))/.exec(all.slice(i, i + 1300)));
      if (link) return void (starts.lastIndex = i + link[0].length);
      if (stop < i) { VALUE_END.lastIndex = i; stop = VALUE_END.exec(all)?.index ?? all.length; }
      const before = all.slice(Math.max(done, i - 80), i), mark = /['`]$/.exec(before)?.[0];
      let end = stop;
      if (mark) for (let k = i; k < Math.min(stop, i + longest); k += 1) if (all[k] === mark && all[k - 1] !== '\\' && !letter(all[k + 1])) { end = k; break; }
      const word = /^[^\p{L}\p{N}]*[\p{L}\p{N}]+/u.exec(fold(all.slice(i, i + 80)))?.[0];
      const known = word && first.has(word), goesOn = cut && end - i <= longest && /^(?:$|"\s*(?:[,}\]]|$))/.test(all.slice(end, end + 20));
      if (!known && !goesOn) return;
      let found = null, lies = false, ends = null;
      const start = TWO.exec(asPath(plain(i, Math.min(end, i + 160)))), others = !start || two.has(start[0]) || names.inside(start[1] + '/x');
      for (let j = i + 1; known && j <= Math.min(end, i + longest) && (others || !found && j <= i + start[1].length + 20); j += 1) {
        if ((j < end && letter(all[j - 1]) && letter(all[j])) || /\s/.test(all[j - 1])) continue;
        const part = plain(i, j), t = asPath(part);
        // The step of a path that goes on is no name by itself: Shut/Seen may be open.
        if (!t || (j < end && GOES_ON_AT.test(all.slice(j - (/[\\/]/.test(all[j - 1]) ? 1 : 0), Math.min(end, j + 8))))) continue;
        if (names.is(t) || names.is(bare(t))) found = { to: j, shut: !(names.open(t) && names.page(part) === 'open') };
        else if (names.open(t)) found = { to: j, shut: false };
        else if (names.inside(t)) lies ||= j <= (ends ??= valueEnd(i, end)); // not what stands behind a comma
        else if (!found && names.letIn(t) && /^(?:$|["'`,|)\]}\\]|\s+[\w-]+:)/.test(all.slice(j, Math.min(end, j + 40)))) found = { to: j, shut: false }; // path:Shut/Seen tag:#new
      }
      // In a closed folder the rest of the path is told by nothing but the end of the value.
      if (lies && !(found && !found.shut)) { const to = Math.max(valueEnd(i, end), found?.to || 0); if (!paths || !leadToOpen(plain(i, to).trim(), names.page)) found = { to, shut: true }; }
      if (goesOn && !found?.shut) {
        const t = asPath(plain(i, end));
        if (t.length >= 3 && names.some((name) => name.startsWith(t))) found = { to: end, shut: true };
      }
      const lineStart = Math.max(from, all.lastIndexOf('\n', i - 1) + 1, (() => { const j = all.lastIndexOf('\\n', i - 1); return j >= from ? j + 2 : from; })());
      const lineBefore = all.slice(lineStart, i);
      const name = found && plain(i, found.to);
      const one = name && !/[\s/\\]|\.[a-z0-9]{2,10}$/i.test(name);
      const quoted = /["'`]$/.test(before);
      if (!found && !paths && OF_A_FILE.test(before)) {
        // "Marigold" says which file is meant, unless an open one is called so.
        const to = quoted ? end : i + /^\S*/.exec(all.slice(i, end))[0].length, t = asPath(plain(i, to));
        if (t.length >= 4 && names.some((name) => name.startsWith(t) && /^[^\p{L}\p{N}/]/u.test(name.slice(t.length)))) found = { to, shut: true };
      } else if (found?.shut && !goesOn) {
        if (paths ? !/[/\\]|\.[a-z0-9]{2,10}$/i.test(name) : one && !(quoted || KEYED.test(before) || inKeyedExpr(lineBefore) || (boxes && (/[[({|>]\s*$/.test(before) || boxes.has(name))))) found = null;
      }
      if (!found) return;
      if (found.shut) (out += all.slice(done, i) + '…'), (done = found.to), said?.add(asPath(name || ''));
      starts.lastIndex = found.to;
      if (found.to >= all.length) starts.lastIndex = all.length;
    }
    /** What stands there, without the \ before a sign. */
    function plain(i, j) { return all.slice(i, j).replace(/\\+(?=[^\p{L}\p{N}\s\\])/gu, ''); }
    function valueEnd(i, end) {
      let deep = 0;
      const quoted = /["'`]/.test(all[i - 1] || '');
      for (let j = i; j < end && !quoted; j += 1) {
        if ('[({'.includes(all[j])) deep += 1;
        else if ('])}'.includes(all[j]) && (deep -= 1) < 0) return j;
        else if (all[j] === ',' && paths) return j;
      }
      return end;
    }
  };

  const drawing = (raw, from, cut) => {
    // Cut short, it may have gone on to say which boxes are links.
    if (!cut && !raw.includes('internal-link')) return raw;
    return sweep(raw, { from, cut, boxes: new Set([...raw.matchAll(LINKED)].flatMap(([, some, one]) => (some ?? one).split(',')).map((one) => one.trim())) });
  };
  text = text
    .replace(ASKED, (raw, fence, kind, asked, at, all) => {
      const from = raw.length - asked.length, cut = !whole && at + raw.length === all.length;
      return /mermaid/i.test(kind) ? drawing(raw, from, cut) : sweep(raw, { from, cut });
    })
    .replace(FRONT, (raw, at, all) => sweep(raw, { paths: true, cut: !whole && at + raw.length === all.length }))
    .replace(ASKS, (raw, at, all) => sweep(raw, { cut: !whole && at + raw.length === all.length }))
    .replace(PROPERTY, function property(raw, key, value) {
      // One that is quoted after words of ours: Quote: "cover: tide.png"
      const [, mark, quoted] = /^(\\?")([\s\S]*)\1$/.exec(value) || [], inner = quoted?.replace(PROPERTY, property);
      if (inner !== quoted) return key + mark + inner + mark;
      // A path, or a list of them; one within a sentence is a word of yours.
      const sent = sweep(value, { paths: true });
      return sent !== value && (/^\[[^\]\n]*\]?$/.test(value) || /^[\s…"'\\]*$/.test(sent)) ? key + sent : raw;
    });
  for (const definition of beside ? beside.matchAll(DEFINITION) : []) defined(definition);
  // First the addresses, which may hold a [[link]] themselves.
  text = text
    .replace(INLINE, (raw, label, url, title) => {
      const found = target(url, title);
      if (!found) return raw;
      const bang = label.startsWith('!') ? '!' : '';
      return `${tells(label.slice(bang.length + 1, -1), found) ? `${bang}[…]` : label}(…)`;
    })
    .replace(DEFINITION, (...match) => {
      const [raw, start = '', label, after, , , end = ''] = match;
      const found = defined(match);
      return found ? `${start}[${found.told ? '…' : label}${after}…${end}` : raw;
    })
    .replace(ADDRESS, (raw, url, title) => (target(url, title) ? '](…)' : raw))
    .replace(ANCHOR, (raw, name, inside, words, cut) => {
      const hidden = tag(name, inside);
      return hidden && tells(words ?? cut, { names: [...inside.matchAll(POINTS)].flatMap(([, , url]) => address(url)?.names || []) }) ? `${hidden}…` : raw;
    })
    .replace(TAG, (raw, name, inside) => tag(name, inside) ?? raw)
    .replace(HTML, (raw, key, url) => (address(url) ? `${key}${quoted(url)}` : raw))
    .replace(WIKI, (raw, bang, inner) => {
      const bar = inner.search(/\\?\|/);
      const found = address(bar < 0 ? inner : inner.slice(0, bar));
      if (!found) return raw;
      const words = bar < 0 ? '' : inner.slice(bar);
      return `${bang}[[…${words && !tells(words.replace(/^\\?\|/, ''), found) ? words : ''}]]`;
    })
    .replace(REFERENCE, (raw, first, words, second, label) => {
      const to = labels.get(fold(label || words));
      // Its definition is not here: then its words are all there is to tell by.
      if (to === undefined) return second && (closed(words) || (label && closed(label))) ? '[…][…]' : raw;
      if (!to) return raw;
      return `${(to.told && !label) || tells(words, to.found) ? '[…]' : first}${label && to.told ? '[…]' : second || ''}`;
    })
    .replace(PAGE_ADDRESS, (raw, at, all) => addressHeld(raw) ?? hideAddress(raw, names, !whole && /^(?:\n|"|<|$)/.test(all.slice(at + raw.length)), said));
  if (EMBEDDED_PAGE_START.test(text)) {
    text = text.replace(WEB_URL, (raw, at, all) => (EMBEDDED_PAGE_START.test(raw) ? hideWebWithPage(raw, names, !whole && /^(?:\n|"|<|$)/.test(all.slice(at + raw.length)), said) : raw));
  }
  text = text
    .replace(CUT_PAGE_START, (raw, dots, rest) => {
      if (within || whole) return raw; // a part of an address, not a text that begins in one
      if (heldIn(rest).length) return addressHeld(rest);
      const there = `obsidian://x?${rest}`;
      const sent = hideAddress(there, names);
      if (sent !== there) return `…${sent.slice('obsidian://…'.length)}`;
      const first = rest.split(/[?&](?=[\w-]+=)/)[0];
      const word = (t) => t.replace(/[^\p{L}\p{N}]+$/u, '');
      return [first, first.replace(/^(?:2?f|5?c|2?0)/i, '')].flatMap((some) => partReadings(some)).map((reading) => word(asPath(reading)))
        .some((t) => t.length >= 3 && names.some((name) => word(name).endsWith(t))) ? `…${rest.slice(first.length)}` : raw;
    });
  text = letGo(text)
    .replace(CUT_END, (raw, inner) => {
      const [target, words] = inner.split(/\\?\|/);
      return (words === undefined && !whole ? begins(target) : closed(target)) ? '[[…' : raw;
    })
    .replace(CUT_START, (raw, edge, inner, at, all) => {
      if (whole || insideLink(all, at + edge.length)) return raw;
      const bar = inner.search(/\\?\|/);
      const target = bar < 0 ? inner : inner.slice(0, bar);
      return ends(target) || says(bar < 0 || target.trim() ? target : inner.slice(bar).replace(/^\\?\|/, '')) ? `${edge}…` : raw;
    })
    .replace(CUT_ADDRESS_END, (raw, url) => ((whole ? closed(url) : begins(url)) ? '](…' : raw))
    .replace(CUT_ADDRESS_START, (raw, edge, url) => (!whole && /[/%]|\.md/i.test(url) && ends(url) ? `${edge}…` : raw))
    .replace(CUT_WORDS, (raw, words, rest = '') => ((rest || !whole) && (says(words) || (!rest && (begins(words) || breaksOff(words)))) ? '[…' : raw))
    // Where the address was hidden, your words for it stay only if they do not say the name.
    .replace(WORDS, (raw, edge, words) => (says(words) || (edge !== '[' && ends(words)) ? `${edge}…` : raw));
  // And the net once more, for a page in a private folder that is not written yet: how far its name goes the rules know better.
  return within || json === 'each' ? text : names.net(text, { folder, whole, said, json: Boolean(json) });
}

/** Every way a link can name something closed: a set with `has`, or null when nothing is closed. */
export async function closedNames(archiveDir) {
  const exclusions = await exclusionsForAgents(archiveDir);
  if (!exclusions.items.length) return null;

  const names = new Set();
  const open = new Set();
  const pages = new Map(); // the whole path of every page → 'closed' or 'open'
  const files = new Set(); // what is no page
  const folders = [], paths = [], shutFolders = []; // the last two are the whole paths, as they are written, also those they had before
  const past = new Set(), pastFolders = new Set(); // these too, to compare
  const add = (name) => { if (typeof name === 'string' && fold(name)) names.add(fold(name)); };
  /** The whole path and every tail of it: a link may give as little as the file's name. */
  const addPath = (rel, into = names, file = true, but = null) => {
    const parts = fold(rel).split('/');
    for (let i = 0; i < parts.length; i++) {
      const tail = parts.slice(i).join('/');
      if (but?.has(tail) || but?.has(bare(tail))) continue;
      into.add(tail);
      into.add(bare(tail));
      if (file && into === names && bare(tail) === tail) files.add(tail);
    }
  };
  /** A book or a manuscript goes by its titles, including earlier ones it had. */
  const formerTitles = await readFormerTitles(archiveDir);
  const newlySeenTitles = new Map();
  const addTitles = async (shelf, id, file) => {
    if (!/^[\w.-]+$/.test(id)) return;
    const meta = await readJsonIfExists(safeResolve(archiveDir, shelf, id, file), null).catch(() => null);
    const cur = [meta?.title, meta?.short].filter((t) => typeof t === 'string' && fold(t)).map((t) => t.trim());
    for (const t of cur) add(t);
    const known = formerTitles[id] || [];
    for (const t of known) add(t);
    const knownSet = new Set(known.map(fold));
    const unseen = cur.filter((t) => !knownSet.has(fold(t)));
    if (unseen.length) newlySeenTitles.set(id, [...(newlySeenTitles.get(id) || []), ...unseen]);
  };

  const closedAt = (rel) => !evaluateAgentAccess(exclusions, rel).allowed || Boolean(matchExclusion(exclusions, `note:${rel}`, { kind: 'linked-note' }));

  let notes = false;
  for (const { ref, label } of exclusions.items) {
    if (ref.startsWith('note-folder:')) {
      notes = true;
      const folder = ref.slice('note-folder:'.length);
      if (folder !== '.') {
        addPath(folder, names, false);
        shutFolders.push(folder);
        // A link may give only the nearest folders.
        const parts = fold(folder).split('/');
        parts.forEach((_, i) => folders.push(parts.slice(i).join('/')));
      }
    } else if (ref.startsWith('note:')) {
      notes = true;
      addPath(ref.slice(5));
      paths.push(ref.slice(5));
    } else if (ref === 'all:notes' || ref === 'all:linked-notes' || ref === 'all:memory') {
      notes = true;
    } else if (ref === 'all:manuscripts') {
      const all = await fs.readdir(safeResolve(archiveDir, 'manuscripts')).catch(() => []);
      for (const id of all) await addTitles('manuscripts', id, 'manuscript.json');
      for (const [id, list] of Object.entries(formerTitles)) {
        if (id.startsWith('ms-')) for (const t of list) add(t);
      }
    } else if (ref.startsWith('w-')) {
      add(label);
      await addTitles('books', ref, 'meta.json');
    } else if (ref.startsWith('ms-') && !ref.includes('/')) {
      add(label);
      await addTitles('manuscripts', ref, 'manuscript.json');
    }
  }
  for (const [id, list] of newlySeenTitles) await rememberFormerTitles(archiveDir, id, list);

  if (notes) {
    // Built first if it is not there, and brought up to date: without the list of notes a closed name would go out.
    const { db } = await ensureNoteIndexReady(archiveDir, { upToDate: true });
    const { former, folders: formerFolders, last, aliases: formerAliases = [] } = await formerNames(archiveDir);
    const gone = new Set(former.filter((x) => !x.here).map((x) => fold(x.was))); // the list may still have them for a moment
    for (const row of db.prepare('SELECT path, aliases_json FROM files').all()) {
      const shut = gone.has(fold(row.path)) || closedAt(row.path);
      addPath(row.path, shut ? names : open);
      if (shut) paths.push(row.path);
      pages.set(fold(row.path), shut ? 'closed' : 'open');
      if (shut && row.aliases_json && row.aliases_json !== '[]') {
        try { JSON.parse(row.aliases_json).forEach((a) => add(String(a))); } catch { /* no aliases then */ }
      }
    }
    // What a private note was called before, unless an open page is called so now.
    // One that went this moment may be that open page, under a name its rule does not know yet.
    for (const rel of last) if (!pages.has(fold(rel)) && !gone.has(fold(rel)) && closedAt(rel)) { addPath(rel); paths.push(rel); }
    for (const a of formerAliases) if (!open.has(fold(a))) add(a);
    for (const { was, now } of former) {
      for (const rel of [was, ...now.filter(closedAt)]) { addPath(rel, names, true, open); if (pages.get(fold(rel)) !== 'open') paths.push(rel); }
      past.add(bare(fold(was)));
    }
    const openPages = [...pages].filter(([, is]) => is === 'open').map(([page]) => page);
    for (const { was } of formerFolders) {
      const before = fold(was);
      if (openPages.some((page) => page.startsWith(`${before}/`))) continue;
      pastFolders.add(before);
      shutFolders.push(was);
      addPath(before, names, false, open);
      const parts = before.split('/');
      parts.forEach((_, i) => folders.push(parts.slice(i).join('/')));
    }
  }

  // You may name a file without its ending.
  for (const file of files) {
    const name = file.replace(ENDING, '');
    for (const one of [name, name.replace(PACKED, '')]) if (!open.has(one)) names.add(one);
  }

  const wasClosed = (rel) => { const name = fold(rel); return past.has(bare(name)) || pastFolders.has(name) || [...pastFolders].some((f) => name.startsWith(`${f}/`)); };
  // A folder that you let be read within a private one is open, also for a page that is not there yet. The nearest one decides.
  const letBe = (exclusions.allow || []).map(({ ref }) => String(ref)).filter((ref) => ref.startsWith('note-folder:')).map((ref) => `${fold(ref.slice('note-folder:'.length))}/`);
  const nearest = (some, name) => Math.max(0, ...some.filter((folder) => name.startsWith(folder)).map((folder) => folder.length)), shutFold = shutFolders.map((folder) => `${fold(folder)}/`);
  const letIn = (name) => {
    if (!letBe.length) return false;
    // The path may begin above your notes: C:/Mine/Shut/Seen/Harbour.md
    const steps = name.split('/'), near = steps.map((_, i) => `${steps.slice(i).join('/')}/`).filter((tail) => nearest(shutFold, tail));
    return near.length > 0 && near.every((tail) => nearest(letBe, tail) > nearest(shutFold, tail));
  };
  const inside = (name) => folders.some((f) => name.startsWith(`${f}/`) || name.includes(`/${f}/`)) && !letIn(name);
  const page = (rel) => pages.get(fold(rel)) || null;
  /** The folders within the private ones, as long as nothing in them is open. */
  const foldersIn = () => {
    const all = new Map(), above = (rel) => rel.split('/').slice(0, -1).map((_, i, steps) => steps.slice(0, i + 1).join('/'));
    for (const rel of paths) for (const folder of above(rel)) if (!all.has(fold(folder)) && inside(`${fold(folder)}/`)) all.set(fold(folder), folder);
    for (const [rel, is] of pages) if (is === 'open') for (const folder of above(rel)) all.delete(folder);
    return [...all.values()];
  };
  /** Whether the page at this whole path, given in every way it may be read, is closed or would be if it were written. */
  const shut = (...ways) => !ways.some((rel) => [rel, `${rel}.md`].some((one) => page(one) === 'open')) && ways.some((rel) => { try { return closedAt(rel) || wasClosed(rel) || shutFolders.some((folder) => fold(folder) === fold(rel)); } catch { return false; } }); // what is no path names nothing
  // Also a note that is not written yet, when the link says it is in a closed folder.
  return {
    /** A text without the paths and the files' names that are left in it, whatever stands around them. */
    net: netOf({ paths: () => paths, folders: () => shutFolders, within: foldersIn, open: (name) => open.has(asPath(name)), opens: () => open, page, shut, letIn: (rel) => letIn(asPath(rel)) }),
    is: (name) => names.has(name),
    /** Whether it is a file and no page. */
    file: (name) => files.has(name),
    /** For a path as it stands or as the last part of an open page's path. */
    open: (name) => open.has(name),
    /** 'closed' or 'open' for the whole path of a page that is there. */
    page,
    has: (name) => names.has(name) || (!open.has(name) && inside(name)),
    /** Whether it lies in a closed folder, by its path alone. */
    inside,
    letIn,
    shut,
    /** Every name, the open ones too. */
    each(tell) { names.forEach(tell); open.forEach(tell); },
    /** For what is left of a cut link, where only part of a name is there to compare. */
    some(test) {
      for (const name of names) if (test(name)) return true;
      return folders.some((f) => test(`${f}/`));
    },
  };
}

/** Whether a text could name a page at all. This only saves the time to look closer: whatever has a bracket, a path, or the ending of a file in it, may. */
const MAY_NAME = /[[\]\\/\u00AD\u200B-\u200F\u2060]|\.[a-z0-9]{1,16}(?![a-z0-9])|(?:inFolder|hasLink|link|file|image|pages?)\(|FROM\s|(?:`{3}|~~~)[ \t]*(?:base|dataview|query|tasks|mermaid)\b|\b(?:href|src|data|poster|cite|action)\s*=|%[0-9a-f]{2}|&(?:[\w-]+=|#x?[0-9a-f]+;|[a-z]{2,6};)/i;

/** The same for a text that may be cut short: one that is long enough to be may break off within a name. */
export const mayName = (text) => MAY_NAME.test(text) || /<[a-z][^<>]*$/i.test(text) || text.length > 120;

/**
 * JSON with each text in it hidden for itself, since in the whole of it nothing says where one ends; also a canvas that
 * is broken. Anything else stays: a line of writing may begin with a bracket too. → [it, whether it is JSON]
 */
function eachText(json, names, { beside, ...how }) {
  if (!/^\uFEFF?\s*(?:\{\s*"|\[\s*[[{"])/.test(json)) return [json, null];
  let is = 'each';
  try { JSON.parse(json.replace(/^\uFEFF/, '')); } catch { if (!/"(?:nodes|edges)"\s*:/.test(json)) return [json, null]; is = 'broken'; }
  const TEXT = /"(?:[^"\\]|\\[\s\S])*"/g, read = (raw) => { try { return JSON.parse(raw); } catch { return ''; } };
  // A definition in one text holds in the others too; each gets those of the labels that stand in it.
  const defined = new Map();
  for (const match of [beside, ...(json.match(TEXT) || []).filter((raw) => raw.includes(']:')).map(read)].join('\n\n').matchAll(DEFINITION)) {
    if (isDefinition(match)) defined.set(fold(match[2]), (defined.get(fold(match[2])) || new Set()).add(match[0]));
  }
  return [json.replace(TEXT, (raw) => {
    const text = MAY_NAME.test(raw) ? read(raw) : '';
    if (!text) return raw;
    const labels = new Set(defined.size ? [...text.matchAll(/\[((?:\\.|[^[\]\\]){1,600})\]/g)].map(([, label]) => fold(label)) : []);
    const sent = hideIn(text, names, { ...how, beside: [...labels].flatMap((label) => [...(defined.get(label) || [])]).join('\n') });
    return sent === text ? raw : JSON.stringify(sent);
  }), is];
}

/** What an agent is sent of one thing of yours: the line that says what it is, and what stands in it. */
const MATERIAL = /(<archive-material ref="[^"]*"[^>]*>\n)([\s\S]*?)(?=(?:\n\nLinks: [^\n]*)?\n<\/archive-material>)/g;

/**
 * `text` with the names in `names` (what `closedNames` answered) hidden: for what is searched, before it is searched. A title
 * goes with the text it stands over as `beside`: that says what a [label] in it points at. `whole`: nothing was cut from it.
 * `folder`: where the note lies whose text it is.
 */
export function withoutNames(names, text, { beside = '', whole = false, folder = null } = {}) {
  if (!names || typeof text !== 'string' || !MAY_NAME.test(text)) return text;
  const how = { beside, whole, folder };
  let out = '', last = 0;
  // In an answer a canvas, or a part of one, stands within such lines: "Shut\notes.md" in it is two lines of a card, and no path.
  for (const { index, 1: line, 2: its } of text.matchAll(MATERIAL)) {
    const [each, json] = eachText(its, names, how), at = index + line.length;
    if (!json && !/^[^"]*"[^"]*\.canvas"/i.test(line)) continue;
    out += hideIn(text.slice(last, at), names, { ...how, beside: `${beside}\n\n${its}` }) + hideIn(each, names, { ...how, json: json || 'broken' });
    last = at + its.length;
  }
  if (last) return out + hideIn(text.slice(last), names, how);
  const [each, json] = eachText(text, names, how);
  return hideIn(each, names, { ...how, json });
}

/**
 * `text` as it may leave for an agent. `typed` is what you typed to the agent in this very question: it goes as you
 * typed it, since you chose to say it.
 */
export async function hideClosedNames(archiveDir, text, { typed = '', whole = false } = {}) {
  if (typeof text !== 'string' || !MAY_NAME.test(text)) return text;
  const names = await closedNames(archiveDir);
  if (!names) return text;
  // Your question as you typed it, not the same words found inside a link.
  let at = typed ? text.lastIndexOf(typed) : -1;
  const inLink = (i) => [['[[', ']]'], ['](', ')']].some(([from, to]) => {
    const open = text.lastIndexOf(from, i - 1);
    return open >= 0 && open > text.lastIndexOf(to, i - 1) && open > text.lastIndexOf('\n', i - 1);
  });
  while (at >= 0 && inLink(at)) at = at > 0 ? text.lastIndexOf(typed, at - 1) : -1;
  if (at < 0) return withoutNames(names, text, { whole });
  return hideIn(text.slice(0, at), names) + typed + hideIn(text.slice(at + typed.length), names);
}
