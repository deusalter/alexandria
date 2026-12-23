// What you closed to agents is not named to them either: a link to it in an open note goes as [[…]], with the words
// you gave the link kept. Applied where text leaves for an agent: the prompt and the MCP answers.
import fs from 'node:fs/promises';

import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { ensureNoteIndexReady } from '../notes/index-db.mjs';
import { evaluateAgentAccess } from '../notes/privacy.mjs';
import { getExclusions, matchExclusion } from './privacy.mjs';

/** Names are compared without regard to case, accents, spacing or the way the accents are written. */
const fold = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const bare = (s) => s.replace(/\.(md|markdown)$/, '');

const WIKI = /(!?)\[\[((?:[^[\]]|\\n){1,600})\]\]/g;
const INLINE = /(!?\[(?:[^[\]]|\[[^[\]]*\]){0,600}\])\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\s*\)/g;
/** An address whose link words were cut off before it. */
const ADDRESS = /\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\s*\)/g;
const DEFINITION = /^([ \t]{0,3}\[[^\]\n]+\]:[ \t]*)(<[^<>\n]*>|\S+)/gm;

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
const WORDS = new RegExp(String.raw`(\[|${EDGE})(${CUT}[^[\]\n"<>]){1,600})(?=\]\((?:<?(?:obsidian|file):\/\/)?…)`, 'gi');
/** `](path/Na` and `th/Name.md)`. */
const CUT_ADDRESS_END = new RegExp(String.raw`\]\(\s*<?(${CUT}[^()\n"<>]){1,600})>?${STOP}`, 'g');
const CUT_ADDRESS_START = new RegExp(String.raw`(${EDGE}\]?\(?<?)(${CUT}[^()[\]\n"<>]){1,600})(?=>?(?:\s+"[^"\n]*")?\))`, 'g');

const decoded = (t) => { try { return decodeURIComponent(t); } catch { return t; } }; // a lone % is part of the name

/** A link's target as a name: no heading, no %20, no ./ before it. */
function targetName(target) {
  const t = String(target).replace(/\\n|\r?\n[ \t]*/g, ' ').replace(/[#^][\s\S]*$/, '');
  return fold(decoded(t)).replace(/\\/g, '/').replace(/^(\.{0,2}\/)+/, '').replace(/\/+$/, '');
}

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

/** An address that opens a page in Obsidian, or its file, says the page's name: `obsidian://open?vault=Mine&file=Diary%2FMarch`. */
const PAGE_ADDRESS = /(?:obsidian|file):\/\/[^\s<>"]+/gi;

/** What such an address names, as it may have been written: with a + for a space, or encoded twice. */
function addressed(address) {
  const [, app, rest] = /^\s*(obsidian|file):\/\/(.*)$/is.exec(address) || [];
  if (!app) return [];
  const [, before, asked = ''] = /^([^?#]*)(?:\?([\s\S]*))?$/.exec(rest) || [null, rest];
  // Whatever it asks for may be a page (file, path, name, query …), but for the vault it stands in.
  const all = app.toLowerCase() === 'file' ? [before] : [
    ...asked.split('&').map((part) => /^(?:amp;)?(?!vault=)[^=]*=([\s\S]+)$/i.exec(part)?.[1]),
    /^vault\/[^/]+\/([\s\S]+)$/i.exec(before)?.[1] || /^\/([\s\S]+)$/.exec(before)?.[1],
  ];
  return [...new Set(all.filter(Boolean).flatMap((to) => [to, to.replace(/\+/g, ' ')]).flatMap((t) => [decoded(t), decoded(decoded(t))]))];
}

/** Whether what an address names is 'closed' or 'open', by as much of its path as is known here; null for neither. */
function addressState(names, address) {
  let open = false;
  for (const to of addressed(address)) {
    if (names.is(fold(to))) return 'closed';
    const parts = targetName(to).split('/');
    for (let i = 0; i < parts.length; i += 1) {
      const tail = parts.slice(i).join('/');
      if (tail && (names.has(tail) || names.has(bare(tail)))) return 'closed';
      if (tail && (names.open(tail) || names.open(bare(tail)))) { open = true; break; }
    }
  }
  return open ? 'open' : null;
}

/**
 * Where the name in an address ends, if what it names is closed; -1 if not. The end is not marked: whatever stands there
 * may belong to the name or to the sentence. So the longest beginning that names a page decides.
 */
function closedUntil(names, raw) {
  const ends = [raw.length];
  // Not where the path goes on: a folder on the way is not what it points at.
  for (let i = raw.length - 1; i > 0; i -= 1) if (!/[a-z0-9]/i.test(raw[i]) && !/^(?:\/|%2f|%5c)[a-z0-9%]/i.test(raw.slice(i, i + 4))) ends.push(i);
  for (const end of ends.slice(0, 1000)) {
    const is = addressState(names, raw.slice(0, end)), escaped = /^(?:%[0-9a-f]{2}[a-z0-9]*)+/i.exec(raw.slice(end))?.[0] || '';
    if (is === 'closed') return end + escaped.length;
    if (is === 'open' && !escaped) return -1;
  }
  return -1;
}

/** A page's address in a text, without the name if the page is closed. */
function hideAddress(raw, names) {
  const scheme = /^[a-z]+:\/\//i.exec(raw)[0];
  const end = closedUntil(names, raw);
  if (end > 0) return `${scheme}…${raw.slice(end)}`;
  // Cut short, it may be the beginning of a name.
  const cut = /^([\s\S]*?)(?:%[0-9a-f]?)?(?:…|\.\.\.)/i.exec(raw)?.[1];
  const starts = cut && addressed(cut).some((to) => { const t = targetName(to); return Boolean(t) && names.some((name) => name.startsWith(t) || t.split('/').some((_, i, all) => i > 0 && name.startsWith(all.slice(i).join('/')))); });
  return starts ? `${scheme}…` : raw;
}

/** Whether `target`, as a link or a canvas gives it, names something closed. `names` is what `closedNames` answered. */
export function namesClosed(names, target) {
  const t = targetName(target);
  // A title first, as it stands or without its heading: it may hold a # or begin like an address ("Data: a diary").
  if (names.is(fold(target)) || names.is(t)) return true;
  if (/^\s*(?:obsidian|file):\/\//i.test(target)) return closedUntil(names, target.trim()) > 0;
  // A web address is no name of yours, whatever its path says.
  if (/^\s*(?:[a-z][a-z0-9+.-]*:\/\/|(?:mailto|tel|data):)/i.test(target)) return false;
  return Boolean(t) && (names.has(t) || names.has(bare(t)));
}

/** The text with every link to a closed name hidden. `names` is what `closedNames` answered. */
function hideIn(text, names) {
  const closed = (target) => namesClosed(names, target);
  const address = (url) => closed(url.replace(/^<|>$/g, ''));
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
  return text
    .replace(WIKI, (raw, bang, inner) => {
      const [target, words] = inner.split(/\\?\|/);
      if (!closed(target)) return raw;
      return words && closed(words) ? `${bang}[[…]]` : hiddenLink(raw);
    })
    .replace(INLINE, (raw, label, url) => {
      if (!address(url)) return raw;
      const bang = label.startsWith('!') ? '!' : '';
      return closed(label.slice(bang.length + 1, -1)) ? `${bang}[…](…)` : hiddenLink(raw);
    })
    .replace(DEFINITION, (raw, label, url) => (address(url) ? `${label}…` : raw))
    .replace(ADDRESS, (raw, url) => (address(url) ? '](…)' : raw))
    .replace(PAGE_ADDRESS, (raw) => hideAddress(raw, names))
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
    // Built first if it is not there: without the list of notes a closed name would go out.
    const { db } = await ensureNoteIndexReady(archiveDir);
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

  // Also a note that is not written yet, when the link says it is in a closed folder.
  return {
    is: (name) => names.has(name),
    /** For a path as it stands or as the last part of an open page's path. */
    open: (name) => open.has(name),
    /** 'closed' or 'open' for the whole path of a page that is there. */
    page: (rel) => pages.get(fold(rel)) || null,
    has: (name) => names.has(name)
      || (!open.has(name) && folders.some((f) => name.startsWith(`${f}/`) || name.includes(`/${f}/`))),
    /** For what is left of a cut link, where only part of a name is there to compare. */
    some: (test) => [...names].some(test) || folders.some((f) => test(`${f}/`)),
  };
}

const MAY_NAME = /\[|\]|\.md\b|(?:obsidian|file):\/\//i;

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
