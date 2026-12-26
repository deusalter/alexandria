// What a book says of how far you have read in it, from your place in it, from the archive and from what you said yourself.
import { createRunner } from './ui-harness.mjs';
import { equal } from './helpers/bare.mjs';
import { endsWith, finished, howFar } from '../ui/js/how-far.js';

const { check, finish } = createRunner(), is = (has, place, said) => { const x = howFar(has, place, said); return [x.status, x.progress]; }, NEW = { status: 'unread', progress: 0 }, say = (status, at, place, more = {}) => is({ status, progress: 0 }, place, { status, at, ...more }); // what you say is written into the book
await check('a book is being read from its first pages on, and read when you come to its end', () => {
  equal([null, 0, .003, .02, .4, .96, .975, 1].map((p) => is(NEW, p)), [['unread', 0], ['unread', 0], ['unread', 0], ['reading', .02], ['reading', .4], ['reading', .96], ['read', 1], ['read', 1]], 'by your place');
});
await check('what you say counts until you read on', () => {
  equal([say('read', .4, .4), say('read', .4, .404), say('read', .4, .43)], [['read', 1], ['read', 1], ['reading', .43]], 'read, at another place than its end');
  equal([say('unread', .4, .4), say('unread', .4, .5), say('unread', .4, 0)], [['unread', 0], ['reading', .5], ['unread', 0]], 'not begun');
  equal([say('reading', null, null), say('read', null, null), say('read', null, .3)], [['reading', 0], ['read', 1], ['reading', .3]], 'without ever having opened it');
  equal([say('reading', .99, .99), say('read', .99, 0)], [['reading', .99], ['reading', 0]], 'its last pages, and its first ones once more');
  equal([say('read', .4, .4, { over: true }), say('unread', .4, .4, { over: true })], [['reading', .4], ['reading', .4]], 'where you said it, when you have read on since and come by there again');
});
await check('a book keeps what it came with, or what you said of it before this was kept', () => {
  equal([is({ status: 'read' }, null), is({ status: 'read' }, .3), is({ status: 'abandoned', progress: .2 }, null), is({ status: 'reference' }, .5)], [['read', 1], ['read', 1], ['abandoned', .2], ['reference', .5]], 'its own');
  equal([is({ status: 'Read' }, null), is({ status: 'abandoned', progress: .2 }, .4, { status: 'read', at: .4 }), is({ status: 'read' }, .4, { status: 'reading', at: .4 })], [['Read', 1], ['abandoned', .4], ['read', 1]], 'written by something else after you said it');
  equal([is({ status: 'reading', progress: .3 }, null), is({ status: 'reading', progress: .3 }, .5), is({ status: 'unread', progress: .3 }, null), is({}, null)], [['reading', .3], ['reading', .5], ['unread', .3], ['unread', 0]], 'and your place in it');
});
await check('finished is its last page, or your word for it: not a place shortly before', () => {
  const at = (book, more = {}, said = null) => finished(howFar(said ? { ...NEW, status: said.status } : NEW, book, said), { book, ...more }, said), said = { status: 'read', at: .4 };
  equal([at(.9807), at(.99), at(.985, { end: true }), at(1), at(.4), at(.4, {}, said), at(.5, {}, said)], [false, false, true, true, false, true, false], 'by your place');
});
await check('a book ends with its own last chapter, not with what its publisher put behind it, unless that is long', () => {
  const ends = (...list) => endsWith(list.map(([id, chars]) => ({ id: 't-x-' + id, chars })));
  equal([ends(['1', 500], ['2', 500]), ends(['1', 5000], ['2', 5000], ['end-1', 90], ['end-2', 90]), ends(['1', 5000], ['end-1', 900], ['end-2', 9]), ends(['1', 5000], ['2', 9]), ends(['end-1', 9])], [1, 1, 1, 1, 0], 'which chapter');
});
process.exit(finish() ? 1 : 0);
