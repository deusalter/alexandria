#!/usr/bin/env node
// A poem whose every line is a paragraph of its own in the book comes in as stanzas with lines.
import assert from 'node:assert/strict';
import { createRunner } from './ui-harness.mjs';
import { extractHtmlDocument } from '../server/import/html-extract.mjs';

const runner = createRunner();
const items = (body) => extractHtmlDocument(`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>P</title></head><body>${body}</body></html>`, { sourcePath: 'a.xhtml' }).items;
const shown = (body) => items(body).map((x) => [x.kind, x.text]);
const FIRST = ['The river goes down', 'and the reeds go along,', 'the heron stands'], SECOND = ['The bridge has a lamp', 'and the lamp has a flame,', 'the keeper goes home'];
const p = (cls) => (text) => `<p class="${cls}">${text}</p>`;

await runner.check('lines of their own class are one stanza, and an empty paragraph parts two', () => {
  for (const cls of ['line', 'verse', 'poem-line', 'l']) {
    assert.deepEqual(shown(`<h2>The River</h2>\n${FIRST.map(p(cls)).join('\n')}\n<p>&#160;</p>\n${SECOND.map(p(cls)).join('\n')}\n<p>And here is prose.</p>`),
      [['h', 'The River'], ['verse', FIRST.join('\n')], ['verse', SECOND.join('\n')], ['p', 'And here is prose.']], cls);
  }
});

await runner.check('a class that says a stanza begins parts them too, and what is set in stays set in', () => {
  const body = [FIRST, SECOND].map((s) => s.map((t, i) => p(i === 0 ? 'line first' : i === 1 ? 'line indent' : 'line')(t)).join('')).join('');
  const got = items(body);
  assert.deepEqual(got.map((x) => x.text), [FIRST.join('\n'), SECOND.join('\n')]);
  assert.deepEqual(got[0].lines.map((l) => l.indent || 0), [0, 1, 0]);
});

await runner.check('emphasis stays at its words, and an address inside a line still leads there', () => {
  const [stanza] = items(`${p('line')('The <em>river</em> goes')}${p('line')('<a id="here"></a>and the <em>reeds</em>')}${p('line')('go along')}`);
  assert.deepEqual(stanza.em.map(([s, e]) => stanza.text.slice(s, e)), ['river', 'reeds']);
  assert.ok([...stanza.ids].includes('here'));
});

await runner.check('verses of the Bible, long paragraphs and two lines alone stay as they are', () => {
  assert.equal(shown(['1 In the beginning', '2 And the earth', '3 And God said', '4 And God saw'].map(p('verse')).join('')).length, 4);
  assert.deepEqual(shown(FIRST.map((t) => p('line')(`${t} `.repeat(6))).join('')).map(([kind]) => kind), ['p', 'p', 'p']);
  assert.deepEqual(shown(FIRST.slice(0, 2).map(p('line')).join('')).map(([kind]) => kind), ['p', 'p']);
});

runner.finish();
