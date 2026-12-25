// What you closed to agents is not named to them: links in open notes, at the two ways out. Made-up notes only.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { streamAgentReply } from '../server/agents/cli.mjs';
import { locateQuote, realQuote } from '../server/agents/quotes.mjs';
import { locateVerbatimQuote } from '../server/connections/text-utils.mjs';
import { buildArchiveRefIndex } from '../server/vocab/archive-index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { closedNames, hideClosedNames, hiddenLink, withoutNames } from '../server/memory/closed-names.mjs';
import { setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes, syncNoteIndex } from '../server/notes/index-db.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-closed-names-'));
await ensureArchiveLayout(dir);
const note = async (rel, text) => {
  const file = path.join(dir, 'memory', 'notes', ...rel.split('/'));
  await ensureDir(path.dirname(file));
  await atomicWriteFile(file, text);
};

const open = [
  '# Harbour',
  '',
  'See [[Marigold ledger]] and [[marigold LEDGER|the ledger I keep]].',
  'By path [[vault/quiet/Marigold ledger#Spring]], by alias [[orchard accounts]], by accent [[Cafe zephyr]].',
  'As a link [my accounts](../quiet/Marigold%20ledger.md) and embedded ![[Marigold ledger]].',
  'Not written yet: [[quiet/Tallow]].',
  'An open one: [[Lighthouse log]] and [the log](Lighthouse%20log.md).',
  '',
  'The harbour was still when I wrote beside [[Marigold ledger]] about the tide.',
].join('\n');

await note('vault/open/Harbour.md', open);
await note('vault/open/Lighthouse log.md', '# Lighthouse log\n\nThe lamp turns.\n');
await note('vault/quiet/Marigold ledger.md', '---\naliases: [Orchard accounts]\n---\n# Marigold ledger\n\nSums.\n');
await note('vault/quiet/Café Zéphyr.md', '# Café\n');
await note('vault/open/7.md', 'A number.\n');
await note('vault/quiet/Été, 50% (C# & co).md', 'Sums.\n');
await note('vault/quiet/Shown/Plain page.md', 'You let this one be read.\n');
await ensureDir(path.join(dir, 'books', 'w-the-salt-road'));
await atomicWriteJson(path.join(dir, 'books', 'w-the-salt-road', 'meta.json'), { id: 'w-the-salt-road', title: 'The Salt Road' });

const names = ['Marigold', 'marigold', 'MARIGOLD', 'orchard accounts', 'Zephyr', 'zephyr', 'Tallow'];
const none = (text) => names.forEach((n) => assert.ok(!text.includes(n), `"${n}" went out in: ${text}`));

await check('with nothing closed, the text goes as it is', async () => {
  assert.equal(await hideClosedNames(dir, open), open);
});

await setExclusion(dir, 'note-folder:vault/quiet', true, { label: 'quiet' });

await check('every way of linking a closed note goes as […], with your own words kept', async () => {
  const sent = await hideClosedNames(dir, open);
  none(sent);
  assert.ok(sent.includes('See [[…]] and [[…|the ledger I keep]].'), sent);
  assert.ok(sent.includes('[my accounts](…)'), sent);
  assert.ok(sent.includes('embedded ![[…]]'), sent);
  assert.ok(sent.includes('[[Lighthouse log]] and [the log](Lighthouse%20log.md)'), 'an open note keeps its name');
  assert.equal(hiddenLink('[[a|b]]'), '[[…|b]]');
  // Words that only say the name say nothing of your own.
  assert.equal(await hideClosedNames(dir, '[[Marigold ledger|my Marigold Ledger]], [[Marigold ledger|Orchard accounts]] and [Marigold ledger](../quiet/Marigold%20ledger.md)'), '[[…]], [[…]] and […](…)');
});

await check('a closed picture, sound, film, table, canvas or base is not named by the note that shows it, or by a property', async () => {
  const files = ['tide song.mp3', 'tide film.mp4', 'tide sums.csv', 'tide board.canvas', 'tide shelf.base', 'tide scan.png', 'tide paper.pdf'];
  for (const file of files) await note(`vault/quiet/${file}`, file.endsWith('.canvas') ? '{"nodes":[],"edges":[]}' : 'x');
  await note('vault/open/lamp.png', 'x');
  closeAllNoteIndexes();
  for (const file of files) {
    for (const text of [`![[${file}]]`, `![[${file}#Cards]]`, `![[${file}|300]]`, `![](../quiet/${encodeURIComponent(file)})`, `---\ncover: ${file}\n---\nWords`, `---\nseen:\n  - "vault/quiet/${file}"\n---\nWords`]) {
      const sent = await hideClosedNames(dir, text);
      assert.ok(!sent.includes('tide'), `${text} went out as ${sent}`);
      const json = await hideClosedNames(dir, JSON.stringify({ text }));
      assert.ok(!json.includes('tide') && JSON.parse(json).text, `${text} went out as ${json}`);
    }
  }
  for (const text of ['![[lamp.png|300]]', '---\ncover: lamp.png\nup: vault/open/Lighthouse log.md\nstate: quiet\nsite: https://example.org/quiet\n---\nWords']) assert.equal(await hideClosedNames(dir, text), text);
});

/** Blocks that ask for folders and notes by name: [what of it is closed, what of it is open]. */
const asked = {
  base: ['filters:\n  and:\n    - file.inFolder("vault/quiet")\n    - file.hasLink("Marigold ledger")\n    - file.path == \'vault/quiet/Marigold ledger.md\'\n    - file.name.contains("Marigold")\nviews:\n  - type: table\n    name: Marigold ledger', 'filters: file.name != "Lighthouse log" && status == "done"\nviews:\n  - type: table\n    name: All of them'],
  dataview: ['TABLE height FROM "vault/quiet" OR [[Marigold ledger]] WHERE file.name = "Marigold ledger"', 'TABLE height FROM "vault/open" WHERE file.name = "Lighthouse log"'],
  dataviewjs: ['dv.pages(\'"vault/quiet"\'); dv.page("Marigold ledger")', 'dv.pages(\'"vault/open"\')'],
  query: ['path:"vault/quiet" file:Marigold\npath:vault/quiet tag:#tide', 'path:"vault/open" file:Lighthouse tag:#tide'],
  tasks: ['not done\npath includes vault/quiet\nfilename includes Marigold ledger', 'not done\npath includes vault/open\nsort by due'],
  mermaid: ['graph LR\n  A[Marigold ledger] --> B("vault/quiet/Tallow")\n  C["Marigold ledger"]:::internal-link --> A\n  class A,B internal-link;\n  click A "obsidian://open?file=Marigold%20ledger"', 'graph LR\n  A[Lighthouse log] --> B[My words]\n  class A internal-link;'],
};
await check('a base, a query, tasks, dataview and a drawing of links name nothing closed: whole, in JSON, in a canvas or cut short', async () => {
  const names = await closedNames(dir);
  for (const [kind, [shut, free]] of Object.entries(asked)) {
    for (const fence of ['```', '~~~~']) {
      const block = [fence + kind, shut, fence].join('\n');
      const text = `Before.\n\n${block}\n\nThe quiet words "after" it.`;
      const sent = withoutNames(names, text);
      none(sent);
      assert.ok(!/vault\/quiet/.test(sent) && sent.endsWith(`${fence}\n\nThe quiet words "after" it.`), sent);
      for (const it of [{ text }, { nodes: [{ id: 'a', type: 'text', text }] }]) {
        const json = withoutNames(names, JSON.stringify(it));
        none(json);
        assert.ok(!json.includes('vault/quiet') && JSON.parse(json), json);
      }
      for (let i = 0; i < block.length; i += 1) assert.ok(!/arigold ledger["'.\n\]]/.test(withoutNames(names, block.slice(0, i))), block.slice(0, i));
      const open = [fence + kind, free, fence].join('\n');
      assert.equal(withoutNames(names, open), open, 'what is open keeps its name');
    }
  }
  for (const cut of ['…file.inFolder("vault/quiet") and', '- file.hasLink("Marigold ledger")', 'TABLE height FROM "vault/quiet"', 'It is `= link("Marigold ledger").height` high.']) assert.ok(!/vault|Marigold/.test(withoutNames(names, cut)), withoutNames(names, cut));
  // Words of yours that happen to be a name are words, in a drawing too.
  const words = '```mermaid\ngraph LR\n  A[Marigold ledger] --> B\n```\n\nup: Marigold ledger';
  assert.equal(withoutNames(names, words), words);
  const since = performance.now();
  for (const long of ['a: b.c/d '.repeat(20000), '- a/b.c '.repeat(20000), '```base\n' + 'path: "a" b '.repeat(20000), 'link("' .repeat(20000), '```mermaid\ninternal-link ' + 'A[b '.repeat(20000)]) withoutNames(names, long);
  assert.ok(performance.now() - since < 4000, `long texts take ${Math.round(performance.now() - since)} ms`);
});

await check('a name of several words, with signs in it, or longer than another goes whole, and an open one stays', async () => {
  for (const file of ["Dad's ledger (old).md", 'Mom.md', 'Mom medical notes.md', 'Journal 2025.md', 'Done list.md', "Dad's scan.png", "Dad's secret medical ledger (old).md", "Mom's secret financial ledger.md"]) await note(`vault/quiet/${file}`, 'x');
  await note('vault/open/Journal.md', 'x'); closeAllNoteIndexes();
  const names = await closedNames(dir), block = (kind, words) => '```' + kind + '\n' + words + '\n```', drawn = (words) => block('mermaid', 'graph LR\n  ' + words), top = (words) => '---\n' + words + '\n---\nBody';
  for (const [text, want] of [
    [block('tasks', 'path includes vault/quiet/Marigold ledger'), block('tasks', 'path includes …')],
    [block('tasks', 'path includes vault/quiet/Sub folder/Secret therapy notes'), block('tasks', 'path includes …')],
    [block('tasks', 'filename includes Mom medical notes\nnot done'), block('tasks', 'filename includes …\nnot done')],
    [block('tasks', "filename includes Dad's ledger (old)"), block('tasks', 'filename includes …')],
    [block('base', 'views:\n  - name: vault/quiet/Marigold ledger'), block('base', 'views:\n  - name: …')],
    [block('base', "views:\n  - name: Dad's ledger (old)"), block('base', 'views:\n  - name: …')],
    [block('base', 'views:\n  - name: Été, 50% (C# & co)'), block('base', 'views:\n  - name: …')],
    [block('base', "file.hasLink('Dad\\'s ledger (old)')"), block('base', "file.hasLink('…')")],
    [block('dataviewjs', "dv.page('Dad\\'s ledger (old)');"), block('dataviewjs', "dv.page('…');")],
    [block('base', "file.hasLink('Dad's ledger (old)')"), block('base', "file.hasLink('…')")],
    [block('query', 'path:(vault/quiet) OR path:vault/quiet/Tallow'), block('query', 'path:(…) OR path:…')],
    [block('dataviewjs', 'dv.page(`Marigold ledger`)'), block('dataviewjs', 'dv.page(`…`)')],
    [drawn('A["Dad\'s ledger (old)"] --> B[End]\n  class A internal-link;'), drawn('A["…"] --> B[End]\n  class A internal-link;')],
    [drawn('A["Été, 50% (C# & co)"]:::internal-link'), drawn('A["…"]:::internal-link')],
    [drawn('Mom[Lighthouse log] --> B[Moment]\n  class Mom internal-link;'), drawn('…[Lighthouse log] --> B[Moment]\n  class … internal-link;')],
    [top("cover: Dad's scan.png"), top('cover: …')],
    [top('cover: "vault/quiet/Dad\'s ledger (old).md"'), top('cover: "…"')],
    [top('folder: vault/quiet/\nother: "vault/quiet/"'), top('folder: …\nother: "…"')],
    [top('files: ["vault/quiet/Marigold ledger.md", "vault/open/Lighthouse log.md"]'), top('files: ["…", "vault/open/Lighthouse log.md"]')],
    [top('files: [vault/quiet/Marigold ledger.md, vault/open/Lighthouse log.md]'), top('files: […, vault/open/Lighthouse log.md]')],
  ]) {
    assert.equal(withoutNames(names, text), want);
    assert.deepEqual(JSON.parse(withoutNames(names, JSON.stringify({ text, next: 'keep' }))), { text: want, next: 'keep' });
  }
  for (const text of [block('base', 'filters:\n  - file.hasLink("Journal")\n  - file.inFolder("vault")\n  - status == "done"\nviews:\n  - type: table\n    name: Journal'), drawn('A[Journal] --> B[vault/open/Journal]\n  class A,B internal-link;'), top('up: vault/open/Journal.md\nstate: quiet\nsite: https://example.org/quiet/page'), block('base', '# Author\'s view\nfilters:\n  - file.hasLink("Lighthouse log")')]) {
    assert.equal(withoutNames(names, text), text);
    assert.equal(withoutNames(names, JSON.stringify({ text })), JSON.stringify({ text }));
  }
  for (const name of ["Dad's secret medical ledger (old)", "Mom's secret financial ledger", "Dad's ledger (old)"]) for (const [kind, ask] of [['base', 'file.hasLink'], ['dataviewjs', 'dv.page']]) for (const fenced of [(x) => block(kind, x), (x) => x.replace('dv.', '')]) for (const slash of ['', '\\']) {
    const text = fenced(`${ask}('${name.replace("'", slash + "'")}') && more`), want = fenced(`${ask}('…') && more`);
    assert.equal(withoutNames(names, text), want); assert.equal(JSON.parse(withoutNames(names, JSON.stringify({ text }))).text, want);
  }
  for (const link of ['[[vault/quiet/\n  Marigold ledger]]', '[our\n  accounts](../quiet/Marigold%20ledger.md)']) none(withoutNames(names, top(`title: >\n  About ${link} and more`)));
  const own = 'cover: Dad\'s scan.png\nfolder: vault/quiet/\nfiles: ["vault/quiet/Marigold ledger.md", "vault/open/Lighthouse log.md"]\nmore: [vault/quiet/Marigold ledger.md, vault/open/Lighthouse log.md]', gone = 'cover: …\nfolder: …\nfiles: ["…", "vault/open/Lighthouse log.md"]\nmore: […, vault/open/Lighthouse log.md]';
  for (const before of ['\uFEFF', 'Open note:\n', '<archive-material>\n', 'Words.\n\n']) assert.equal(withoutNames(names, `${before}---\n${own}\n---\nBody`), `${before}---\n${gone}\n---\nBody`);
  assert.equal(withoutNames(names, own), gone, 'a part of the properties');
  for (const [i, line] of own.split('\n').entries()) for (const wrap of [(x) => x, (x) => `Anchored quote: "${x.replaceAll('"', '\\"')}"`, (x) => JSON.stringify({ quote: x, next: 'keep' })]) assert.equal(withoutNames(names, wrap(line)), wrap(gone.split('\n')[i]));
  for (const text of ['Dad: we read "Dad\'s scan" and went home', '---\n\nAfter a line, words of mine.', '- the ledger lies in the drawer']) assert.equal(withoutNames(names, text), text);
  for (const text of ['```base\nfilters:\n  - file.inFolder("vault/qui', '```base\nviews:\n  - name: Marigol']) assert.ok(!/qui|Marig/.test(withoutNames(names, JSON.stringify({ text }))));
  const canvas = { nodes: [{ id: 'c1', type: 'text', text: block('base', '# Author\'s view\nfilters:\n  - file.inFolder("vault/quiet")\n  - file.hasLink("Lighthouse log")') }] };
  assert.equal(JSON.parse(withoutNames(names, JSON.stringify(canvas))).nodes[0].text, canvas.nodes[0].text.replace('vault/quiet', '…'));
  for (const text of ["file.inFolder('vault/quiet", "```base\n# Author's note\nfile.inFolder('vault/quiet"]) assert.equal(JSON.parse(withoutNames(names, JSON.stringify({ text, next: 'keep' }))).next, 'keep');
});

await check('a private book is not named by a link, and the words of an open note are not otherwise touched', async () => {
  const text = 'From [[The Salt Road]] I copied: salt, "the salt road", and [[Lighthouse log]].';
  assert.equal(await hideClosedNames(dir, text), text);
  await setExclusion(dir, 'w-the-salt-road', true, { label: 'The Salt Road' });
  assert.equal(await hideClosedNames(dir, text), 'From [[…]] I copied: salt, "the salt road", and [[Lighthouse log]].');
});

await check('what you typed in this question goes as you typed it, and only that', async () => {
  const typed = 'What did I mean by [[Marigold ledger]]?';
  const sent = await hideClosedNames(dir, `An open note says [[Marigold ledger]].\n\n${typed}`, { typed });
  assert.equal(sent, `An open note says [[…]].\n\n${typed}`);
});

await check('what is left of a link in a text cut short says no closed name either', async () => {
  const names = await closedNames(dir);
  const link = 'Then [[Marigold ledger]] and [accounts](../quiet/Marigold%20ledger.md) again.';
  // Every place the text could be cut, from either side, with and without the dots.
  for (let i = 0; i <= link.length; i++) {
    for (const cut of [link.slice(0, i), `${link.slice(0, i)}…`, `- a-1: ${link.slice(0, i)}\n- a-2: next`, `…${link.slice(i)}`, link.slice(i)]) {
      const sent = withoutNames(names, cut);
      assert.ok(!/(\[\[|\]\(\.\.\/quiet\/)Mari|[a-z] ledger\]\]|%20ledger\.md\)/i.test(sent), JSON.stringify([cut, sent]));
    }
  }
  // An open note's cut link stays, and so does a reference to a closed one.
  assert.equal(await hideClosedNames(dir, 'See [[Lighth'), 'See [[Lighth');
  assert.equal(await hideClosedNames(dir, 'I read [it][a].\n\n[a]: ../quiet/Marigold%20ledger.md'), 'I read [it][a].\n\n[a]: …');
  const asked = 'The question: ledger\n\nSee [[Marigold ledger]] first.';
  assert.equal(await hideClosedNames(dir, asked, { typed: 'ledger' }), 'The question: ledger\n\nSee [[…]] first.');
});

await check('a title with a colon is a title, and a cut link keeps no words that say the name', async () => {
  await ensureDir(path.join(dir, 'manuscripts', 'ms-ashes'));
  await atomicWriteJson(path.join(dir, 'manuscripts', 'ms-ashes', 'manuscript.json'), { id: 'ms-ashes', title: 'Ashes: a memoir' });
  await setExclusion(dir, 'ms-ashes', true, { label: 'Ashes: a memoir' });
  assert.equal(await hideClosedNames(dir, 'Compare [[Ashes: a memoir]] with [x](https://example.org/quiet/page).'),
    'Compare [[…]] with [x](https://example.org/quiet/page).');
  const names = await closedNames(dir);
  const link = 'Over it in [Marigold ledger](../quiet/Marigold%20ledger.md) again.';
  for (let i = 0; i <= link.length; i++) {
    for (const cut of [link.slice(0, i), `${link.slice(0, i)}…`, `…${link.slice(i)}`, link.slice(i)]) {
      const sent = withoutNames(names, cut);
      // Four letters or more of the name, in the words or the address. Closed again and without an address, they are words in brackets.
      assert.ok(!/\[Mari(?![^\]]*\](?:$|…))|[Ll]edger\]\(|quiet\/Mari|%20ledger\.md/.test(sent), JSON.stringify([cut, sent]));
    }
  }
  // A title that begins like an address.
  await ensureDir(path.join(dir, 'manuscripts', 'ms-data'));
  await atomicWriteJson(path.join(dir, 'manuscripts', 'ms-data', 'manuscript.json'), { id: 'ms-data', title: 'Data: a love story' });
  await setExclusion(dir, 'ms-data', true, { label: 'Data: a love story' });
  assert.equal(await hideClosedNames(dir, '[[Data: a love story]], [[data: A Love Story#One|my notes]] and <data:text/plain,x>'),
    '[[…]], [[…|my notes]] and <data:text/plain,x>');
  // Words of your own around the name, cut anywhere after it has begun.
  const longer = 'Over it in [the Marigold ledger I keep](../quiet/Marigold%20ledger.md) again.';
  for (let i = 0; i < longer.indexOf(']('); i++) {
    for (const cut of [longer.slice(0, i), `${longer.slice(0, i)}…`, `- a-1: ${longer.slice(0, i)}\n- a-2: next`]) {
      const sent = withoutNames(names, cut);
      assert.ok(!sent.includes('Mari'), JSON.stringify([cut, sent]));
    }
  }
});

await check('an address that opens a closed note in Obsidian does not say its name, whatever stands around it', async () => {
  // Written while nothing here was running: known all the same, at the first question.
  closeAllNoteIndexes();
  await note('vault/quiet/Dad\'s ledger (old).md', 'Sums.\n');
  const to = 'obsidian://open?vault=Mine&file=';
  const names = await closedNames(dir);
  for (const name of ['vault%2Fquiet%2FMarigold%20ledger', 'quiet%2FMarigold%20ledger.md', 'Marigold%20ledger', 'Marigold+ledger', 'quiet%252FMarigold%2520ledger', "quiet%2FDad's%20ledger%20(old)", "Dad's%20ledger%20(old).md", 'quiet%2FMarigold%20ledger%23Spring']) {
    for (const [before, after] of [['', ''], ['See ', '.'], ['See ', ', then'], ['See ', ': yes'], ['`', '`'], ['**', '**'], ['_', '_'], ['|', '|'], ['(', ')'], ['(see ', ').'], ['“', '”'], ["'", "'"], ['', '&heading=Spring'], ['[then](', ')'], ['<', '>'], ['', '，然后'], ['{"url":"', '"}'],
      ['Is it ', '?'], ['', '?!'], ['(', '?)'], ['**', '?**'], ['<', '?>'], ['%%', '%%'], ['', '='], ['', '%'], ['', '%3F'], ['', '%20again'], ['', '/?'], ['', '…'], ['"', '\\nNext"'], ['[then](', '?)'], ['[Marigold ledger](', '?)'], ['[Marigold ledger](<', '?>)']]) {
      const text = `${before}${to}${name}${after}`;
      const sent = withoutNames(names, text);
      assert.ok(!/marigold|dad|ledger|spring/i.test(sent), `${text} went out as ${sent}`);
      assert.ok(sent.startsWith(before.replace(/\(?<?$/, '').replace('Marigold ledger', '…')), `${text} lost its beginning: ${sent}`);
    }
  }
  for (const text of ['obsidian://vault/Mine/quiet/Marigold%20ledger.', 'obsidian:///home/me/Mine/vault/quiet/Marigold%20ledger.md', 'obsidian://open?path=C%3A%5CMine%5Cvault%5Cquiet%5CMarigold%20ledger.md', '[it](file:///C:/Mine/vault/quiet/Marigold%20ledger.md)', 'obsidian://open?vault=Mine&amp;file=Marigold%20ledger', 'obsidian://open?vault=Mine&file=Marigold%20led…', 'obsidian://open?file=quiet%2FMarig...', 'obsidian://new?vault=Mine&name=Marigold%20ledger', 'obsidian://search?vault=Mine&query=Marigold%20ledger?', 'obsidian://advanced-uri?vault=Mine&uid=7&filepath=quiet%2FMarigold%20ledger.md?', '[Marigold ledger](obsidian://open?vault=Mine&file=Marig…', '[Marigold ledger](file:///C:/Mine/vault/quiet/Marigold%20ledger.md?)']) {
    const sent = await hideClosedNames(dir, text);
    assert.ok(!/marig|ledger/i.test(sent), `${text} went out as ${sent}`);
  }
  for (const text of ['See obsidian://open?vault=Mine&file=vault%2Fopen%2FLighthouse%20log.', 'Is it obsidian://open?vault=Mine&file=vault%2Fopen%2FLighthouse%20log?', '%%obsidian://open?file=Lighthouse%20log%%', '[the log](obsidian://open?file=Lighthouse%20log&heading=June?)', 'obsidian://open?file=Not%20there?', '**obsidian://open?file=Lighthouse%20log** and https://example.org/Marigold%20ledger', 'obsidian://open?vault=Mine', 'file:///C:/Pictures/Lamp.png']) assert.equal(await hideClosedNames(dir, text), text);
});

/** Every way to put an address together, and every place it may stand in. */
const encodings = [
  (n) => encodeURIComponent(n),
  (n) => encodeURI(n),
  (n) => encodeURIComponent(encodeURIComponent(n)),
  (n) => encodeURIComponent(n).replace(/%20/g, '+'),
  (n) => encodeURIComponent(n).replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase()),
  (n) => encodeURIComponent(`C:\\Users\\you\\Mine\\${n.replaceAll('/', '\\')}.md`),
  (n) => [...n].map((ch) => [...Buffer.from(ch)].map((b) => `%${b.toString(16).padStart(2, '0')}`).join('')).join(''),
];
const addresses = [
  (n) => `obsidian://open?vault=Mine&file=${n}`,
  (n) => `obsidian://open?file=${n}&vault=Mine`,
  (n) => `obsidian://open?vault=Mine&heading=Lighthouse%20log&file=${n}`,
  (n) => `obsidian://open?vault=Mine&file=${n}&heading=Lighthouse%20log`,
  (n) => `obsidian://open?vault=Mine&amp;heading=7&amp;file=${n}`,
  (n) => `obsidian://advanced-uri?vault=Mine&uid=7&filepath=${n}`,
  (n) => `obsidian://advanced-uri?vault=Mine&filepath=${n}&line=7&mode=append`,
  (n) => `obsidian://new?vault=Mine&content=Harbour&name=${n}`,
  (n) => `obsidian://search?vault=Mine&query=file%3A${n}`,
  (n) => `obsidian://new?vault=Mine&content=See%20%5B%5B${n}%5D%5D&name=Harbour`,
  (n) => `obsidian://vault/Mine/${n}`,
  (n) => `obsidian:///home/you/Mine/${n}.md`,
  (n) => `file:///C:/Mine/${n}.md`,
];
const around = [['', ''], ['See ', '.'], ['See ', ', then'], ['Is it ', '?'], ['', '?!'], ['(', ')'], ['(', '?)'], ['**', '**'], ['**', '?**'], ['_', '_'], ['%%', '%%'], ['<', '>'], ['<', '?>'], ['“', '”'], ["'", "'"], ['', '，然后'],
  ['[then](', ')'], ['[then](', '?)'], ['[then](<', '>)'], ['[then](', ' "June")'], ["[then](", " 'June')"], ['[a]: ', ''], ['[a]: ', ' "June"'], ['<a href="', '">then</a>'], ['{"url":"', '"}'], ['"', '\\nNext"'], ['', '…'], ['| ', ' |']];

await check('no address says a closed name, however it is put together, and one to an open note stays as it is', async () => {
  await setAllowance(dir, 'note-folder:vault/quiet/Shown', true, { label: 'Shown' });
  const signs = /marig|ledger|dad's|50%|co\)|tallow|new\)|ötk/i;
  const plain = (t) => { for (let n = 0; n < 3; n += 1) t = t.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replaceAll('%', ''), 'hex').toString()); return t; };
  const names = await closedNames(dir); // once for all of them: there are thousands
  const wrong = [];
  let tried = 0;
  let turn = 0;
  for (const [name, closed] of [['vault/quiet/Marigold ledger', true], ['quiet/Marigold ledger', true], ['Marigold ledger', true], ["Dad's ledger (old)", true], ['quiet/Été, 50% (C# & co)', true], ['quiet/Tallow', true], ['vault/quiet/Ötk, 50% (new)', true],
    ['vault/open/Lighthouse log', false], ['Lighthouse log', false], ['vault/quiet/Shown/Plain page', false], ['vault/open/7', false]]) {
    for (const encode of encodings) {
      for (const address of addresses) {
        // Two of the names in every place, the others in some, each time in others.
        const some = /^vault\/(?:quiet\/Marigold|open\/Light)/.test(name) ? around : [0, 1, 2, 3, 4].map((k) => around[(turn + k * 6) % around.length]);
        turn += 1;
        for (const [before, after] of some) {
          const text = `${before}${address(encode(name))}${after}`;
          if (/\s/.test(encode(name)) || /[<>"]/.test(encode(name))) continue; // no address goes over a space
          tried += 1;
          const sent = withoutNames(names, text);
          // A link within a text that an address brings along, to a page you opened in a closed folder, may be hidden too.
          if (!closed && /Shown/.test(name) && /%5B%5B/.test(text)) continue;
          if (closed ? signs.test(plain(sent)) : sent !== text) wrong.push(`${text}  →  ${sent}`);
        }
      }
    }
  }
  if (wrong.length) throw new Error(`${wrong.length} of ${tried}: ${wrong.slice(0, 12).join('  ||  ')}`);
});

await check('an address cut short anywhere says no closed name, from either side', async () => {
  await note('vault/open/Intro.md', 'Hello.\n');
  await syncNoteIndex(dir);
  const names = await closedNames(dir);
  const wrong = [];
  for (const link of ['See obsidian://open?vault=Mine&heading=Intro&file=quiet%2FMarigold%20ledger. Then on.', 'See obsidian://open?vault=Mine&file=quiet%2FMarigold%20ledger&heading=Intro. Then on.', 'In file:///C:/Mine/vault/quiet/Marigold%20ledger.md, see.', '[my accounts](obsidian://advanced-uri?vault=Mine&uid=7&filepath=quiet%2FMarigold%20ledger) there']) {
    for (let i = 0; i <= link.length; i++) {
      for (const cut of [link.slice(0, i), `${link.slice(0, i)}…`, `- a-1: ${link.slice(0, i)}\n- a-2: next`, `…${link.slice(i)}`, link.slice(i)]) {
        const sent = withoutNames(names, cut);
        if (/Mari|(?:%20|gold |d%20)ledger/.test(sent)) wrong.push(`${cut}  →  ${sent}`);
      }
    }
  }
  assert.equal(wrong.length, 0, wrong.slice(0, 12).join('  ||  '));
});

await check('the words around a hidden address do not say its name either', async () => {
  await note('vault/quiet/Mom.md', 'Sums.\n');
  await note('vault/quiet/tide_table.md', 'Sums.\n');
  await note('vault/open/Marigolds....md', 'Yellow.\n');
  await syncNoteIndex(dir);
  for (const [text, sent] of [
    ['[my Mom note](obsidian://open?vault=Mine&file=Mom) and [my Mom note](obsidian://open?vault=Mine&file=quiet%2FMom?)', '[…](…) and […](…)'],
    ['[what I owe](obsidian://open?vault=Mine&heading=Intro&file=Mom)', '[what I owe](…)'],
    ['I read [it][a].\n\n[a]: obsidian://open?vault=Mine&file=quiet%2FMarigold%20ledger "Marigold ledger"', 'I read [it][a].\n\n[a]: …'],
    ['I read [Marigold ledger] and [it][marigold ledger].\n\n[Marigold ledger]: ../quiet/Marigold%20ledger.md', 'I read […] and [it][…].\n\n[…]: …'],
    ["[then](../quiet/Marigold%20ledger.md 'Marigold ledger') and [then](../quiet/Marigold%20ledger.md (Marigold ledger))", '[then](…) and [then](…)'],
    ['<a href="../quiet/Marigold%20ledger.md">then</a> <img src=\'quiet/Mom.md\'>', '<a href="…">then</a> <img src=\'…\'>'],
    ['<a title="Mom" href="obsidian://open?file=Mom">about Mom</a> and <img alt="Mom" src=Mom.md>', '<a href="…">…</a> and <img src=…>'],
    ['See [Mom], [Mom][], [about Mom][a], [then][a] and [log][b].\n\n[Mom]: ../quiet/Mom.md "Mom"\n[a]: ../quiet/Mom.md\n  "Mom"\n[b]: Lighthouse%20log.md\n"Mom" is a word here.',
      'See […], […][], […][a], [then][a] and [log][b].\n\n[…]: …\n[a]: …\n[b]: Lighthouse%20log.md\n"Mom" is a word here.'],
    ['[a]:\n  ../quiet/Mom.md\n\n[so]:\nMom called.', '[a]:\n  …\n\n[so]:\nMom called.'],
    ['obsidian://new?vault=Mine&content=Harbour+and+%5B%5BMom%5D%5D, obsidian://new?content=Harbour.%20See%20%5B%5BMom%5D%5D and obsidian://new?content=Harbour%20(%5B%5BHarbour%5D%5D)', 'obsidian://…, obsidian://… and obsidian://new?content=Harbour%20(%5B%5BHarbour%5D%5D)'],
    ['<a href="../quiet/Mom.md"><span>Mom</span></a>, <a href="Harbour.md"><img alt="Mom" src="../quiet/Mom.md"></a> and <a href="Harbour.md">Mom</a>', '<a href="…">…</a>, <a href="Harbour.md"><img src="…"></a> and <a href="Harbour.md">Mom</a>'],
    ['obsidian://open?file=vault%2Fquiet%2FShown%2FPlain%20page—secret and obsidian://open?file=vault%2Fquiet%2FShown%2FPlain%20page。', 'obsidian://… and obsidian://open?file=vault%2Fquiet%2FShown%2FPlain%20page。'],
    ['obsidian://open?file=vault%2Fopen%2FMarigolds...', 'obsidian://open?file=vault%2Fopen%2FMarigolds...'],
    ['https://example.org/quiet/Marigold%20ledger?name=Mom is a page of theirs', 'https://example.org/quiet/Marigold%20ledger?name=Mom is a page of theirs'],
    ['file:/C:/Mine/vault/quiet/Mom.md, obsidian://open?vault=Mine;file=quiet&#x2F;Mom! and obsidian://open?file=M\u200bom', 'file:/…, obsidian://…! and obsidian://…'],
    ['[then](../quiet/tide\\_table.md) and obsidian://open?vault=Mine&file=tide\\_table', '[then](…) and obsidian://…'],
    ['obsidian://open?vault=Mine&file=tide%5C_table and obsidian://open?file=Marigold%2Bledger', 'obsidian://… and obsidian://…'],
    ['obsidian://open?file=vault%2Fquiet%2FShown%2FPlain%20page’s%20secret', 'obsidian://…'],
    ['See [Mom][z] and [Harbour][z]. [ME]: Mom called. [then](Mom said so)\n[ME]: Mom called.', 'See […][…] and [Harbour][z]. [ME]: Mom called. [then](Mom said so)\n[ME]: Mom called.'],
    ['[Mom \\] then](Mom.md?raw), <object data="../quiet/Mom.md">Mom</object> and [Mom \\[1\\]][a]\n\n[a]: Mom.md', '[…](…), <object data="…">…</object> and […][a]\n\n[a]: …'],
    ['\uFEFF[Mom]: Mom.md\n\n[Mom] and [about\n> Mom][mom]', '\uFEFF[…]: …\n\n[…] and […][…]'],
    ['A footnote.[^1]\n\n[^1]: Mom says so.', 'A footnote.[^1]\n\n[^1]: Mom says so.'],
    ['<a href="https://example.org/Mom">then</a> with src = Lighthouse, 100%20 and a&b=Harbour', '<a href="https://example.org/Mom">then</a> with src = Lighthouse, 100%20 and a&b=Harbour'],
  ]) assert.equal(await hideClosedNames(dir, text), sent);
});

await check('words in brackets stay as you wrote them, also when a private page has their name', async () => {
  await note('vault/quiet/March.md', 'Sums.\n');
  await note('vault/quiet/PrivateNote.txt', 'Sums.\n');
  await note('vault/quiet/PrivateBoard.canvas', '{"nodes":[],"edges":[]}');
  await syncNoteIndex(dir);
  const all = await closedNames(dir);
  const texts = ['Meeting notes [March 1851]', 'An editorial date [in March]', '[March]', 'The date [March\n1851] stands there.', 'The date [early\nMarch] stands there.', '[March ... 1851]', '[March … 1851] and then', 'So [March 1851]… and then', '[he wrote "March"] then', '[March "1851"] then', '[March <b>1851</b>] then',
    'Read [about March]\n\n[about March]: Harbour.md', 'Read [about March][a] and [March](Harbour.md)\n\n[a]: Harbour.md "March"', '[^March]: a note', '- [ ] March\n- [x] about March', 'if (a[march]) b = [march, april];', '[ME]: March was cold.\nHe said [so]: March was cold.', '"March" (March) {March} <March> [March', 'It is 100%20 [March 1851]', '<b>March</b> <span title="March">March</span>', 'He [Marigold ledger] said', '[March 1851][1]', 'https://example.org/March?a=[March 1851]'];
  const places = [(x) => x, (x) => `${x}\nNext line`, (x) => `${x}\n\nNext line`, (x) => `> ${x.replace(/\n/g, '\n> ')}`, (x) => `- ${x.replace(/\n/g, '\n  ')}\n- next`, (x) => JSON.stringify({ a: x, b: [x, 'c'] }), (x) => JSON.stringify([x]), (x) => `<archive-material ref="a" title="b">\n${x}\n</archive-material>`];
  const wrong = [];
  for (const text of texts) for (const place of places) {
    if (/<March> \[March$/.test(text) && place !== places[0]) continue;
    const at = place(text), sent = withoutNames(all, at);
    // One that is never closed again may be a link that was cut.
    if (sent.replace('[…', '[March') !== at || (sent !== at && !/\[March$/.test(text))) wrong.push(`${at}  →  ${sent}`);
  }
  assert.equal(wrong.length, 0, wrong.join('  ||  '));
  // In a text that is sent whole an open bracket is yours too: nothing was cut there.
  for (const text of ['From [March to June), and on', 'in [march, june)\nNext', 'const all = [\n  march,\n  "march", [1, 2],\n];', '[{ title: "March", at: [1, 2] }, "march"', 'if (text.includes("[march")) rows[march[0]] = 1;', 'march]] = 2; and march.md) too', '(quiet/march.md)', '[March']) assert.equal(withoutNames(all, text, { whole: true }), text);
  for (const [text, sent] of [['See [[quiet/March\nNext', 'See [[…\nNext'], ['See [about March](../quiet/March.md\nNext', 'See […](…\nNext'], ['[about March](', '[…']]) assert.equal(withoutNames(all, text, { whole: true }), sent);
  for (const [text, sent] of [
    ['[about PrivateNote](../quiet/PrivateNote.txt), [[quiet/PrivateNote.txt|about PrivateNote]] and <a href="../quiet/PrivateBoard.canvas">about PrivateBoard</a>', '[…](…), [[…]] and <a href="…">…</a>'],
    ['Note: [March]: ../quiet/March.md "March"\nSee [March].', 'Note: […]: …\nSee […].'],
    ['[t-open-1:3 [requested]] [March]: ../quiet/March.md "March"\nSee [March].', '[t-open-1:3 [requested]] […]: …\nSee […].'],
    ['<archive-material ref="a" title="b">\n<object data="../quiet/March">March</object> <blockquote cite="../quiet/March">March</blockquote>\n</archive-material>', '<archive-material ref="a" title="b">\n<object data="…">…</object> <blockquote cite="…">…</blockquote>\n</archive-material>'],
    ['[Mom](Mom.txt?v=1) [Mom](Mom?v=1) [PrivateNote](PrivateNote.txt?v=1)', '[Mom](Mom.txt?v=1) […](…) […](…)'],
    ['\\\\[March] and \\[[about March][a]\\]\n\n[March]: ../quiet/March.md\n[a]: ../quiet/March.md', '\\\\[…] and \\[[…][a]\\]\n\n[…]: …\n[a]: …'],
    ['<a href="../quiet/March.md"><b>March', '<a href="…">…'],
    ['<a href="../quiet/March.md">say "March"', '<a href="…">…"'],
    ['obsidian://open?file=vault%2Fquiet%2FShown%2FPlain%20page…March', 'obsidian://…'],
  ]) assert.equal(withoutNames(all, text), sent);
  // An address that brings along an address that brings along an address takes no longer the deeper it goes.
  const nested = (deep) => { let text = 'Harbour and [[Harbour]]'; for (let n = 0; n < deep; n += 1) text = `obsidian://new?a=1&amp;content=${encodeURIComponent(text)}&amp;a=1!`; return text; };
  // How it grows, not how long it takes: that depends on what else the computer does. It was four times as long with each.
  const best = (text) => Math.min(...[1, 2, 3].map(() => { const from = performance.now(); withoutNames(all, text); return performance.now() - from; }));
  const four = best(nested(4)), seven = best(nested(7));
  assert.ok(seven < four * 30, `four deep ${Math.round(four)} ms, seven deep ${Math.round(seven)} ms`);
});

await check('a private file goes by its name without its ending, whatever kind it is; a title with a dot does not', async () => {
  for (const file of ['Tax.xlsx', 'CV.pptx', 'Old.7z', 'Sums.tar.gz', 'Space File.xlsx', 'Budget.xlsx']) await note(`vault/quiet/${file}`, 'Sums.\n');
  await note('vault/open/Budget.md', 'Open.\n');
  await syncNoteIndex(dir);
  await setExclusion(dir, 'w-node', true, { label: 'Node.js' });
  const all = await closedNames(dir);
  for (const whole of [false, true]) {
    for (const file of ['Tax.xlsx', 'CV.pptx', 'Old.7z', 'Sums.tar.gz', 'Space File.xlsx', 'Unwritten.xlsx']) {
      const name = file.split('.')[0], at = `../quiet/${file}`;
      for (const [text, sent] of [
        [`[${name}](${at}) [about ${name}](<${at}>) [[quiet/${file}|${name}]]`, '[…](…) […](…) [[…]]'],
        [`<a href="${at}">about ${name}</a>`, '<a href="…">…</a>'],
        [`See [${name}] and [about ${name}][a].\n\n[${name}]: ${at}\n[a]: ${at} "${name}"\n`, 'See […] and […][a].\n\n[…]: …\n[a]: …\n'],
        ...(name === 'Unwritten' ? [] : [[`[[${file}]] and [${name}]\n\n[${name}]:\n  ${file}\n`, '[[…]] and […]\n\n[…]:\n  …\n']]),
      ]) assert.equal(withoutNames(all, text, { whole }), sent);
    }
    // What is open, or only looks like it, stays.
    for (const text of ['See [[Budget]] and [Budget](Budget.md).', 'See [[Node]] and [Node](Node).', 'They said "[ME]: March" and left.', '[ME]: March and April.xlsx', 'Said [ME]: Tax', 'Tax, CV and Old are words. [Tax] too.']) assert.equal(withoutNames(all, text, { whole }), text);
    assert.equal(withoutNames(all, 'See [[Node.js]].', { whole }), 'See [[…]].');
  }
  await setExclusion(dir, 'w-node', false);
});

await check('whatever way a link is written, neither its target nor its words say a closed name', async () => {
  for (const name of ['Mom & Dad', 'Old ledger (new)', 'Eva']) await note(`vault/quiet/${name}.md`, 'Sums.\n');
  await syncNoteIndex(dir);
  const all = await closedNames(dir);
  const enc = encodeURIComponent;
  const amp = (t) => t.replace(/&/g, '&amp;');
  const targets = [
    (n) => `<../quiet/${n}.md>`,
    (n) => `../quiet/${n.replace(/ /g, '%20')}.md`,
    (n) => `../quiet/${amp(n).replace(/ /g, '%20')}.md`,
    (n) => `..&#x2F;quiet&#47;${enc(n)}.md`,
    (n) => `../quiet/${n.replace(/[^\p{L}\p{N} ]/gu, '\\$&').replace(/ /g, '%20')}.md`,
    (n) => `../quiet/${n}.md`,
    (n) => `obsidian://open?vault=Mine&file=quiet%2F${enc(n)}`,
    (n) => `obsidian://open?vault=Mine&amp;file=${enc(n)}&amp;heading=Harbour`,
    (n) => `obsidian://open?file=Harbour#vault=${enc(n)}`,
    (n) => `obsidian://open?file=Marigold%20ledger&heading=${enc(n)}`,
    (n) => `obsidian://open?file=${enc(n)}&heading=Marigold%20ledger`,
    (n) => `obsidian://new?vault=Mine&content=Harbour+and+%5B%5B${enc(n)}%5D%5D`,
    (n) => `obsidian://new?content=${'so%20'.repeat(60)}%5B%5B${enc(n)}%5D%5D%20and%20%5B%5BMarigold%20ledger%5D%5D`,
    (n) => `obsidian://new?content=[[${enc(n)}]]`,
    (n) => `file:///C:/Mine/vault/quiet/${enc(n)}.md`,
  ];
  const words = [(n) => n, (n) => `about ${n}, then`, (n) => amp(n), (n) => n.replace(/^(\w)(\w+)/, '$1**$2**'), (n) => n.replace(/ /g, '&nbsp;').replace(/^E/, '&#69;')];
  const forms = [
    (t, w) => `[${w}](${t})`, (t, w) => `![${w}](${t})`, (t, w) => `[then](${t} "${w}")`, (t, w) => `[then](${t}\n'${w}')`, (t, w) => `[then](${t} "so\n${w}")`, (t, w) => `[then](${t} "a \\"${w}\\"")`,
    (t, w) => `[![${w}](Harbour.png)](${t})`, (t, w) => `[![then](${t} "${w}")](Harbour.md)`,
    (t, w) => `See [${w}], [${w}][] and [${w}][a].\n\n[${w}]: ${t}\n[a]: ${t} "${w}"`,
    (t, w) => `See [${w}][a] and ![${w}][a].\n\n[a]: ${t}\n  "so\n${w}"`,
    (t, w) => `<a href="${t}">${w}</a>`, (t, w) => `<a title="${w}"href="${t}">${w}</a >`, (t, w) => `<A class='a > b' HREF = '${t}' title='${w}'>so <b>${w}</b></A>`,
    (t, w) => `<a href="${t}"><img alt="${w}" src="Harbour.png"><span title="${w}">then</span></a>`, (t, w) => `<img alt="${w}" src="${t}">`, (t, w) => `<a href="${t}">${w}`,
  ];
  const places = [(x) => x, ...['> ', '> > ', '- ', '12. ', '- [ ] ', '    ', '> - '].map((mark) => (x) => `${mark}${x.split('\n').join(`\n${mark.replace(/[^\s>]/g, ' ')}`)}`), (x) => x.replace(/\n/g, '\r\n'), (x) => `[t-open-1:5] ${x}`.replace(/\n\n/g, '\n\n[t-open-1:6] '), (x) => JSON.stringify({ text: x })];
  const plain = (t) => { for (let n = 0; n < 3; n += 1) t = t.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replaceAll('%', ''), 'hex').toString()); return t.replace(/&nbsp;/g, ' ').replace(/&#69;/g, 'E').replace(/\*/g, ''); };
  const wrong = [];
  let tried = 0;
  let turn = 0;
  for (const [name, says] of [['Mom & Dad', /Mom|Dad/], ['Old ledger (new)', /Old|\(new/], ['Eva', /Eva/]]) {
    for (const target of targets) {
      for (const word of words) {
        for (const form of forms) {
          const t = target(name);
          if (/^<.*[>"]/.test(form(t, '')) && /^</.test(t)) continue; // no address in HTML has these around it
          // Each in its plain place, and in one of the others.
          for (const place of [places[0], places[1 + (turn % (places.length - 1))]]) {
            const text = place(form(t, word(name)));
            tried += 1;
            // As a text that may be cut short, and as one that is whole.
            for (const whole of [false, true]) {
              const sent = withoutNames(all, text, { whole });
              if (says.test(plain(sent))) wrong.push(`${whole ? 'whole: ' : ''}${text}  →  ${sent}`);
              else if (withoutNames(all, sent) !== sent) wrong.push(`twice: ${text}  →  ${sent}  →  ${withoutNames(all, sent)}`);
            }
          }
          turn += 1;
        }
      }
    }
  }
  // The same links to an open note stay as they are, whatever their words say.
  for (const target of ['Harbour.md', '<../open/Lighthouse log.md>', 'obsidian://open?vault=Mine&file=Lighthouse%20log', 'https://example.org/Eva?file=Eva']) {
    for (const form of forms) {
      for (const place of places) {
        if (/^</.test(target) && /^<.*[>"]/.test(form(target, ''))) continue;
        const text = place(form(target, 'about Marigold ledger'));
        tried += 1;
        if (withoutNames(all, text) !== text) wrong.push(`open: ${text}  →  ${withoutNames(all, text)}`);
      }
    }
  }
  if (wrong.length) throw new Error(`${wrong.length} of ${tried}: ${wrong.slice(0, 14).join('  ||  ')}`);
});

await check('a page with dots in its name can be closed, and a path that steps up is no page', async () => {
  await setExclusion(dir, 'note:vault/open/And then....md', true);
  assert.equal(await hideClosedNames(dir, '[[And then...]] and obsidian://open?file=And%20then....'), '[[…]] and obsidian://….');
  for (const ref of ['note:../x.md', 'note:vault/../x.md', 'w-a/..', '..']) await assert.rejects(setExclusion(dir, ref, true), /Invalid ref/);
});

await check('a prompt is sent without the closed names', async () => {
  let got = '';
  await streamAgentReply({
    agent: 'claude',
    prompt: `Read this note.\n${open}`,
    archiveDir: dir,
    runner: async ({ prompt }) => { got = prompt; return 'Read.'; },
  });
  assert.ok(got.includes('[[…]]'), got);
  none(got);
});

await check('what an agent reads through MCP has no closed names, and its quotation is found in the real note', async () => {
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  const call = async (name, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result;
  const read = await call('read_passage', { ref: 'note:vault/open/Harbour.md' });
  const said = read.content[0].text;
  assert.ok(!read.isError && said.includes('[[…]]'), said);
  none(said);

  const found = await call('search_archive', { query: 'harbour tide' });
  none(found.content[0].text);

  const kept = 'The harbour was still when I wrote beside [[…]] about the tide.';
  assert.equal(realQuote(open, kept), 'The harbour was still when I wrote beside [[Marigold ledger]] about the tide.');
  assert.equal(locateQuote(open, kept)?.quote, 'The harbour was still when I wrote beside [[Marigold ledger]] about the tide.');
  assert.equal(realQuote(open, 'As a link [my accounts](…) and embedded'), 'As a link [my accounts](../quiet/Marigold%20ledger.md) and embedded');
  assert.equal(realQuote(open, 'See [[…]] and [[…|the ledger I keep]].'), 'See [[Marigold ledger]] and [[marigold LEDGER|the ledger I keep]].');
  assert.equal(realQuote('See [[Marigold ledger|the Marigold ledger]] and [Marigold ledger](a.md) now.', 'See [[…]] and […](…) now.'),
    'See [[Marigold ledger|the Marigold ledger]] and [Marigold ledger](a.md) now.');
  assert.equal(realQuote(open, 'Nothing like [[…]] this.'), null);
  assert.equal(locateVerbatimQuote(open, 'wrote beside [[…]] about the tide')?.quote, 'wrote beside [[Marigold ledger]] about the tide');
  const spread = buildArchiveRefIndex({ memories: [{ id: 'h-1', text: open }] });
  assert.equal(spread.checkSpan('h-1', { quote: 'wrote beside [[…]] about' }).quote, 'wrote beside [[Marigold ledger]] about');
});

closeAllNoteIndexes();
await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
