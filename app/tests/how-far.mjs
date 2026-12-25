// What a book says of how far you have read in it, from your place in it, from the archive and from what you said yourself.
import { createRunner } from './ui-harness.mjs';
import { equal } from './helpers/bare.mjs';
import { goesOn, howFar } from '../ui/js/how-far.js';

const { check, finish } = createRunner(), is = (has, place, said) => { const x = howFar(has, place, said); return [x.status, x.progress]; }, NEW = { status: 'unread', progress: 0 };
await check('a book is being read from its first pages on, and read when you come to its end', () => {
  equal([null, 0, .003, .02, .4, .96, .975, 1].map((p) => is(NEW, p)), [['unread', 0], ['unread', 0], ['unread', 0], ['reading', .02], ['reading', .4], ['reading', .96], ['read', 1], ['read', 1]], 'by your place');
});
await check('what you say counts until you read on', () => {
  equal([is(NEW, .4, { status: 'read', at: .4 }), is(NEW, .404, { status: 'read', at: .4 }), is(NEW, .43, { status: 'read', at: .4 })], [['read', 1], ['read', 1], ['reading', .43]], 'read, at another place than its end');
  equal([is(NEW, .4, { status: 'unread', at: .4 }), is(NEW, .5, { status: 'unread', at: .4 }), is(NEW, 0, { status: 'unread', at: .4 })], [['unread', 0], ['reading', .5], ['unread', 0]], 'not begun');
  equal([is(NEW, null, { status: 'reading', at: null }), is(NEW, null, { status: 'read', at: null }), is(NEW, .3, { status: 'read', at: null })], [['reading', 0], ['read', 1], ['reading', .3]], 'without ever having opened it');
  equal([is(NEW, .99, { status: 'reading', at: .99 }), is(NEW, 0, { status: 'read', at: .99 })], [['reading', .99], ['reading', 0]], 'its last pages, and its first ones once more');
});
await check('a book keeps what it came with, or what you said of it before this was kept', () => {
  equal([is({ status: 'read' }, null), is({ status: 'read' }, .3), is({ status: 'abandoned', progress: .2 }, null), is({ status: 'reference' }, .5)], [['read', 1], ['read', 1], ['abandoned', .2], ['reference', .5]], 'its own');
  equal([is({ status: 'reading', progress: .3 }, null), is({ status: 'reading', progress: .3 }, .5), is({ status: 'unread', progress: .3 }, null), is({}, null)], [['reading', .3], ['reading', .5], ['unread', .3], ['unread', 0]], 'and your place in it');
});
await check('you go on with the book you were in last, and when that is read, with the one you are still reading', () => {
  const day = 864e5, now = 400 * day, book = (id, status, ago) => ({ id, status, at: ago === null ? 0 : now - ago * day }), on = (one, ...others) => goesOn(one, one ? [one, ...others] : others, { now, been: (w) => w.at, status: (w) => w.status })?.id;
  const read = book('read', 'read', 0), half = book('half', 'reading', 3), older = book('older', 'reading', 9), long = book('long', 'reading', 61), never = book('never', 'reading', null), done = book('done', 'read', 1);
  equal([on(half, read), on(read, older, done, half), on(read, long), on(read, never, done), on(read)], ['half', 'half', 'read', 'read', 'read']); equal([on(undefined, older, half), on(undefined, done, half), on(undefined, never)], ['half', 'half', undefined], 'the one you were in is gone');
});
process.exit(finish() ? 1 : 0);
