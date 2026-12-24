// What you closed to agents is not named to them either: a link to it in an open note goes as [[…]], with the words
// you gave the link kept. Applied where text leaves for an agent: the prompt and the MCP answers.
import fs from 'node:fs/promises';

import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { ensureNoteIndexReady } from '../notes/index-db.mjs';
import { evaluateAgentAccess } from '../notes/privacy.mjs';
import { getExclusions, matchExclusion } from './privacy.mjs';

/** Names are compared without regard to case, accents, spacing, signs that show nothing, or the way the accents are written. */
const fold = (s) => String(s).normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const bare = (s) => s.replace(/\.(md|markdown)$/, '');

const WIKI = /(!?)\[\[((?:[^[\]]|\\n){1,600})\]\]/g;
const INLINE = /(!?\[(?:[^[\]]|\[[^[\]]*\]){0,600}\])\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g;
/** An address whose link words were cut off before it. */
const ADDRESS = /\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g;
const DEFINITION = /^([ \t]{0,3}\[)([^\]\n]+)(\]:[ \t]*)(<[^<>\n]*>|\S+)([ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?/gm;
/** A link written as HTML: the whole of it, or what a cut left. */
const TAG = /<([a-z]+)\b[^<>]*?\s((?:href|src)\s*=\s*)(\\?"[^"\n]*"|'[^'\n]*'|[^\s"'<>]+)[^<>]*>(?:([^<>]{1,600})(?=<\/a>))?/gi;
const HTML = /\b((?:href|src)\s*=\s*)(\\?"[^"\n]*"|'[^'\n]*'|[^\s"'<>]+)/gi;

// What is left of a link when a text is cut short inside it. Snippets and excerpts are cut in many places, before
// they reach the gate.
const CUT = String.raw`(?:(?!\\n|…|\.\.\.)`;
const EDGE = String.raw`(?:^|\n|\\n|…|\.\.\.|"|>)`;
const STOP = String.raw`(?=\\n|\n|…|\.\.\.|"|<|$)`;
/** `[[Na` with its end cut off. */
const CUT_END = new RegExp(String.raw`\[\[(?![^[\]\n]{0,600}\]\])(${CUT}[^[\]\n"<]){1,600})`, 'g');
/** `me]]` with its beginning cut off. */
const CUT_START = new RegExp(String.raw`(${EDGE}\[?)(${CUT}[^[\]\n"<>]){1,600})(?=\]\])`, 'g');
/** `[Na` cut inside the words of a link. */
const CUT_WORDS = new RegExp(String.raw`(?<!\[)\[(?!\[)(${CUT}[^[\]\n"<]){4,600}?)(\]?\(?<?[./]*)${STOP}`, 'g');
/** The words of a link whose address was hidden, with their `[` or cut off before it. */
const WORDS = new RegExp(String.raw`(\[|${EDGE})(${CUT}[^[\]\n"<>]){1,600})(?=\]\((?:<?(?:obsidian|file):\/*)?…)`, 'gi');
/** `](path/Na` and `th/Name.md)`. */
const CUT_ADDRESS_END = new RegExp(String.raw`\]\(\s*<?(${CUT}[^()\n"<>]){1,600})>?${STOP}`, 'g');
const CUT_ADDRESS_START = new RegExp(String.raw`(${EDGE}\]?\(?<?)(${CUT}[^()[\]\n"<>]){1,600})(?=>?(?:\s+"[^"\n]*")?\))`, 'g');

// What a note asks of others in a block of its own: a base, a query, tasks, dataview, a drawing whose boxes are links.
// There a folder or a page is named without a link, in quotation marks or after a word like path:.
// In JSON a new line is \n, and the first word after it begins there.
/** Such a block to its end, or as far as it goes. */
const ASKED = /(```+|~~~+)[ \t]*(base|dataview(?:js)?|query|tasks|mermaid)\b([\s\S]*?)(?=(?:\n|\\n)[ \t>]*\1|$)/gi;
/** What one asks of a file, in a line of writing or where the rest of the block was cut off. */
const ASKS = /(?:\b|(?<=\\n))(?:(?:inFolder|hasLink|link|file|image|pages?)\(\s*|file\.(?:path|name|basename|folder|link|links|embeds)\b[^"'\n]{0,40}|FROM\s+-?\(?)(?:\\?"(?:(?!\\?")[^\n]){1,600}(?:\\?")?|'[^'\n]{1,600}'?)/g;
const QUOTED = /(\\?")((?:(?!\\?")[^\n]){1,600})(\\?"|$)|(')([^'\n]{1,600})('|$)/g;
/** The same without quotation marks: path:Diary, "path includes Diary", the name of a view. */
const AFTER = /((?:\b|(?<=\\n))(?:(?:path|file|filename|folder|root|section|heading|content|line|block|name|displayName):[ \t]*|(?:path|filename|folder|root|heading|description)[ \t]+(?:does not include|includes?|regex (?:matches|does not match))[ \t]+))([^\s"'(\\](?:(?!\\n|\\?")[^\n"'()]){0,300})/gi;
/** The words in a box of a drawing, and the names of the boxes that are links. */
const BOX = /([[({|>]\s*\\?"?)((?:(?!\\n|\\?")[^\n[\](){}|"]){1,600})(?=\\?"?\s*(?:[\])}|]|$))/g;
const LINKED = /(?:\b|(?<=\\n))class[ \t]+((?:(?!\\n)[^\n;]){1,300}?)[ \t]+internal-link\b|([^\s;&[\](){}|"]{1,300})(?:[[({][^\n]{0,600}?[\])}])?:::internal-link\b/g;
/** A property, or one of its list, that is a path or a file. */
const PROPERTY = /((?:^|\n|\\n|")[ \t]*(?:-[ \t]+|[^\s:"'\\#>[\]-][^\n:"\\[\]]{0,60}:[ \t]+)(?:\\?"|')?)((?:(?!\\n)[^\n"'\\[\]:]){0,300}(?:\/(?:(?!\\n)[^\n"'\\[\]:/]){1,300}|\.[a-z][a-z0-9]{1,9}))(?=\\?"|'|[ \t]*(?:\\n|\r?\n|$))/gi;

/** Without %20 and its like. A lone % is part of the name. */
const decoded = (t) => t.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replace(/%/g, ''), 'hex').toString('utf8'));

/** A link's target as a name: no heading, no %20, no ./ before it. */
function targetName(target) {
  const t = String(target).replace(/\\n|\r?\n[ \t]*/g, ' ').replace(/[#^][\s\S]*$/, '');
  return asPath(decoded(t));
}
const asPath = (t) => fold(t).replace(/[\\/]+/g, '/').replace(/^(?:\.{0,2}\/)+/, '').replace(/\/+$/, '');

/** Whether your words for a link spell out the name of what it points at. */
function spells(words, target) {
  const name = bare(targetName(target).split('/').pop());
  return Boolean(name) && fold(words).includes(name);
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
/** The end of such an address, where a text begins in the middle of one. */
const CUT_PAGE_START = /^((?:…|\.\.\.)?)(?!(?:https?|ftp):\/\/)([^\s<>"()[\]…]*(?:%[0-9a-f]{2}|[?&][\w-]+=)[^\s<>"]*)/i;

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
    ...keys.filter((key) => decoded(key[1]).toLowerCase() !== 'vault')
      .map((key) => [start + key.index + key[0].length, start + (keys[keys.indexOf(key) + 1]?.index ?? address.length - start)]),
  ].filter(([from, to]) => to > from);
}

/** A part of an address as it may be meant: encoded once or more, with a + for a space, with a \ before a sign. */
function readings(part) {
  const all = new Set();
  const plain = part.replace(/&amp;/gi, '&').replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (raw, hex, dec) => {
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : raw;
  });
  for (let t of [plain, plain.replace(/\+/g, ' '), plain.replace(/\\(?=[^\p{L}\p{N}\\])/gu, '')]) {
    for (let n = 0; n < 4 && !all.has(t); n += 1) {
      all.add(t);
      t = decoded(t);
    }
  }
  return [...all];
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
  const all = readings(part);
  const of = (some) => {
    const found = some.map((reading) => named(names, reading)).filter(Boolean);
    return ['closed', 'open', 'folder'].map((is) => found.find((one) => one.is === is)).find(Boolean) || null;
  };
  // Then without what a search puts before a name: file:, a quotation mark.
  return of(all) || of(all.map((reading) => reading.replace(/^(?:[^\p{L}\p{N}]|(?:file|path):)+/iu, '')));
}

/** Where a path goes on, and where a step of it has ended. */
const STEP = /(?:[\\/]|%(?:25)*(?:2f|5c))$/i;
const GOES_ON = /^(?:[\\/]|%(?:25)*(?:2f|5c))[^\p{L}\p{N}%]*[\p{L}\p{N}%]/iu;

/**
 * How far the name of something closed goes in a part of an address: { end, name }, or null. The end of a name is not
 * marked: whatever stands there may belong to it or to the sentence. So the longest beginning that names a page decides.
 */
function closedIn(names, part) {
  const ends = [part.length]; // the longest first
  for (let i = part.length - 1; i > 0; i -= 1) {
    // Not where the path goes on: a folder on the way is not what it points at.
    if (!/[a-z0-9]/i.test(part[i]) && (!GOES_ON.test(part.slice(i, i + 40)) || part.startsWith('\\n', i))) ends.push(i);
  }
  if (ends.length > 40) {
    const said = readings(part).map((reading) => asPath(reading)).join('\n');
    if (!names.some((name) => said.includes(name.replace(/\/$/, '')))) return null;
    if (ends.length > 1000) return { end: part.length, name: '' };
  }
  let folder = null;
  for (const end of ends) {
    const found = namedBy(names, part.slice(0, end));
    const rest = part.slice(end);
    const escaped = /^(?:%[0-9a-f]{2}[a-z0-9]*)+/i.exec(rest)?.[0] || '';
    // In a closed folder, what follows the folder's own name is still a name.
    if (found?.is === 'closed' && folder && (!names.inside(found.name) || GOES_ON.test(rest) || STEP.test(part.slice(0, end)))) return folder;
    if (found?.is === 'closed') return { end: end + escaped.length, name: found.name };
    if (found?.is === 'folder') folder ||= { end: part.length, name: found.name };
    // In a closed folder only a sign that ends a sentence shows that the name of an open page ends here.
    const ended = folder && !/^(?:\\n|[^\p{L}\p{N}\x00-\x7f])/u.test(rest) ? rest : escaped;
    if (found?.is === 'open' && !/[\p{L}\p{N}]/u.test(decoded(ended))) return null;
  }
  // A text it brings along may hold a link.
  if (!folder && readings(part).some((reading) => MAY_NAME.test(reading) && hideIn(reading, names, { within: true }) !== reading)) return { end: part.length, name: '' };
  return folder;
}

/** Whether what is left of a name in an address that was cut short could be the beginning of a closed one. */
function beginsIn(names, part, cutHere) {
  const could = (left, least) => readings(left.replace(/(?:%(?:25)*[0-9a-f]?)$/i, '')).some((reading) => {
    const steps = asPath(reading.replace(/\uFFFD+$/, '')).split('/');
    return steps.some((_, i) => {
      const tail = steps.slice(i).join('/');
      return tail.length >= least && names.some((name) => name.startsWith(tail));
    });
  });
  const [left] = part.split(/…|\.\.\./);
  if (left.length < part.length) return could(left, 1);
  // Not marked as cut: then only what names no page of yours, and says enough of the name to tell it.
  const line = part.split('\\n')[0];
  return (cutHere || line.length < part.length) && namedBy(names, line)?.is !== 'open' && could(line, 4);
}

/** What an address says of something closed: { from, to, last, name }, or null. */
function closedPart(names, address, cutHere = false) {
  const parts = partsOf(address);
  let found = null;
  for (const [from, to] of parts) {
    const last = to === parts.at(-1)[1];
    const closed = closedIn(names, address.slice(from, to));
    if (closed) found = { from, to: from + closed.end, last, name: closed.name };
    else if (beginsIn(names, address.slice(from, to), cutHere && last)) found = { from, to: address.length, last, name: '' };
  }
  return found;
}

/** A page's address in a text, without the name if the page is closed. */
function hideAddress(raw, names, cutHere) {
  const found = closedPart(names, raw, cutHere);
  if (!found) return raw;
  return `${SCHEME.exec(raw)[0]}…${found.last ? raw.slice(found.to) : /[^\p{L}\p{N}]*$/u.exec(raw)[0]}`;
}

/** What `target`, as a link or a canvas gives it, says of something closed: { name }, or null. */
function closedTarget(names, target) {
  const t = targetName(target);
  // A title first, as it stands or without its heading: it may hold a # or begin like an address ("Data: a diary").
  if (names.is(fold(target)) || names.is(t)) return { name: t };
  if (SCHEME.test(target)) return closedPart(names, target.trim());
  // A web address is no name of yours, whatever its path says.
  if (/^\s*(?:[a-z][a-z0-9+.-]*:\/\/|(?:mailto|tel|data):)/i.test(target)) return null;
  if (t && (names.has(t) || names.has(bare(t)))) return { name: t };
  const plain = String(target).replace(/\\(?=[^\p{L}\p{N}\\])/gu, '');
  return plain === String(target) ? null : closedTarget(names, plain);
}

/** Whether `target` names something closed. `names` is what `closedNames` answered. */
export const namesClosed = (names, target) => Boolean(closedTarget(names, target));

/** The text with every link to a closed name hidden. `names` is what `closedNames` answered. */
function hideIn(text, names, { within = false } = {}) {
  const closed = (target) => namesClosed(names, target);
  const address = (url) => closedTarget(names, url.replace(/^\\?["'<]|\\?["'>]$/g, ''));
  /** Whether your words for a link say the name it was closed for. */
  const tells = (words, { name }) => closed(words) || (name && fold(words).includes(bare(name.split('/').pop())));
  const labels = [];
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
    return closed(w) || names.some((name) => {
      const file = bare(name.replace(/\/$/, '').split('/').pop());
      return file.length >= 4 && w.includes(file);
    });
  };
  /** Whether the words of a link break off partway through a closed name, after words of your own. */
  const breaksOff = (words) => {
    const w = fold(words).replace(/\.\.\.$/, '').trim();
    return [...w.matchAll(/(?<![\p{L}\p{N}])[\p{L}\p{N}]/gu)]
      .some(({ index }) => w.length - index >= 4 && names.some((name) => name.startsWith(w.slice(index))));
  };
  /** Whether something asked for says a closed name, or begins one. */
  const asksFor = (said) => {
    const w = said.replace(/^[\s"'\\/-]+|[\s"'\\]+$/g, '');
    return closed(w) || says(w) || (fold(w).length >= 4 && begins(w));
  };
  const unquoted = (asked) => asked.replace(QUOTED, (raw, a, one, b, c, two, d) => (asksFor(one ?? two) ? `${a ?? c}…${b ?? d}` : raw));
  /** What stands after path: goes as far as the name does. The rest of the line is asked of something else. */
  const unnamed = (asked) => asked.replace(AFTER, (raw, key, said) => {
    const ends = [...said.matchAll(/(?=\s|$)/g)].map((m) => m.index).filter(Boolean).slice(0, 24);
    const end = ends.find((i) => closed(said.slice(0, i))) ?? ends.find((i) => asksFor(said.slice(0, i)));
    return end === undefined ? raw : `${key}…${said.slice(end)}`;
  });
  const undrawn = (drawing, cut) => {
    // Cut short, it may have gone on to say which boxes are links.
    if (!cut && !drawing.includes('internal-link')) return drawing;
    const links = [...drawing.matchAll(LINKED)].flatMap(([, some, one]) => (some ?? one).split(',')).map((one) => one.trim()).filter((one) => one && asksFor(one));
    const boxes = drawing.replace(BOX, (raw, open, said) => (asksFor(said) ? `${open}…` : raw));
    return links.reduce((all, one) => all.replaceAll(one, '…'), boxes);
  };
  text = text
    .replace(ASKED, (raw, fence, kind, asked, at, all) => (/mermaid/i.test(kind) ? undrawn(raw, at + raw.length === all.length) : unnamed(unquoted(raw))))
    .replace(ASKS, unquoted)
    .replace(PROPERTY, (raw, key, to) => (closed(to) ? `${key}…` : raw));
  return text
    .replace(WIKI, (raw, bang, inner) => {
      const [target, words] = inner.split(/\\?\|/);
      if (!closed(target)) return raw;
      return words && closed(words) ? `${bang}[[…]]` : hiddenLink(raw);
    })
    .replace(INLINE, (raw, label, url) => {
      const found = address(url);
      if (!found) return raw;
      const bang = label.startsWith('!') ? '!' : '';
      return tells(label.slice(bang.length + 1, -1), found) ? `${bang}[…](…)` : hiddenLink(raw);
    })
    .replace(DEFINITION, (raw, before, label, after, url) => {
      // The words of a footnote are words, unless they are a path.
      const found = label.startsWith('^') && !/[/%]|\.md\b/i.test(url) ? null : address(url);
      if (!found) return raw;
      const told = tells(label, found);
      if (told) labels.push(label);
      return `${before}${told ? '…' : label}${after}…`;
    })
    .replace(/(?<!\[)\[([^[\]]{1,600})\](?!\])/g, (raw, label) => (labels.some((l) => fold(l) === fold(label)) ? '[…]' : raw))
    .replace(ADDRESS, (raw, url) => (address(url) ? '](…)' : raw))
    .replace(TAG, (raw, tag, key, url, words = '') => {
      const found = address(url);
      return found ? `<${tag} ${key}${quoted(url)}>${words && tells(words, found) ? '…' : words}` : raw;
    })
    .replace(HTML, (raw, key, url) => (address(url) ? `${key}${quoted(url)}` : raw))
    .replace(PAGE_ADDRESS, (raw, at, all) => hideAddress(raw, names, /^(?:\n|"|<|$)/.test(all.slice(at + raw.length))))
    .replace(CUT_PAGE_START, (raw, dots, rest) => {
      if (within) return raw; // a part of an address, not a text that begins in one
      const whole = `obsidian://x?${rest}`;
      const sent = hideAddress(whole, names);
      if (sent !== whole) return `…${sent.slice('obsidian://…'.length)}`;
      const first = rest.split(/[?&](?=[\w-]+=)/)[0];
      const word = (t) => t.replace(/[^\p{L}\p{N}]+$/u, '');
      return [first, first.replace(/^(?:2?f|5?c|2?0)/i, '')].flatMap(readings).map((reading) => word(asPath(reading)))
        .some((t) => t.length >= 3 && names.some((name) => word(name).endsWith(t))) ? `…${rest.slice(first.length)}` : raw;
    })
    .replace(CUT_END, (raw, inner) => {
      const [target, words] = inner.split(/\\?\|/);
      return (words === undefined ? begins(target) : closed(target)) ? '[[…' : raw;
    })
    .replace(CUT_START, (raw, edge, inner, at, all) => {
      if (insideLink(all, at + edge.length)) return raw;
      const bar = inner.search(/\\?\|/);
      const target = bar < 0 ? inner : inner.slice(0, bar);
      return ends(target) || says(bar < 0 || target.trim() ? target : inner.slice(bar).replace(/^\\?\|/, '')) ? `${edge}…` : raw;
    })
    .replace(CUT_ADDRESS_END, (raw, url) => (begins(url) ? '](…' : raw))
    .replace(CUT_ADDRESS_START, (raw, edge, url) => (/[/%]|\.md/i.test(url) && ends(url) ? `${edge}…` : raw))
    .replace(CUT_WORDS, (raw, words, rest) => (says(words) || (!rest && (begins(words) || breaksOff(words))) ? '[…' : raw))
    // Where the address was hidden, your words for it stay only if they do not say the name.
    .replace(WORDS, (raw, edge, words) => (says(words) || (edge !== '[' && ends(words)) ? `${edge}…` : raw));
}

/** Every way a link can name something closed: a set with `has`, or null when nothing is closed. */
export async function closedNames(archiveDir) {
  const exclusions = await getExclusions(archiveDir);
  if (!exclusions.items.length) return null;

  const names = new Set();
  const open = new Set();
  const pages = new Map(); // the whole path of every page → 'closed' or 'open'
  const folders = [];
  const add = (name) => { if (typeof name === 'string' && fold(name)) names.add(fold(name)); };
  /** The whole path and every tail of it: a link may give as little as the file's name. */
  const addPath = (rel, into = names) => {
    const parts = fold(rel).split('/');
    for (let i = 0; i < parts.length; i++) {
      const tail = parts.slice(i).join('/');
      into.add(tail);
      into.add(bare(tail));
    }
  };
  /** A book or a manuscript goes by its titles. */
  const addTitles = async (shelf, id, file) => {
    if (!/^[\w.-]+$/.test(id)) return;
    const meta = await readJsonIfExists(safeResolve(archiveDir, shelf, id, file), null).catch(() => null);
    add(meta?.title);
    add(meta?.short);
  };

  let notes = false;
  for (const { ref, label } of exclusions.items) {
    if (ref.startsWith('note-folder:')) {
      notes = true;
      const folder = ref.slice('note-folder:'.length);
      if (folder !== '.') {
        addPath(folder);
        // A link may give only the nearest folders.
        const parts = fold(folder).split('/');
        parts.forEach((_, i) => folders.push(parts.slice(i).join('/')));
      }
    } else if (ref.startsWith('note:')) {
      notes = true;
      addPath(ref.slice(5));
    } else if (ref === 'all:notes' || ref === 'all:linked-notes' || ref === 'all:memory') {
      notes = true;
    } else if (ref === 'all:manuscripts') {
      const all = await fs.readdir(safeResolve(archiveDir, 'manuscripts')).catch(() => []);
      for (const id of all) await addTitles('manuscripts', id, 'manuscript.json');
    } else if (ref.startsWith('w-')) {
      add(label);
      await addTitles('books', ref, 'meta.json');
    } else if (ref.startsWith('ms-') && !ref.includes('/')) {
      add(label);
      await addTitles('manuscripts', ref, 'manuscript.json');
    }
  }

  if (notes) {
    // Built first if it is not there, and brought up to date: without the list of notes a closed name would go out.
    const { db } = await ensureNoteIndexReady(archiveDir, { upToDate: true });
    for (const row of db.prepare('SELECT path, aliases_json FROM files').all()) {
      const shut = !evaluateAgentAccess(exclusions, row.path).allowed
        || matchExclusion(exclusions, `note:${row.path}`, { kind: 'linked-note' });
      addPath(row.path, shut ? names : open);
      pages.set(fold(row.path), shut ? 'closed' : 'open');
      if (shut && row.aliases_json && row.aliases_json !== '[]') {
        try { JSON.parse(row.aliases_json).forEach((a) => add(String(a))); } catch { /* no aliases then */ }
      }
    }
  }

  const inside = (name) => folders.some((f) => name.startsWith(`${f}/`) || name.includes(`/${f}/`));
  // Also a note that is not written yet, when the link says it is in a closed folder.
  return {
    is: (name) => names.has(name),
    /** For a path as it stands or as the last part of an open page's path. */
    open: (name) => open.has(name),
    /** 'closed' or 'open' for the whole path of a page that is there. */
    page: (rel) => pages.get(fold(rel)) || null,
    has: (name) => names.has(name) || (!open.has(name) && inside(name)),
    /** Whether it lies in a closed folder, by its path alone. */
    inside,
    /** For what is left of a cut link, where only part of a name is there to compare. */
    some(test) {
      for (const name of names) if (test(name)) return true;
      return folders.some((f) => test(`${f}/`));
    },
  };
}

const MAY_NAME = /(?:inFolder|hasLink|link|file|image|pages?)\(|file\.\w|FROM\s|(?:`{3}|~~~)[ \t]*(?:base|dataview|query|tasks|mermaid)\b|(?:[^\s:]:|(?:^|\n|\\n|")[ \t]*-)[ \t]+[^\n]{0,300}(?:\/|\.[a-z][a-z0-9]{1,9}\b)|\[|\]|\.md\b|obsidian:|file:\/|\b(?:href|src)\s*=|%[0-9a-f]{2}|&[\w-]+=/i;

/** Whether a text may name a page at all. */
export const mayName = (text) => MAY_NAME.test(text);

/** `text` with the names in `names` (what `closedNames` answered) hidden: for what is searched, before it is searched. */
export const withoutNames = (names, text) => (names && typeof text === 'string' && MAY_NAME.test(text) ? hideIn(text, names) : text);

/**
 * `text` as it may leave for an agent. `typed` is what you typed to the agent in this very question: it goes as you
 * typed it, since you chose to say it.
 */
export async function hideClosedNames(archiveDir, text, { typed = '' } = {}) {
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
  if (at < 0) return hideIn(text, names);
  return hideIn(text.slice(0, at), names) + typed + hideIn(text.slice(at + typed.length), names);
}
