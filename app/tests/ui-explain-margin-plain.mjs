#!/usr/bin/env node
// Verifies that saved Explain margin signs (.ex-sign .ex-sign-lead) strip Markdown syntax into clean plain prose.
import assert from 'node:assert/strict';
import { openReader, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('explainGloss strips Markdown bold, italic, code, links, headings, and list markers', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?nav=left&theme=proof&light=night', ready: '.book .blk' });
  const leads = await p.evaluate(async () => {
    const { explainGloss } = await import('/ui/js/explain.js');
    const samples = [
      'A **palimpsest** is a manuscript with *erased* ink and `scholia` — see [note](https://example.com) and ~~old~~ text.',
      '## Key motif\n\n> - First **point** about __whales__ and _sea_ light.',
    ];
    return samples.map((text, idx) => {
      const el = explainGloss({
        id: `s-md-${idx}`,
        agent: 'claude',
        prompt: 'Explain this passage',
        anchor: { quote: 'Some passage' },
        turns: [{ by: 'claude', text, status: 'done' }],
      });
      return el.querySelector('.ex-sign-lead')?.textContent || '';
    });
  });

  assert.ok(leads[0].includes('A palimpsest is a manuscript with erased ink and scholia'), `Expected clean plain text, got: ${leads[0]}`);
  assert.ok(!/[*_`~[\]]/.test(leads[0]), `Raw Markdown leaked into margin snippet 0: ${leads[0]}`);
  assert.ok(leads[1].includes('Key motif') && leads[1].includes('First point about whales and sea light'), `Expected clean plain text, got: ${leads[1]}`);
  assert.ok(!/[#>*_`]/.test(leads[1]), `Raw Markdown leaked into margin snippet 1: ${leads[1]}`);
  ok(true, 'both Explain margin snippets are plain text');
  await p.close();
});

await t.finish();
