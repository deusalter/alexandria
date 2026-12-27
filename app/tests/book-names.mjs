import assert from 'node:assert/strict';
import { displayBook } from '../server/book-title.mjs';

const author = 'Herman Melville', own = 'Moby-Dick';
const nameOf = (title, by = author, extra = {}) => displayBook({ title, author: by, ...extra }).title;
for (const name of ['Melville, Herman', 'Herman Melville', 'Melville Herman', 'MELVILLE, HERMAN']) {
  for (const title of [name + ' - ' + own, own + ' - ' + name, own + ' (' + name + ')']) {
    assert.equal(nameOf(title), own, title);
    assert.equal(nameOf(title, author, { titleEdited: true }), title);
  }
}
assert.equal(nameOf('GARCIA MARQUEZ, GABRIEL — Cien años de soledad', 'Gabriel García Márquez'), 'Cien años de soledad');
assert.equal(nameOf('GARCIA MARQUEZ GABRIEL JOSE - A Story', 'Gabriel José García Márquez', { authorSort: 'García Márquez, Gabriel José' }), 'A Story');
assert.equal(nameOf('Ana Ruiz, Bo Li - The Garden', 'ana ruiz, bo li'), 'The Garden');
assert.equal(nameOf('The Garden – Ana Ruiz & Bo Li', 'Ruiz, Ana; Li, Bo'), 'The Garden');
assert.equal(nameOf('Ruiz, Ana; Li, Bo - The Garden', 'Ana Ruiz and Bo Li'), 'The Garden');
assert.equal(nameOf('The Garden (Ana Ruiz and Bo Li)', 'Ana Ruiz, Bo Li'), 'The Garden');
assert.equal(nameOf('Herman Melville - Moby-Dick - A Novel'), 'Moby-Dick - A Novel');
assert.equal(nameOf('Moby-Dick - A Novel - Herman Melville'), 'Moby-Dick - A Novel');
for (const [title, by] of [
  ['Emerson - A Life', 'Ralph Waldo Emerson'], ['Emerson - A Life', 'Jane Jones'],
  ['Herman Melville', author], ['Moby-Dick - A Novel', author],
  ['Melville, Herman - Moby-Dick', ''], ['Melville, Herman - Moby-Dick', 'Unknown'],
  ['Herman Melville - Moby-Dick', 'Henry Melville'], ['The Garden - Ana Ruiz', 'Ana Ruiz & Bo Li'],
  ['The Garden - Ana Ruiz & Bo Li', 'Ana Ruiz'], ['Moby-Dick (after Herman Melville)', author],
]) {
  assert.equal(nameOf(title, by, { sourceFilename: title + '.epub', authorSort: 'Melville, Herman' }), title);
}
assert.equal(nameOf('Moby-Dick - Melville, Herman', 'Melville Herman'), own);
assert.equal(nameOf('1984 (George Orwell)', 'George Orwell'), '1984');
assert.equal(nameOf('Frost - After the Rain', 'Robert Frost', { authorSort: 'Frost' }), 'Frost - After the Rain');
assert.equal(displayBook({ title: 'Ruiz, Ana; Li, Bo - The Garden', short: 'Ruiz, Ana', author: 'Ana Ruiz and Bo Li' }).short, 'The Garden');
assert.equal(displayBook({ title: 'North, Anne The Lamps - Revised', author: 'Anne North', sourceFilename: 'North, Anne - The Lamps Revised.pdf' }).title, 'The Lamps Revised');
const raw = { title: 'Herman Melville - Moby-Dick: A Novel', author, short: 'Herman Melville - Moby-Dick' };
assert.equal(displayBook(raw).short, own);
assert.equal(displayBook({ ...raw, shortEdited: true }).short, raw.short);
assert.equal(raw.title, 'Herman Melville - Moby-Dick: A Novel');
console.log('PASS full author matches, unchanged names and explicit edits');
console.log('failed: 0');
