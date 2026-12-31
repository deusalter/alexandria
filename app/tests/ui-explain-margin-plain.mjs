#!/usr/bin/env node
// Verifies that saved Explain margin signs (.ex-sign .ex-sign-lead) strip Markdown syntax into clean plain prose.
import assert from 'node:assert/strict';
import { openReader, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('explainGloss strips Markdown bold, italic, code, links, headings, and list markers', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: '?nav=left&theme=proof&light=night', ready: '.book .blk' });
  const results = await p.evaluate(async () => {
    const { explainGloss } = await import('/ui/js/explain.js');
    const samples = [
      {
        quote: 'Some passage',
        text: 'A **palimpsest** is a manuscript with *erased* ink and `scholia` — see [note](https://example.com) and ~~old~~ text.',
      },
      {
        quote: 'Some passage',
        text: '## Key motif\n\n> - First **point** about __whales__ and _sea_ light.',
      },
      {
        quote: '1851. The Pequod sailed out of Nantucket.',
        text: '1851. Herman Melville wrote 2 * 3 * 4 = 24 and called __init__ on [Bar](https://en.wikipedia.org/wiki/Bar_(unit)) with [note [1]](https://example.com/a_(b)).',
      },
    ];
    return samples.map(({ quote, text }, idx) => {
      const el = explainGloss({
        id: `s-md-${idx}`,
        agent: 'claude',
        prompt: 'Explain this passage',
        anchor: { quote },
        turns: [{ by: 'claude', text, status: 'done' }],
      });
      const btn = el.querySelector('button');
      return {
        label: btn?.getAttribute('aria-label') || '',
        title: btn?.getAttribute('title') || '',
        lead: el.querySelector('.ex-sign-lead')?.textContent || '',
      };
    });
  });

  const leads = results.map((r) => r.lead);
  assert.ok(leads[0].includes('A palimpsest is a manuscript with erased ink and scholia'), `Expected clean plain text, got: ${leads[0]}`);
  assert.ok(!/[*_`~[\]]/.test(leads[0]), `Raw Markdown leaked into margin snippet 0: ${leads[0]}`);
  assert.ok(leads[1].includes('Key motif') && leads[1].includes('First point about whales and sea light'), `Expected clean plain text, got: ${leads[1]}`);
  assert.ok(!/[#>*_`]/.test(leads[1]), `Raw Markdown leaked into margin snippet 1: ${leads[1]}`);
  assert.ok(results[2].label.includes('1851. The Pequod'), `Book quote label lost leading year: ${results[2].label}`);
  assert.ok(results[2].title.includes('1851. The Pequod'), `Book quote title lost leading year: ${results[2].title}`);
  assert.ok(leads[2].startsWith('1851. '), `Snippet lost leading year: ${leads[2]}`);
  assert.ok(leads[2].includes('2 * 3 * 4 = 24'), `Snippet mangled arithmetic: ${leads[2]}`);
  assert.ok(leads[2].includes('__init__'), `Snippet mangled __init__: ${leads[2]}`);
  assert.ok(leads[2].includes('on Bar with note [1].') && !leads[2].includes(')'), `Snippet left stray bracket/paren from link: ${leads[2]}`);
  ok(true, 'Explain margin snippets and quote labels strip only genuine Markdown marks');
  await p.close();
});

await t.finish();
