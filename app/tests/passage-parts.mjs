// One note belongs to all the paragraphs it covers, whichever one is chosen first.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { createAnnotation } from '../server/writes.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { morningBrief } from '../server/morning.mjs';
import { addMemoryEntry, filterOutboundItems, previewOutbound, setExclusion } from '../server/memory/index.mjs';
import { buildArchivePromptContext } from '../server/vocab/archive-index.mjs';
import { resolveArchiveRefText } from '../server/connections/units.mjs';
import { checkRefsPrivacy, discoveryPrivacyCheckItems, validateJudgementOutput } from '../server/connections/judge.mjs';
import { filterPriorTurnsForPrivacy, normalizeAnchorInput } from '../server/agents/threads.mjs';
import { copyQuotationFromReader, resolveQuotationTarget, verifyQuotations } from '../server/scholar/quotations.mjs';
import { chaptersIn, placeMarks } from '../server/import/place-marks.mjs';
import { id, workId, prepare, ending } from './looks/note-passage.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-parts-'));
const parts = ending.map((words, i) => ({ block: id + ':' + (9 + i), start: 0, end: words.length }));
const note = 'Quayside observations from the summer of the great flood.';
try {
  for (const { block } of parts) for (const before of [true, false]) {
    const dir = path.join(root, block.split(':')[1] + String(before));
    await ensureArchiveLayout(dir);
    prepare(dir, true);
    const draft = path.join(dir, 'manuscripts', 'ms-tide');
    await fs.mkdir(draft, { recursive: true });
    await fs.writeFile(path.join(draft, 'manuscript.json'), JSON.stringify({ id: 'ms-tide', title: 'The tide', kind: 'novel', chapters: [{ n: 1, title: 'The river', file: '01.md' }] }));
    const { markdown } = await copyQuotationFromReader(dir, { workId, textId: id, blockId: parts[0].block, quote: ending.join('\n\n') });
    await fs.writeFile(path.join(draft, '01.md'), 'There was a storm.\n\n' + markdown);
    await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify({ 'last.studio': 'ms-tide/01' }));
    const mcp = createMcpDispatcher({ archiveDir: dir });
    const call = async (name, args) => (await mcp.handleMessage({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
    })).result.content.map(c => c.text).join('\n');
    const find = () => call('search_archive', { query: 'Quayside', kind: 'note' });
    if (before) await setExclusion(dir, block, true);
    await find();
    const { annotation: a } = await createAnnotation(dir, {
      textId: id, workId, ...parts[0], further: parts.slice(1), quote: ending.join('\n\n'), kind: 'note', note,
    });
    const entry = await addMemoryEntry(dir, 'claude', {
      claim: 'The river rose over the summer.', kind: 'hypothesis', evidence: [{ ref: a.id, quote: note, for: true }],
    }, { stands: true });
    const check = async wanted => {
      const ref = { ref: a.id };
      const items = (await morningBrief(dir)).items;
      const writing = items.find(x => x.kind === 'writing').text;
      assert.deepEqual(items.filter(x => x.kind === 'passage').map(x => x.ref), wanted ? parts.map(x => x.block) : []);
      const listed = await call('list_own_memory', {});
      assert.equal(listed.includes(entry.id), wanted);
      if (!wanted) {
        const revised = await call('revise_own_memory', { id: entry.id, sure: 0.6 });
        assert.ok(!revised.includes(note));
      }
      assert.ok(writing.includes('storm'));
      assert.equal(writing.includes('boatman'), wanted);
      for (const more of [{ blockRefs: parts.map(p => p.block) }, {}, { quote: ending.join(' ') }]) {
        const anchor = normalizeAnchorInput({ textId: id, block: parts[0].block, quote: ending.join('\n\n'), ...more });
        const preview = await previewOutbound(dir, { anchor });
        assert.equal(preview.allowed, wanted);
        if (!wanted) assert.ok(!preview.willSend.some(x => x.text.includes('boatman')));
      }
      for (const [what, text] of [
        ['read', await call('read_passage', ref)], ['list', await call('list_notes', {})],
        ['find', await find()], ['context', await buildArchivePromptContext(dir)],
      ]) {
        assert.equal(text.includes('Quayside'), wanted, what + ' ' + block + ' ' + before + ' ' + text.slice(0, 300));
        if (!wanted && what !== 'context') for (const p of ending) assert.ok(!text.includes(p));
      }
      assert.equal((await checkRefsPrivacy(dir, [ref])).allowed, wanted);
      assert.equal((await filterOutboundItems(dir, [{ ...ref, kind: 'note', text: note }])).allowed.length, Number(wanted));
      const turns = [{ id: 'one', by: 'you', text: note }, { id: 'two', by: 'you', text: 'Go on with [' + a.id + '].' }];
      assert.deepEqual((await filterPriorTurnsForPrivacy(dir, null, turns)).allowed.map(t => t.id), wanted ? ['one', 'two'] : []);
    };
    await check(!before);
    await setExclusion(dir, block, !before);
    await check(before);
    if (!before) {
      const archive = await loadArchive(dir);
      const answer = validateJudgementOutput({
        connect: true, title: 'Waiting for the flood', kind: 'argument', strength: 0.76,
        thesis: 'The long wait for a ferry is also a way of watching the water rise.',
        explanation: 'The flood remembers a whole summer while the ferry crossing measures one evening.',
        wrongIf: 'This fails if the river rose only after the crossing.',
        leftQuote: note, rightQuote: 'The ferry was still on the far bank',
      }, { left: { ref: a.id }, right: { ref: id + ':1' } }, archive);
      assert.ok(answer.accepted, answer.reason);
      for (const part of parts) assert.ok(answer.discovery.sourceRefs.includes(part.block));
      const refs = discoveryPrivacyCheckItems(answer.discovery).filter(x => x.ref !== a.id);
      assert.equal((await checkRefsPrivacy(dir, refs)).allowed, false);
    }
  }
  const dir = path.join(root, 'figures');
  await ensureArchiveLayout(dir);
  prepare(dir, true);
  for (const [n, quote] of [[7, 'Tuesday\tFour feet\nFriday\tSeven feet'], [8, 'The old landing']]) {
    await createAnnotation(dir, { textId: id, workId, block: id + ':' + n, quote, note });
  }
  for (const [n, text] of [[7, 'Tuesday\tFour feet\nFriday\tSeven feet'], [8, 'The old landing']]) {
    const turns = [{ id: 'one', by: 'you', text }, { id: 'two', by: 'you', text: 'The sounds of the river.' }];
    await setExclusion(dir, id + ':' + n, true);
    assert.deepEqual((await filterPriorTurnsForPrivacy(dir, null, turns)).allowed.map(t => t.id), ['two']);
    await setExclusion(dir, id + ':' + n, false);
  }
  const texts = await chaptersIn(path.join(dir, 'books', workId, 'text'));
  assert.deepEqual(await placeMarks(dir, workId, texts, { before: texts }), { moved: 0, waiting: 0 });
  const table = 'Tuesday\tFour feet\nFriday\tSeven feet', caption = 'The old landing';
  for (const [n, quote] of [[7, table], [8, caption], [6, ['reckoning', table, caption, ending[0].slice(0, 11)].join('\n\n')], [9, ending.join('\n\n').slice(3, -5).trimEnd()]]) {
    const blockId = id + ':' + n;
    const { quotation, marker, markdown } = await copyQuotationFromReader(dir, { workId, textId: id, blockId, quote });
    for (const link of [marker, quotation.id]) {
      const target = await resolveQuotationTarget(dir, link);
      assert.equal(target.blockId, blockId);
      assert.equal(target.blockText.slice(target.start, target.end), quote);
    }
    const report = await verifyQuotations(dir, { markdown, includeRecords: false });
    assert.equal(report.exact, 1, JSON.stringify(report));
    assert.equal((await verifyQuotations(dir, { markdown: markdown.replace(quote.split('\n')[0], 'Something else.'), includeRecords: false })).exact, 0);
  }
  assert.equal((await verifyQuotations(dir)).exact, 4);
  for (const quote of [ending[0] + '\n\n' + ending[2], ending.slice(1).join('\n\n')]) {
    await assert.rejects(copyQuotationFromReader(dir, { workId, textId: id, blockId: parts[0].block, quote }), /does not appear/);
  }
  const old = path.join(root, 'editions');
  await ensureArchiveLayout(old);
  prepare(old, true);
  await fs.writeFile(path.join(old, 'notes', workId + '.jsonl'), JSON.stringify({
    id: 'a-1', textId: id, workId, target: parts[0].block, start: 0, end: 1,
    further: parts.slice(1), quote: ending.join('\n\n'), kind: 'note', note,
  }) + '\n');
  await setExclusion(old, parts[1].block, true);
  const edition = await loadArchive(old), [kept] = edition.annotations;
  assert.equal(resolveArchiveRefText(edition, kept.id), null);
  assert.deepEqual(kept.unplacedBlocks, parts.slice(1).map(p => p.block));
  assert.equal(kept.quote, ending.join('\n\n'));
  assert.equal((await buildArchivePromptContext(old)).includes('Quayside'), false);
  assert.equal((await previewOutbound(old, { anchor: { ref: parts[0].block, quote: 'At dusk\n\nSome other words' } })).allowed, false);
  console.log('PASS: a note over several paragraphs, a table and a picture caption');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log('failed: 0');
