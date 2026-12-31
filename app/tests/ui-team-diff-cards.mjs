#!/usr/bin/env node
// Verifies agent diff cards (app/ui/team/back.js) render formatting-only changes visibly
// (italics, bold, code, link target) instead of showing identical old and new text,
// and preserve identifiers like __init__ and arithmetic like 2 * 3 * 4.
import assert from 'node:assert/strict';
import { openReader, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('Agent diff cards show formatting-only changes distinctly and preserve __init__ and 2 * 3 * 4', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1280, h: 800, query: '?nav=left&theme=proof&light=night', ready: '.book .blk' });
  const cards = await p.evaluate(async () => {
    const { makeBack, quoted } = await import('/ui/team/back.js');
    const body = makeBack({
      agentName: () => 'Claude',
      wide: () => 280,
      gloss: () => document.createElement('div'),
      go: () => {},
      at: () => {},
      act: async () => true,
      answer: () => {},
      agentsHere: async () => ['claude'],
      say: () => {},
    });
    const run = {
      id: 'w-fmt',
      agent: 'claude',
      ask: 'Dress the notes.',
      state: 'done',
      pages: [],
      gone: [],
      found: [],
      changes: [
        { id: 'c1', path: 'Notes/Test.md', where: 'Italics', state: 'waiting', words: 'She whispered quietly.', instead: 'She *whispered* quietly.', before: '', after: '' },
        { id: 'c2', path: 'Notes/Test.md', where: 'Bold', state: 'waiting', words: 'Do not touch the long wooden ledger.', instead: 'Do not touch **the long wooden ledger**.', before: '', after: '' },
        { id: 'c3', path: 'Notes/Test.md', where: 'Link', state: 'waiting', words: 'See [the harbour](old.md) today.', instead: 'See [the harbour](new.md) today.', before: '', after: '' },
        { id: 'c4', path: 'Notes/Test.md', where: 'Wiki', state: 'waiting', words: 'Read [[Old Note|the harbour]] now.', instead: 'Read [[New Note|the harbour]] now.', before: '', after: '' },
        { id: 'c5', path: 'Notes/Test.md', where: 'Code', state: 'waiting', words: 'Call __init__ with 2 * 3 * 4 first.', instead: 'Call __init__ with 2 * 3 * 4 last.', before: '', after: '' },
        { id: 'c6', path: 'Notes/Test.md', where: 'Comment removed', state: 'waiting', words: 'word <!-- remember --> after', instead: 'word after', before: '', after: '' },
        { id: 'c7', path: 'Notes/Test.md', where: 'Comment tight removed', state: 'waiting', words: 'word<!-- remember --> after', instead: 'word after', before: '', after: '' },
        { id: 'c8', path: 'Notes/Test.md', where: 'Comment added', state: 'waiting', words: 'word after', instead: 'word <!-- remember --> after', before: '', after: '' },
        { id: 'c9', path: 'Notes/Test.md', where: 'Comment untouched', state: 'waiting', words: 'word <!-- keep --> old', instead: 'word <!-- keep --> new', before: '', after: '' },
        { id: 'c10', path: 'Notes/Test.md', where: 'Splats', state: 'waiting', words: 'Call fn(*args, **kwargs) early.', instead: 'Call fn(*args, **kwargs) late.', before: '', after: '' },
      ],
    };
    const host = document.createElement('div');
    host.className = 'thr';
    host.append(...body(run));
    document.body.append(host);
    const rows = [...host.querySelectorAll('.thr-p')].map((el) => ({
      text: el.textContent,
      sHtml: el.querySelector('s')?.innerHTML || '',
      bHtml: el.querySelector('b')?.innerHTML || '',
      sText: el.querySelector('s')?.textContent || '',
      bText: el.querySelector('b')?.textContent || '',
      bEm: Boolean(el.querySelector('b em')),
      bStrong: Boolean(el.querySelector('b strong')),
      sLinkTo: el.querySelector('s .thr-link-to')?.textContent || '',
      bLinkTo: el.querySelector('b .thr-link-to')?.textContent || '',
    }));
    const quoteInit = quoted('Call __init__ first');
    const quoteMath = quoted('Compute 2 * 3 * 4');
    host.remove();
    return { rows, quoteInit, quoteMath };
  });

  // 1. Italics: old is upright struck, new has <em>
  assert.equal(cards.rows[0].sHtml, 'whispered', `Expected upright old in italics diff, got ${cards.rows[0].sHtml}`);
  assert.ok(cards.rows[0].bEm && cards.rows[0].bHtml.includes('<em>whispered</em>'), `Expected <em> in italics diff, got ${cards.rows[0].bHtml}`);
  // 2. Multi-word bold: old is normal struck, new has <strong>
  assert.equal(cards.rows[1].sHtml, 'the long wooden ledger', `Expected plain old in bold diff, got ${cards.rows[1].sHtml}`);
  assert.ok(cards.rows[1].bStrong && cards.rows[1].bHtml.includes('<strong>the long wooden ledger</strong>'), `Expected <strong> in bold diff, got ${cards.rows[1].bHtml}`);
  // 3. Markdown link target change: shows old.md vs new.md
  assert.equal(cards.rows[2].sLinkTo, '(old.md)', `Expected old link target, got ${cards.rows[2].sHtml}`);
  assert.equal(cards.rows[2].bLinkTo, '(new.md)', `Expected new link target, got ${cards.rows[2].bHtml}`);
  // 4. Wiki-link target change: shows Old Note vs New Note
  assert.equal(cards.rows[3].sLinkTo, '(Old Note)', `Expected old wiki target, got ${cards.rows[3].sHtml}`);
  assert.equal(cards.rows[3].bLinkTo, '(New Note)', `Expected new wiki target, got ${cards.rows[3].bHtml}`);
  // 5. Identifiers and arithmetic preserved intact
  assert.ok(cards.rows[4].text.includes('__init__'), `Expected __init__ preserved, got: ${cards.rows[4].text}`);
  assert.ok(cards.rows[4].text.includes('2 * 3 * 4'), `Expected 2 * 3 * 4 preserved, got: ${cards.rows[4].text}`);
  // 6-8. HTML comment removal/addition visibly shows what goes or arrives on the card
  assert.ok(cards.rows[5].sText.includes('<!-- remember -->'), `Expected removed comment struck through, got s="${cards.rows[5].sText}" full="${cards.rows[5].text}"`);
  assert.ok(cards.rows[6].sText.includes('<!-- remember -->'), `Expected tight removed comment struck through, got s="${cards.rows[6].sText}"`);
  assert.equal(cards.rows[6].bText, '', `Expected no empty replacement when only removing a comment, got b="${cards.rows[6].bText}"`);
  assert.ok(cards.rows[7].bText.includes('<!-- remember -->'), `Expected added comment shown in bold, got b="${cards.rows[7].bText}"`);
  // 9. Untouched HTML comment stays hidden during an ordinary prose edit
  assert.ok(!cards.rows[8].text.includes('<!-- keep -->'), `Expected untouched comment to stay hidden, got "${cards.rows[8].text}"`);
  assert.equal(cards.rows[8].sText, 'old');
  assert.equal(cards.rows[8].bText, 'new');
  // 10. Python splats preserved on diff cards
  assert.ok(cards.rows[9].text.includes('fn(*args, **kwargs)'), `Expected fn(*args, **kwargs) preserved, got "${cards.rows[9].text}"`);
  assert.ok(cards.quoteInit.includes('__init__'), `Expected quoted() to preserve __init__, got: ${cards.quoteInit}`);
  assert.ok(cards.quoteMath.includes('2 * 3 * 4'), `Expected quoted() to preserve 2 * 3 * 4, got: ${cards.quoteMath}`);
  ok(true, 'Formatting-only diff cards, HTML comment removals, and identifiers render distinctly');
  await p.close();
});

await t.finish();
