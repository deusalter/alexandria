// Finding a source by a few letters, and a source as a line of a bibliography. No browser, no server.
import { citation, headingFor, match, rowsFrom, typed } from '../ui/desk/find-source.js';
import { kindOf, missingIn, readPart, wordsOf } from '../ui/desk/entry.js';
import { familyOf, peopleIn, spoken } from '../ui/desk/names.js';
import { createRunner } from './ui-harness.mjs';
import { equal } from './helpers/bare.mjs';

const { check, finish } = createRunner();
const rows = rowsFrom([
  { key: 'melville-moby-dick', author: 'Herman Melville', year: 1851, title: 'Moby-Dick; or, The Whale', workId: 'w-moby-dick' },
  { key: 'bronte-1847', author: 'Charlotte Brontë', year: 1847, title: 'Jane Eyre' },
  { key: 'mellor-2001', author: 'Anne Mellor', year: 2001, title: 'A Whale Reader' },
], [{ id: 'w-moby-dick', author: 'Herman Melville', title: 'Moby-Dick' }, { id: 'w-walden', author: 'Henry David Thoreau', title: 'Walden' }]);
const found = (q) => match(rows, q).map((r) => r.key || r.workId);

await check('a few letters find a name, a title or a year; accents do not matter', () => {
  equal(found('mel'), ['melville-moby-dick', 'mellor-2001'], 'a name'); equal(found('bronte'), ['bronte-1847'], 'an accent left out'); equal(found('mel 1851'), ['melville-moby-dick'], 'a name and a year');
  equal(found('whale'), ['melville-moby-dick', 'mellor-2001'], 'a title'); equal(found('zzz'), [], 'nothing'); equal(found('thoreau'), ['w-walden'], 'a book not among the sources yet');
});
await check('a book in the Library that is already a source is offered once', () => equal(found('moby'), ['melville-moby-dick'], 'moby'));
await check('the people of a book are told apart, however the line that names them is written', () => {
  for (const [line, people, families] of [['Ana Ruiz, Bo Li', 'Ana Ruiz|Bo Li', 'Ruiz|Li'], ['Ana Ruiz, Bo Li, and Cy Fox', 'Ana Ruiz|Bo Li|Cy Fox', 'Ruiz|Li|Fox'], ['Karl Marx & Friedrich Engels', 'Karl Marx|Friedrich Engels', 'Marx|Engels'], ['Marx, Karl; Engels, Friedrich', 'Karl Marx|Friedrich Engels', 'Marx|Engels'],
    ['Smith, J. R., Jones, K.', 'J. R. Smith|K. Jones', 'Smith|Jones'], ['Strunk, William, Jr., and E. B. White', 'William Strunk, Jr.|E. B. White', 'Strunk|White'], ['Ada O’Brien, Jr., Bo Li', 'Ada O’Brien, Jr.|Bo Li', 'O’Brien|Li'], ['García Márquez, Gabriel', 'Gabriel García Márquez', 'García Márquez'],
    ['van Gogh, Vincent', 'Vincent van Gogh', 'van Gogh'], ['Vincent van Gogh, Jr.', 'Vincent van Gogh, Jr.', 'van Gogh'], ['Plato', 'Plato', 'Plato'], ['', '', '']]) { equal(peopleIn(line).map(spoken).join('|'), people, line); equal(peopleIn(line).map(familyOf).join('|'), families, 'the families of ' + line); }
  const two = rowsFrom([], [{ id: 'w-a', author: 'Ruiz, Ana, Li, Bo', title: 'Liminal' }, { id: 'w-b', author: 'Liv Ott', title: 'Tides' }]); equal(match(two, 'li').map((r) => r.workId), ['w-a', 'w-b'], 'the second of them is found by name');
});
await check('what is being typed is a citation only where one could begin', () => {
  equal(typed('as he says @mel, 42'), { at: 11, query: 'mel', place: '42' }, 'a name and a page'); equal(typed('as he says @'), { at: 11, query: '', place: null }, 'nothing yet');
  for (const no of ['write to me@home', 'an @ sign', 'plain', '[@key] and']) equal(typed(no), null, no); equal(citation('k', '42'), '[@k, 42]', 'with a page'); equal(citation('k', ''), '[@k]', 'without');
});
await check('the heading of the works follows the style', () => equal(['modern-language-association', 'apa', 'chicago-note-bibliography'].map(headingFor), ['Works Cited', 'References', 'Bibliography'], 'headings'));

await check('what a source lacks is named; an editor stands in for an author', () => {
  equal(missingIn({ type: 'book', title: 'T', author: [{ literal: 'Plato' }], issued: { 'date-parts': [[1892]] } }), ['place', 'publisher'], 'a book');
  equal(missingIn({ type: 'book', title: 'T', editor: [{ literal: 'E' }], issued: { literal: 'n.d.' }, publisher: 'P', 'publisher-place': 'L' }), [], 'an edited book'); equal(kindOf({ type: 'article-magazine' }), 'article-journal', 'a kind it does not know');
});
await check('names and dates are read as they are written, and nothing in them is lost', () => {
  const s = { author: [{ family: 'Beauvoir', given: 'Simone', 'non-dropping-particle': 'de' }, { family: 'Yates', given: 'Frances A.', ORCID: 'x' }], issued: { 'date-parts': [[1949, 6]] } };
  equal(wordsOf(s, 'author'), 'de Beauvoir, Simone; Yates, Frances A.', 'written'); equal(readPart(s, 'author', wordsOf(s, 'author')), s.author, 'read again'); equal(readPart(s, 'author', 'Plato'), [{ literal: 'Plato' }], 'one name');
  equal(readPart(s, 'author', 'Ada Lovelace and Charles Babbage'), [{ family: 'Lovelace', given: 'Ada' }, { family: 'Babbage', given: 'Charles' }], 'as one says them');
  equal(readPart(s, 'issued', '1950'), { 'date-parts': [[1950, 6]] }, 'a year'); equal(readPart({}, 'issued', '370 BC'), { 'date-parts': [[-370]] }, 'before Christ'); equal(readPart(s, 'issued', 'c. 1600'), { literal: 'c. 1600' }, 'about');
  equal(readPart(s, 'title', '  '), null, 'emptied'); equal(readPart(s, 'DOI', 'https://doi.org/10.1/x'), '10.1/x', 'an address');
});
process.exit(finish() ? 1 : 0);
