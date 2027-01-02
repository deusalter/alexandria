#!/usr/bin/env node
// Renaming a note and moving a folder change the way in the links that lead there, and nothing else. Made-up folders with
// every kind of Markdown (helpers/odd-notes.mjs), odd names and mixed line ends; each link stands between ⟦n⟧ and ⟦/⟧.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { parseFrontMatter } from '../server/notes/markdown.mjs';
import { moveNoteOrFolder, resolveLink } from '../server/notes/store.mjs';
import { chance, oddNote } from './helpers/odd-notes.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${e.message}`);
  }
};
/** An archive with these notes, for as long as `use` takes. */
async function having(notes, use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-links-stay-')),
    at = p => path.join(dir, 'memory', 'notes', p);
  try {
    for (const [p, text] of Object.entries(notes)) {
      fs.mkdirSync(path.dirname(at(p)), { recursive: true });
      fs.writeFileSync(at(p), text);
    }
    return await use({ dir, has: p => fs.existsSync(at(p)), read: p => fs.readFileSync(at(p), 'utf8') });
  } finally {
    closeNoteIndex(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const moved = (notes, from, to, name) => having(notes, async a => (await moveNoteOrFolder(a.dir, from, to), a.read(name)));

await check('folders that stay keep their letters in a link, and signs are written as they were', async () => {
  const text = '[a](S\u00f8er/Beds%20&%20more/Low.md#x) ![b](<S\u00f8er/Beds & more/Low.md> "t") [c](S%C3%B8er/Beds%20%26%20more/Low.md)\n';
  assert.equal(await moved({ 'One.md': text, 'S\u00f8er/Beds & more/Low.md': 'x' }, 'S\u00f8er/Beds & more/Low.md', 'S\u00f8er/Beds & more/High é.md', 'One.md'),
    '[a](S\u00f8er/Beds%20&%20more/High%20é.md#x) ![b](<S\u00f8er/Beds & more/High é.md> "t") [c](S%C3%B8er/Beds%20%26%20more/High%20%C3%A9.md)\n');
});
await check('a name with a % in it is still found from between < and >', async () => {
  assert.equal(await moved({ 'One.md': '[a](<Low.md>)', 'Low.md': 'x' }, 'Low.md', '100%25.md', 'One.md'), '[a](<100%2525.md>)');
});
await check('a backtick in a name does not make code of what stands between two links', async () => {
  assert.equal(await moved({ 'One.md': '[a](Low.md) and [b](Low.md)', 'Low.md': 'x' }, 'Low.md', 'a`b.md', 'One.md'), '[a](a%60b.md) and [b](a%60b.md)');
});
await check('a note that moves beside another of the same name goes on leading to its own', async () => {
  const text = await moved({ 'Garden/One.md': '[a](Garden/Low.md)', 'Garden/Low.md': 'mine', 'Low.md': 'other' }, 'Garden', 'Beds', 'Beds/One.md');
  assert.equal(text, '[a](./Low.md)');
});
await check('a link on a card of a canvas follows, and the rest of the file is the same', async () => {
  const board = (a, b) => `\uFEFF{\r\n\t"nodes":[ {"id":"1","x":1.50,"text":"S\\u00f8er\\n\\t\\"[[${a}|low\\/water]]\\" \\ud83d\\ude80 [b](${b}#x) \`[[Low]]\`","type":"text"}, {"id":"2","type":"link","url":"Low.md","text":"[[Low]]"} ],"edges":[]}\n\n`;
  const text = await moved({ 'Board.canvas': board('Low', 'Low.md'), 'Low.md': 'x' }, 'Low.md', 'High "é".md'.replaceAll('"', "'"), 'Board.canvas');
  assert.equal(text, board("High 'é'", "High%20'é'.md"));
  JSON.parse(text.slice(1));
});
await check('the properties of a note end at the first line that ends them, also when there are none', () => {
  assert.equal(parseFrontMatter('---\n---\nWords\n\n---\nMore').bodyOffset, 8);
  assert.equal(parseFrontMatter('---\na: 1\n...\nWords').bodyOffset, 13);
  assert.equal(parseFrontMatter('---\ra: 1\r---\rWords').data.a, 1);
});

const NAMES = ['Quay', 'Low & high (2)', '50% done', 'Ærø', 'Cafe\u0301', "The bar's end", 'v1.2', 'Some where', '潮水', 'a_b', 'Tide.', '100%25', 'Half, tide; now', 'UPPER', 'e+f=g', '$1 & $&', 'Q @ home ~', 'read me.txt'],
  DIRS = ['', 'Garden', 'Garden/Beds & (more)', 'Søer', 'Sea', 'Sea/Quay'],
  FILES = ['Garden/pic ture.png', 'Garden/Plan (1).pdf', 'Garden/board.canvas'];
const isNote = p => /\.(md|markdown)$/.test(p),
  bare = p => p.replace(/\.(md|markdown)$/, ''),
  inFolder = (f, name) => (f ? f + '/' : '') + name,
  strict = p => p.split('/').map(x => encodeURIComponent(x).replace(/\(/g, '%28').replace(/\)/g, '%29')).join('/'),
  loose = p => p.replace(/%/g, '%25').replace(/ /g, '%20');
const plain = s => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** The words in a file: those on the cards, of a canvas. */
const said = (p, text) => (p.endsWith('.canvas') ? JSON.parse(text).nodes.map(x => x.text || '').join('\n') : isNote(p) ? text : '');
/** What stands between the marks, and the text without it. */
function apart(text) {
  const links = new Map(),
    rest = text.replace(/⟦(\d+)⟧([\s\S]*?)⟦\/⟧/g, (_, n, l) => (links.set(n, l), `⟦${n}⟧`));
  return { links, rest };
}
/** → [the way in a link, all that is not the way] */
function cut(raw) {
  const wiki = /^(!?\[\[\s*)([^#|\]]*?)(\s*(?:\\?\||#|\]\]).*)$/s.exec(raw);
  if (wiki) return [wiki[2], wiki[1] + wiki[3]];
  const m = /^(!?\[.*?\]\(<)([^#>]*)(.*)$/s.exec(raw) || /^(!?\[(?:a \[b\] c|x)\]\()((?:\([^()\s]*\)|[^#\s()])*)(.*)$/s.exec(raw);
  return [plain(m[2]), m[1] + m[3]];
}
async function oneFolder(seed, wrong) {
  const { one, upTo, maybe } = chance(seed + 5),
    paths = new Set(),
    quoted = new Set();
  while (paths.size < 9) paths.add(inFolder(one(DIRS), one(NAMES) + (maybe(0.1) ? '.markdown' : '.md')));
  const all = [...paths, ...FILES],
    notes = {};
  let n = 0;
  const linkIn = self => where => {
    const to = one(all),
      sub = isNote(to) ? one(['', '', '#A head (x)', '#^block-1']) : '',
      rel = path.posix.relative(path.posix.dirname(self), to),
      dot = rel.startsWith('../') ? rel : './' + rel,
      way = maybe(0.7) ? rel : dot,
      name = to.split('/').pop();
    const wiki = () => {
      const t = one([bare(to), bare(name), to, bare(to).toLowerCase(), ` ${bare(name)} `, '/' + bare(to), bare(dot)]);
      if (where === 'quoted') quoted.add(String(n));
      return `${one(['', '', '!'])}[[${where === 'quoted' ? t.replace(/'/g, "''") : t}${sub}${maybe(0.4) ? (where === 'cell' ? '\\|' : '|') + one(['the quay', 'a \\ b', ' x ']) : ''}]]`;
    };
    n++;
    const raw = where ? wiki() : one([wiki, wiki,
      () => `${one(['', '!'])}[a [b] c](${one([strict, loose, encodeURI])(way)}${sub.replace(/ /g, '%20').replace('(', '%28').replace(')', '%29')}${one(['', ' "t (x)"', " 't'"])})`,
      () => `[x](<${way.replace(/%/g, '%25')}${sub}>${one(['', ' "t"'])})`,
      () => `[x](${strict(to)})`])();
    return `⟦${n}⟧${raw}⟦/⟧`;
  };
  [...paths].forEach((p, i) => (notes[p] = oddNote(seed * 100 + i, { link: linkIn(p) })));
  for (const f of FILES) notes[f] = f.endsWith('canvas') ? JSON.stringify({ nodes: [...paths].flatMap(file => [{ type: 'file', file }, { text: `Card\n${linkIn(f)()} "x"`, type: 'text' }]), edges: [] }, null, '\t') : 'x';
  await having(notes, async ({ dir, has, read }) => {
    const leads = async (raw, from, k) => (await resolveLink(dir, quoted.has(k) ? cut(raw)[0].replace(/''/g, "'") : cut(raw)[0], from)).resolvedPath;
    let now = all;
    for (let step = 0; step < 3; step++) {
      const it = one(now),
        deep = it.split('/').length - 1,
        from = deep && maybe(0.35) ? it.split('/').slice(0, 1 + upTo(deep)).join('/') : it,
        home = one([...DIRS, 'New (x) & y']),
        to = from !== it ? inFolder(home, one(['Moved', 'Quay', 'Bay & 50%'])) : maybe(0.4) ? inFolder(home, it.split('/').pop()) : it.replace(/[^/]+$/, () => `${one(NAMES)} ${step}${path.posix.extname(it)}`);
      if ((to + '/').startsWith(from + '/') || has(to)) continue;
      const before = new Map();
      for (const p of now) {
        const text = read(p), led = new Map();
        for (const [k, raw] of apart(said(p, text)).links) led.set(k, await leads(raw, p, k));
        before.set(p, { text, led });
      }
      await moveNoteOrFolder(dir, from, to);
      const goes = p => (p && (p + '/').startsWith(from + '/') ? to + p.slice(from.length) : p),
        wrote = what => wrong.push(`folder ${seed}, ${from} → ${to}: ${what}`);
      now = now.map(goes);
      for (const [p, { text, led }] of before) {
        const after = read(goes(p));
        if (p.endsWith('.canvas')) {
          const files = t => JSON.parse(t).nodes.flatMap(x => x.file ?? []);
          if (files(text).map(goes).join() !== files(after).join()) wrote('the canvas');
          const frame = t => t.replace(/"(file|text)": ".*"/g, '');
          if (frame(text) !== frame(after)) wrote('more of the canvas than its files and cards');
        }
        const [a, b] = [apart(said(p, text)), apart(said(p, after))];
        if (a.rest !== b.rest) wrote(`other words in ${goes(p)}`);
        for (const [k, raw] of a.links) {
          const next = b.links.get(k) ?? '';
          if (!next || cut(raw)[1] !== cut(next)[1]) wrote(`more than the way: ${raw} → ${next}`);
          else if (!led.get(k) ? raw !== next : goes(led.get(k)) !== (await leads(next, goes(p), k))) wrote(`${raw} → ${next}, in ${p}, which led to ${led.get(k)}`);
        }
      }
    }
  });
}
const MANY = +process.env.ALEX_ODD_FOLDERS || 150;
const FROM = +process.env.ALEX_ODD_FROM || 0;
await check(`${MANY} made-up folders: notes renamed and folders moved, every link leads where it did, and every other byte is the same`, async () => {
  const wrong = [];
  for (let seed = FROM; seed < FROM + MANY; seed++) await oneFolder(seed, wrong);
  assert.ok(!wrong.length, `${wrong.length}: ${wrong.slice(0, 5).join('\n  ')}`);
});

await check('moving a note to shadow an existing stem or alias updates every affected link via the leaf index, and catches an external edit written right before the move', async () => {
  await having({
    'Sub/Plan.md': '---\naliases: [Blueprint]\n---\nSubfolder plan.\n',
    'Other/Draft.md': 'Draft note.\n',
    'Ref.md': 'See [[Plan]] and [[Blueprint]] and [rel](./Sub/Plan.md).\n',
  }, async ({ dir, read }) => {
    // Move Other/Draft.md -> Plan.md at root: would shadow [[Plan]] unless Ref.md is rewritten to [[Sub/Plan]]
    await moveNoteOrFolder(dir, 'Other/Draft.md', 'Plan.md');
    assert.ok(read('Ref.md').includes('[[Sub/Plan]]'), `indexed leaf lookup missed shadowed link: ${read('Ref.md')}`);
    // Write a brand-new external file a moment before renaming Plan.md -> Master.md: walk catches it immediately
    fs.writeFileSync(path.join(dir, 'memory', 'notes', 'External.md'), 'External ref to [[Plan]].\n');
    await moveNoteOrFolder(dir, 'Plan.md', 'Master.md');
    assert.equal(read('External.md'), 'External ref to [[Master]].\n', 'external file written right before move missed link rewrite');
  });
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
