#!/usr/bin/env node
// Unit tests for shared safe Markdown mark stripping (app/ui/js/plain-markdown.js).
import assert from 'node:assert/strict';
import { parseInlineTokens, plainMarkdown, stripTruncatedMarks } from '../ui/js/plain-markdown.js';

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1200)}`);
  }
}

check('Strips genuine Markdown marks cleanly', () => {
  assert.equal(
    plainMarkdown('A **palimpsest** with *erased* ink, __whales__, _sea_, ~~old~~, ==mark==, `scholia`, and [note](https://example.com).', { collapse: true }),
    'A palimpsest with erased ink, whales, sea, old, mark, scholia, and note.'
  );
  assert.equal(
    plainMarkdown('## Key motif\n\n> - First **point**\n1. One\n2. Two', { collapse: true }),
    'Key motif First point One Two'
  );
  assert.equal(
    plainMarkdown('See [[Harbour|the harbour]] and [[Ledger]][^1]<!-- note -->.', { collapse: true }),
    'See the harbour and Ledger.'
  );
});

check('Preserves leading years, spaced arithmetic, and code identifiers', () => {
  assert.equal(plainMarkdown('1851. The Pequod sailed out of Nantucket.', { collapse: true }), '1851. The Pequod sailed out of Nantucket.');
  assert.equal(plainMarkdown('1984. George Orwell.', { collapse: true }), '1984. George Orwell.');
  assert.equal(plainMarkdown('2 * 3 * 4 = 24', { collapse: true }), '2 * 3 * 4 = 24');
  assert.equal(plainMarkdown('2 ** 3 ** 4', { collapse: true }), '2 ** 3 ** 4');
  assert.equal(plainMarkdown('__init__', { collapse: true }), '__init__');
  assert.equal(plainMarkdown('Call __init__ before __str__ or obj.__proto__.', { collapse: true }), 'Call __init__ before __str__ or obj.__proto__.');
  assert.equal(plainMarkdown('def __init__(self): return foo_bar_baz + __FILE__', { collapse: true }), 'def __init__(self): return foo_bar_baz + __FILE__');
  assert.equal(plainMarkdown('`a *b* c` and `__init__`', { collapse: true }), 'a *b* c and __init__');
});

check('Handles links containing brackets and parentheses without stray characters', () => {
  assert.equal(
    plainMarkdown('See [Bar](https://en.wikipedia.org/wiki/Bar_(unit)) today.', { collapse: true }),
    'See Bar today.'
  );
  assert.equal(
    plainMarkdown('Read [note [1]](https://example.com/a_(b)) and [sic].', { collapse: true }),
    'Read note [1] and [sic].'
  );
  assert.equal(
    plainMarkdown('![diagram [2]](https://example.com/fig_(2).png) (draft)', { collapse: true }),
    'diagram [2] (draft)'
  );
});

check('stripTruncatedMarks strips lone cut delimiters without harming __init__ or arithmetic', () => {
  assert.equal(stripTruncatedMarks('The harbourmaster laid his *brass divider* and **iron'), 'The harbourmaster laid his brass divider and iron');
  assert.equal(stripTruncatedMarks('Call __init__ first'), 'Call __init__ first');
  assert.equal(stripTruncatedMarks('Compute 2 * 3 * 4 now'), 'Compute 2 * 3 * 4 now');
});

check('parseInlineTokens extracts formatting kinds and link targets accurately', () => {
  const toks = parseInlineTokens('See [the harbour](https://example.com/a_(b)) and *soft* **iron**.');
  const link = toks.find((t) => t.kind === 'link');
  assert.equal(link?.text, 'the harbour');
  assert.equal(link?.href, 'https://example.com/a_(b)');
  assert.equal(toks.find((t) => t.kind === 'em')?.text, 'soft');
  assert.equal(toks.find((t) => t.kind === 'strong')?.text, 'iron');
});

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
