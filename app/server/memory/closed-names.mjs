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
const WORDS = new RegExp(String.raw`(\[|${EDGE})(${CUT}[^[\]\n"<>]){1,600})(?=\]\(…)`, 'g');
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

/** An address that opens a note in Obsidian says the note's name: `obsidian://open?vault=Mine&file=Diary%2FMarch`. */
const APP_ADDRESS = /obsidian:\/\/[^\s<>"')\]]+/gi;
const appTarget = (address) => /^\s*obsidian:\/\/[^?#]*\?(?:[^#]*&)?(?:file|path|filepath|filename)=([^&#]+)/i.exec(address)?.[1].replace(/\+/g, ' ');

/** Whether `target`, as a link or a canvas gives it, names something closed. `names` is what `closedNames` answered. */
export function namesClosed(names, target) {
  const t = targetName(target);
  // A title first, as it stands or without its heading: it may hold a # or begin like an address ("Data: a diary").
  if (names.is(fold(target)) || names.is(t)) return true;
  const inApp = appTarget(target);
  if (inApp) return namesClosed(names, decoded(inApp)); // some of its plugins encode a name twice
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
    .replace(APP_ADDRESS, (raw) => (closed(raw) ? 'obsidian://…' : raw))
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
      if (shut && row.aliases_json && row.aliases_json !== '[]') {
        try { JSON.parse(row.aliases_json).forEach((a) => add(String(a))); } catch { /* no aliases then */ }
      }
    }
  }

  // Also a note that is not written yet, when the link says it is in a closed folder.
  return {
    is: (name) => names.has(name),
    has: (name) => names.has(name)
      || (!open.has(name) && folders.some((f) => name.startsWith(`${f}/`) || name.includes(`/${f}/`))),
    /** For what is left of a cut link, where only part of a name is there to compare. */
    some: (test) => [...names].some(test) || folders.some((f) => test(`${f}/`)),
  };
}

const MAY_NAME = /\[|\]|\.md\b|obsidian:/i;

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
