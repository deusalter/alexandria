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
import { hideClosedNames, hiddenLink } from '../server/memory/closed-names.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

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
  const link = 'Then [[Marigold ledger]] and [accounts](../quiet/Marigold%20ledger.md) again.';
  // Every place the text could be cut, from either side, with and without the dots.
  for (let i = 0; i <= link.length; i++) {
    for (const cut of [link.slice(0, i), `${link.slice(0, i)}…`, `- a-1: ${link.slice(0, i)}\n- a-2: next`, `…${link.slice(i)}`, link.slice(i)]) {
      const sent = await hideClosedNames(dir, cut);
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
  const link = 'Over it in [Marigold ledger](../quiet/Marigold%20ledger.md) again.';
  for (let i = 0; i <= link.length; i++) {
    for (const cut of [link.slice(0, i), `${link.slice(0, i)}…`, `…${link.slice(i)}`, link.slice(i)]) {
      const sent = await hideClosedNames(dir, cut);
      // Four letters or more of the name, in the words or the address.
      assert.ok(!/\[Mari|[Ll]edger\]\(|quiet\/Mari|%20ledger\.md/.test(sent), JSON.stringify([cut, sent]));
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
      const sent = await hideClosedNames(dir, cut);
      assert.ok(!sent.includes('Mari'), JSON.stringify([cut, sent]));
    }
  }
});

await check('an address that opens a closed note in Obsidian does not say its name, whatever stands around it', async () => {
  await note('vault/quiet/Dad\'s ledger (old).md', 'Sums.\n');
  const to = 'obsidian://open?vault=Mine&file=';
  for (const name of ['vault%2Fquiet%2FMarigold%20ledger', 'quiet%2FMarigold%20ledger.md', 'Marigold%20ledger', 'Marigold+ledger', 'quiet%252FMarigold%2520ledger', "quiet%2FDad's%20ledger%20(old)", "Dad's%20ledger%20(old).md", 'quiet%2FMarigold%20ledger%23Spring']) {
    for (const [before, after] of [['', ''], ['See ', '.'], ['See ', ', then'], ['See ', ': yes'], ['`', '`'], ['**', '**'], ['_', '_'], ['|', '|'], ['(', ')'], ['(see ', ').'], ['“', '”'], ["'", "'"], ['', '&heading=Spring'], ['[then](', ')'], ['<', '>'], ['', '，然后'], ['{"url":"', '"}'],
      ['Is it ', '?'], ['', '?!'], ['(', '?)'], ['**', '?**'], ['<', '?>'], ['%%', '%%'], ['', '='], ['', '%'], ['', '%3F'], ['', '%20again'], ['', '/?'], ['', '…'], ['"', '\\nNext"'], ['[then](', '?)'], ['[Marigold ledger](', '?)'], ['[Marigold ledger](<', '?>)']]) {
      const text = `${before}${to}${name}${after}`;
      const sent = await hideClosedNames(dir, text);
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
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
