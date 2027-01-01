#!/usr/bin/env node
// Unit tests for shared safe Markdown mark stripping (app/ui/js/plain-markdown.js).
import assert from 'node:assert/strict';
import { inlineMarkdownHtml, parseInlineTokens, plainLine, plainMarkdown, stripTruncatedMarks } from '../ui/js/plain-markdown.js';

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

check('Handles nested emphasis cleanly and leaves Python splats and compact math untouched', () => {
  assert.equal(plainMarkdown('*a **b** c*'), 'a b c');
  assert.equal(plainMarkdown('**a *b* c**'), 'a b c');
  assert.equal(plainMarkdown('***a***'), 'a');
  assert.equal(plainMarkdown('***a** b*'), 'a b');
  assert.equal(plainMarkdown('*a **b***'), 'a b');
  assert.equal(plainMarkdown('fn(*args, **kwargs)'), 'fn(*args, **kwargs)');
  assert.equal(plainMarkdown('def f(*args, **kwargs): return *items'), 'def f(*args, **kwargs): return *items');
  assert.equal(plainMarkdown('5*3*2'), '5*3*2');
  assert.equal(plainMarkdown('2**10 and 3**4'), '2**10 and 3**4');
  assert.equal(plainMarkdown('a==b or c==d'), 'a==b or c==d');
  assert.equal(plainMarkdown('word <!-- remember --> after', { keepComments: true }), 'word <!-- remember --> after');
  assert.equal(plainMarkdown('word <!-- *keep* --> *gone*', { keepComments: true }), 'word <!-- *keep* --> gone');
});

check('Runs in linear time on long paragraphs with many unmatched delimiters', () => {
  const inputs = [
    '*a '.repeat(13334),
    '**a '.repeat(10000) + 'a*',
    '__init__ '.repeat(4500),
    '[a](b '.repeat(6667),
    '`a ``b ```c '.repeat(3334),
  ];
  for (const text of inputs) {
    const t0 = performance.now();
    plainMarkdown(text);
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 500, `Expected linear time (<500ms) for 40k chars, took ${elapsed.toFixed(1)}ms`);
  }
});

check('parseInlineTokens extracts formatting kinds and link targets accurately', () => {
  const toks = parseInlineTokens('See [the harbour](https://example.com/a_(b)) and *soft* **iron**.');
  const link = toks.find((t) => t.kind === 'link');
  assert.equal(link?.text, 'the harbour');
  assert.equal(link?.href, 'https://example.com/a_(b)');
  assert.equal(toks.find((t) => t.kind === 'em')?.text, 'soft');
  assert.equal(toks.find((t) => t.kind === 'strong')?.text, 'iron');
});

check('plainLine strips stars, wikilinks, headings, tags, and raw links and cuts at a word', () => {
  const raw = '### Meaning\nHere the word means a **fathom-deep** *sounding* in [[Dockside|the harbour note]] and [[Ledger]] — see [OED](https://example.org/oed) <https://example.org/raw> https://example.org/bare #nautical.';
  const clean = plainLine(raw, { ellipsis: false });
  assert.equal(clean, 'Meaning Here the word means a fathom-deep sounding in the harbour note and Ledger — see OED nautical.');
  assert.ok(!/(\*\*|\[\[|\]\]|###|https?:\/\/|#nautical)/.test(clean), `Raw markdown leaked: ${clean}`);

  const cut = plainLine('Here the word means a **fathom-deep** sounding across the northern channel.', { maxChars: 34 });
  assert.equal(cut, 'Here the word means a fathom-deep…');
  assert.ok(!cut.endsWith('sound…') && !cut.endsWith('fathom-de…'), `Must cut on a word boundary: ${cut}`);

  // Truncated wikilinks and bare URL fallback
  assert.equal(plainLine('Read [[Dockside|the harbour'), 'Read the harbour');
  assert.equal(plainLine('https://example.org/docs/guide'), 'example.org');
});

check('inlineMarkdownHtml keeps genuine bold and italic without raw signs and closes tags on word cut', () => {
  const html = inlineMarkdownHtml('### Note\nHere the word means a **fathom-deep** *sounding* in [[Dockside|the harbour]] [OED](https://example.org/oed) <https://example.org/raw> #nautical.');
  assert.equal(html, 'Note Here the word means a <strong>fathom-deep</strong> <em>sounding</em> in the harbour OED nautical.');

  const cut = inlineMarkdownHtml('Here the word means a **fathom-deep** *sounding* across the northern channel.', { maxWords: 7 });
  assert.equal(cut, 'Here the word means a <strong>fathom-deep</strong> <em>sounding</em>…');

  const quoted = inlineMarkdownHtml('He said "a **fathom-deep** sea."', { curlyQuotes: true, ellipsis: false });
  assert.equal(quoted, 'He said “a <strong>fathom-deep</strong> sea.”');
});

check('inlineMarkdownHtml and plainLine handle thousands of nested marks and brackets in linear time without RangeError', () => {
  const cases = [
    { name: 'nested **', text: '**'.repeat(10000) + 'a' + '**'.repeat(10000), expectHtml: '<strong>a</strong>' },
    { name: 'deeply nested ** tree', text: '**x '.repeat(5000) + 'mid' + ' y**'.repeat(5000), expectContains: 'mid' },
    { name: 'deeply nested * tree', text: '*x '.repeat(5000) + 'mid' + ' y*'.repeat(5000), expectContains: 'mid' },
    { name: '50k open brackets', text: '['.repeat(50000), expectHtml: '' },
    { name: 'balanced brackets + link', text: '['.repeat(25000) + ']'.repeat(25000) + '[hi](https://example.org)', expectContains: 'hi' },
    { name: 'deeply nested links', text: '['.repeat(5000) + 'leaf' + '](u)'.repeat(5000), expectContains: 'leaf' },
    { name: 'repeated unclosed wikilinks', text: '[[a|b'.repeat(10000), expectContains: 'a|b' },
  ];
  for (const c of cases) {
    const t0 = performance.now();
    const html = inlineMarkdownHtml(c.text, { ellipsis: false });
    const plain = plainLine(c.text, { ellipsis: false });
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 500, `${c.name}: expected linear time (<500ms), took ${elapsed.toFixed(1)}ms`);
    if (c.expectHtml !== undefined) assert.equal(html, c.expectHtml, `${c.name}: html mismatch`);
    if (c.expectContains) {
      assert.ok(html.includes(c.expectContains), `${c.name}: expected html to include ${c.expectContains}`);
      assert.ok(plain.includes(c.expectContains), `${c.name}: expected plain to include ${c.expectContains}`);
    }
  }
});

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
