#!/usr/bin/env node
// A word looked up: the built-in English dictionary, the forms of words, the language of a passage, and your own places.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { lookup, release, sizes, sources } from '../server/dictionary/english.mjs';
import { languageOf, passageLanguage, spellings } from '../server/dictionary/lookup.mjs';
import { system } from '../server/dictionary/open-folder.mjs';
import { pack, unpack } from '../server/dictionary/packed.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const WORDNET = 'Open English WordNet 2025+';
const WEBSTER = 'Webster’s Unabridged Dictionary, 1913';
/** The words answered for, as "word" or, where it is a form of another, ">word". */
const answered = (word) => [...new Set(lookup(word).map((e) => `${e.form ? '>' : ''}${e.word.toLowerCase()}`))];
const meanings = (entries) => entries.flatMap((e) => (e.texts || e.groups.flatMap((g) => g.senses.map((s) => s.definition)))).join(' ');

await check('the shipped dictionary is under 10 MB and names both its sources', async () => {
  const { size } = await fs.stat(new URL('../server/dictionary/english.bin', import.meta.url));
  assert.ok(size < 10_000_000, `${size} bytes`);
  assert.equal(sources().wordnet.name, WORDNET);
  assert.equal(sources().webster.name, WEBSTER);
  assert.ok(sizes().wordnet > 150_000 && sizes().webster > 60_000);
});

await check('WordNet senses come grouped by part of speech, with IPA, examples and synonyms', () => {
  const [bank] = lookup('bank');
  assert.equal(bank.source, WORDNET);
  assert.deepEqual(bank.groups.map((g) => g.pos), ['noun', 'verb']);
  assert.ok(bank.groups[0].senses.some((s) => /financial institution/.test(s.definition) && s.synonyms.includes('banking company')));
  assert.ok(bank.groups.some((g) => g.senses.some((s) => s.examples.length)));
  assert.ok(lookup('go')[0].groups[0].ipa.length);
});

await check('the word itself and the word it is a form of are both answered', () => {
  for (const [word, own, of] of [['better', 'better', 'good'], ['saw', 'saw', 'see'], ['left', 'left', 'leave'], ['found', 'found', 'find'], ['teeth', 'teeth', 'tooth']]) {
    const got = answered(word);
    assert.ok(got.includes(own) && got.includes(`>${of}`), `${word}: ${got}`);
  }
  const leaves = answered('leaves');
  assert.ok(leaves.includes('>leaf') && leaves.includes('>leave'), `${leaves}`);
  for (const [word, of] of [['went', 'go'], ['mice', 'mouse'], ['glasses', 'glass'], ['running', 'run'], ['hoped', 'hope']]) {
    assert.ok(answered(word).includes(`>${of}`), `${word}: ${answered(word)}`);
  }
  assert.ok(!answered('hoped').includes('>hop'), 'hoped is not hop');
});

await check('a word that is there is not cut into a shorter one', () => {
  for (const [word, not] of [['forest', 'fore'], ['best', 'be'], ['teeth', 'tee'], ['seed', 'see'], ['corner', 'corn'], ['news', 'ne'], ['evening', 'evene']]) {
    assert.ok(!answered(word).includes(`>${not}`), `${word} gave ${not}: ${answered(word)}`);
  }
});

await check('a contraction is read as its two words, and an apostrophe is never turned into a guess', () => {
  for (const [word, parts] of [["don't", ['do', 'not']], ["wouldn't", ['would', 'not']], ["I'll", ['i', 'will']], ["you're", ['you', 'are']], ["d'ye", ['do', 'you']], ["’tis", ['it', 'is']], ["‘tis", ['it', 'is']], ["he'd", ['he']]]) {
    const got = answered(word);
    assert.ok(parts.every((p) => got.includes('>' + p)), word + ': ' + got);
    for (const wrong of ['donet', 'deye', 'ti', 'heed']) assert.ok(!got.includes('>' + wrong) && !got.includes(wrong), word + ' gave ' + wrong);
  }
  assert.deepEqual(lookup("isn'qt"), []);
});

await check('quotation marks, long s and ligatures of old print do not hide a word', () => {
  for (const [word, of] of [["whales’", 'whale'], ["‘whales’", 'whale'], ["dogs'", 'dog']]) assert.ok(answered(word).includes('>' + of), word + ': ' + answered(word));
  assert.ok(answered('ſaid').includes('said'));
  assert.ok(answered('ﬁnd').includes('find'));
});

await check('the transcription’s broken words and prose are not forms of anything', () => {
  for (const [word, wrong] of [['died', 'displant'], ['dies', 'disserve'], ['it', 'show'], ['string', 'hamstring'], ['obsolescent', 'cleave'], ['scabbard', 'german'], ['british', 'great'], ['as', 'godspeed']]) {
    assert.ok(!answered(word).includes('>' + wrong), word + ' gave ' + wrong);
  }
  for (const [word, of] of [['me', 'i'], ['spoke', 'speak'], ['went', 'go']]) assert.ok(answered(word).includes('>' + of), word + ': ' + answered(word));
});

await check('old verb forms, endings and the table’s broken lines do not lead to another word', () => {
  for (const [word, of] of [['canst', 'can'], ['hadst', 'have'], ['wouldst', 'will'], ['shalt', 'shall']]) assert.ok(answered(word).includes('>' + of), word + ': ' + answered(word));
  for (const [word, wrong] of [['canst', 'cane'], ['hadst', 'hade'], ['cares', 'car'], ['hopes', 'hop'], ['can', 'begin'], ['dog', 'dogtooth'], ['well', 'welldrain']]) {
    assert.ok(!answered(word).includes('>' + wrong), word + ' gave ' + wrong);
  }
  for (const [word, of] of [['hid', 'hide'], ['slid', 'slide'], ['bit', 'bite'], ['protozoa', 'protozoan'], ['glasses', 'glass'], ['goes', 'go'], ['churches', 'church'], ['cares', 'care'], ['hopes', 'hope']]) assert.ok(answered(word).includes('>' + of), word);
});

await check('old forms, old spellings and elisions are read', () => {
  for (const [word, of] of [['goeth', 'go'], ['knowest', 'know'], ['loveth', 'love'], ['sitteth', 'sit'], ["lov'd", 'love'], ["ev'ry", 'every'], ['hath', 'have'], ['spake', 'speak'], ["tow'rds", 'towards'], ["med'cine", 'medicine'], ["med'cines", 'medicine'], ["trav'llers", 'traveller'], ["hon'st", 'honest'], ["go'st", 'go'], ['a-dying', 'die'], ["o'ercometh", 'overcome'], ['a-begging', 'beg'], ['holpen', 'help'], ['brethren', 'brother'], ['yclept', 'ycleped'], ['musick', 'music'], ['workmen', 'workman'], ['outstript', 'outstrip'], ['theirs', 'their'], ["o'ercame", 'overcome']]) {
    assert.ok(answered(word).includes(`>${of}`), `${word}: ${answered(word)}`);
  }
  for (const word of ['whilst', 'shew', 'connexion', 'colour', 'gaol', 'thee', 'quoth', 'wist']) {
    assert.ok(lookup(word).length, `${word} not found`);
  }
});

await check('Webster gives the old senses and the small words, with its quotations, under its own name', () => {
  const prevent = lookup('prevent').find((e) => e.source === WEBSTER);
  assert.match(prevent.texts.join(' '), /To go before/);
  assert.match(prevent.texts.join(' '), /\[Obs\.\]/);
  assert.match(prevent.texts.join(' '), /1 Thess\./);
  assert.equal(lookup('may')[0].source, WEBSTER, 'the verb comes before the month');
  assert.equal(lookup('shall')[0].source, WEBSTER);
  for (const word of ['the', 'which', 'unless', 'bank', 'went']) {
    for (const entry of lookup(word)) assert.ok([WORDNET, WEBSTER].includes(entry.source), `${word}: ${entry.source}`);
  }
});

await check('a word written small is not answered with an abbreviation or a name, unless there is nothing else', () => {
  const words = (word) => lookup(word).map((e) => e.word), first = (word) => lookup(word)[0];
  assert.deepEqual(words("'tis"), ['It', 'Is']);
  for (const [word, all] of [["'Tis", ['It', 'Is']], ['’Twas', ['It', 'Was']], ["I'll", ['I', 'Will', 'will']], ['Were', ['Were', 'Be', 'be']]]) assert.deepEqual(words(word), all, 'at the beginning of a sentence');
  for (const [word, never] of [['doth', 'DO'], ['Doth', 'DO'], ['DOTH', 'DO'], ['Does', 'DOE'], ['’twas', 'IT'], ['kings', 'King']]) assert.ok(!words(word).includes(never), `${word}: ${words(word)}`);
  for (const [word, there] of [['Germans', 'German'], ['GERMANS', 'German'], ['Londoners', 'Londoner'], ['New Yorkers', 'New Yorker']]) assert.ok(words(word).includes(there), `${word}: ${words(word)}`);
  for (const [word, last] of [['Led', 'LED'], ['Aids', 'AIDS'], ['Cat', 'CAT'], ['Era', 'ERA'], ['it', 'IT'], ['us', 'US'], ['me', 'ME'], ['who', 'WHO'], ['or', 'OR'], ['sat', 'Sat'], ['aids', 'AIDS'], ['led', 'LED']]) { assert.notEqual(first(word).word, last, word); assert.equal(words(word).at(-1), last, word); }
  for (const word of ['US', 'IT', 'Turkey', 'Polish', 'Paris']) assert.equal(first(word).word, word);
  assert.equal(first('nasa').word, 'NASA');
});

await check('a word begins with the kind it has the most meanings as, and an old ending is not read as another word', () => {
  for (const [word, kind] of [['long', 'adjective'], ['old', 'adjective'], ['good', 'adjective'], ['go', 'verb'], ['see', 'verb'], ['run', 'verb'], ['ship', 'noun'], ['back', 'noun'], ['sound', 'noun'], ['book', 'noun'], ['love', 'noun'], ['well', 'adverb'], ['multiply', 'verb'], ['tarry', 'verb'], ['consecrate', 'verb'], ['weary', 'adjective'], ['scant', 'adjective']]) assert.equal(lookup(word)[0].groups[0].pos, kind, word);
  for (const word of ['awoke', 'uttering', 'dried', 'opened', 'slowing', 'emptied', 'woke', 'slept', 'stood', 'hid', 'rang', 'meant', 'lying', 'maketh']) assert.equal(lookup(word).find((e) => e.form && e.groups).groups[0].pos, 'verb', word + ', a form of a verb');
  for (const word of ['men', 'feet', 'mice', 'knives', 'overseers', 'foci', 'honour', 'colour']) assert.equal(lookup(word).find((e) => e.form && e.groups).groups[0].pos, 'noun', word + ', more than one');
  assert.deepEqual(lookup('whale-fishing').filter((e) => e.groups).map((e) => e.groups[0].pos), ['noun', 'noun'], 'of two words only the last is the form of a verb: a whale is an animal');
  assert.equal(lookup('wider')[0].groups[0].pos, 'adjective');
  for (const [word, never] of [["go'st", 'Goost'], ["be'st", 'beast'], ['a-dying', 'dye']]) assert.ok(!lookup(word).some((e) => e.word === never), word);
});

await check('the small words are answered as what they mostly are', () => {
  const says = (word) => { const [entry] = lookup(word); assert.equal(entry.source, WEBSTER, word); return entry.texts[0]; };
  for (const [word, kind] of [['thee', /^pron\./], ['ye', /^pron\./], ['thou', /^pron\./], ['he', /^pron\./], ['in', /^prep\./], ['at', /^prep\./], ['with', /^prep\./], ['the', /^definite article/], ['not', /^adv\./], ['ho', /^Hoa, interj\./], ['do', /^v\. t\. or auxiliary/], ['will', /^v\. t\. & auxiliary/], ['can', /\[imp\. Could/]]) assert.match(says(word), kind, word);
  for (const [word, kind] of [['off', /^prep\./], ['yet', /^adv\./], ['down', /^prep\./], ['till', /^prep\./], ['mine', /^pron\./], ['o', /^interj\./]]) assert.match(says(word), kind, word);
  assert.equal(lookup('mine').some((e) => e.source === WORDNET), true, 'and the pit is there too');
  assert.deepEqual([lookup('out')[0].source, lookup('out')[0].groups[0].pos], [WORDNET, 'adverb']);
  for (const word of 'law long men cause cross faith silence soft lack hollow hem hip marry havoc gin vice salve rising round past inside enough hail farewell dickens touching saving pending one'.split(' ')) assert.equal(lookup(word)[0].source, WORDNET, word + ', which is also a cry or an old preposition');
});

await check('what is not there is said to be not there', () => {
  assert.deepEqual(lookup('xyzzyq'), []);
  assert.deepEqual(lookup('qwfpgj of'), []);
  assert.deepEqual(lookup('__proto__'), []);
  assert.deepEqual(lookup('constructor').map((e) => e.word), ['constructor']);
});

await check('a selected word loses its punctuation and is made whole across a line end', () => {
  assert.deepEqual(spellings('“mo\u00adther,”'), ['mother']);
  assert.deepEqual(spellings('exam-\nple.'), ['example', 'exam-ple']);
  assert.deepEqual(spellings('—Achilles’—'), ['Achilles’']);
  assert.deepEqual(spellings('e.g.'), ['e.g.']);
  assert.deepEqual(spellings('…'), []);
  assert.deepEqual(spellings('का,'), ['का'], 'a vowel sign is part of its word');
  assert.deepEqual(answered('Encyclopædia'), ['encyclopaedia']);
});

await check('a packed table finds every key, and a damaged file is refused', () => {
  const rows = Array.from({ length: 100 }, (_, i) => [`k${String(i).padStart(3, '0')}`, i]);
  const table = unpack(pack({}, { keys: { rows, size: 7, keyed: true }, numbers: { rows: rows.map((r) => r[1]), size: 9, keyed: false } }), 2);
  assert.ok(rows.every(([k, v]) => table.find('keys', k) === v));
  assert.ok(rows.every(([, v]) => table.at('numbers', v) === v));
  assert.equal(table.find('keys', 'a'), undefined);
  assert.equal(table.find('keys', 'k0005'), undefined);
  assert.equal(table.find('keys', 'z'), undefined);
  assert.throws(() => unpack(Buffer.from('not a dictionary')), /damaged/);
});

await check('the dictionary can be let go and read again', () => {
  release();
  assert.ok(lookup('word').length);
});

await check('a language is known by its code or its English name', () => {
  assert.deepEqual(languageOf('en-GB'), { code: 'en', name: 'English' });
  assert.deepEqual(languageOf('French'), { code: 'fr', name: 'French' });
  assert.equal(languageOf('sv').name, 'Swedish');
  assert.deepEqual(languageOf('Middle Scots'), { code: null, name: 'Middle Scots' });
  assert.equal(languageOf(''), null);
  for (const said of ['eng', 'EN', 'en_US', 'English (US)', 'American English']) assert.deepEqual(languageOf(said), { code: 'en', name: 'English' }, said);
  assert.equal(languageOf('fre').code, 'fr');
  assert.equal(languageOf('und'), null);
  assert.equal(languageOf('Middle English').code, null);
});

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dictionary-'));
const archiveDir = path.join(root, 'archive');
let server = null;

async function book(id, language, chapters) {
  const dir = safeResolve(archiveDir, 'books', id);
  await atomicWriteJson(safeResolve(dir, 'meta.json'), { id, title: id, author: 'Clara Fenwick', ...(language ? { language } : {}) });
  for (const [i, chapter] of chapters.entries()) {
    const textId = `t-${id.slice(2)}-${i + 1}`;
    await atomicWriteJson(safeResolve(dir, 'text', `${String(i + 1).padStart(3, '0')}.json`), {
      id: textId,
      workId: id,
      title: `Chapter ${i + 1}`,
      ...(chapter.lang ? { lang: chapter.lang } : {}),
      blocks: chapter.blocks.map((block, n) => ({ id: `${textId}:${n + 1}`, kind: 'p', ...block })),
      footnotes: [],
    });
  }
}

try {
  await ensureArchiveLayout(archiveDir);
  await book('w-lantern', 'English', [
    { blocks: [{ text: 'The lantern stood by the door.' }, { text: 'Une lanterne, et du pain.', lang: 'fr' }] },
    ...Array.from({ length: 8 }, (_, i) => ({ blocks: [{ text: `On night ${i + 1} the lantern was lit again.` }] })),
  ]);
  await book('w-pain', 'French', [{ blocks: [{ text: 'Il mange son pain.' }] }, { lang: 'en', blocks: [{ text: 'A sharp pain.' }] }]);
  await book('w-plain', '', [{ blocks: [{ text: 'A plain book.' }] }]);
  await book('w-three', 'eng', [{ lang: 'und', blocks: [{ text: 'A book marked in three letters.' }] }]);
  await book('w-crowd', 'English', [{ blocks: Array.from({ length: 30 }, () => ({ text: 'A gimlet on the bench.' })) }, { blocks: [{ text: 'The gimlet again.' }] }]);
  await book('w-thicket', 'English', [{ blocks: Array.from({ length: 250 }, () => ({ text: 'A bramble in the lane.' })) }]);
  await book('w-hedge', 'English', [{ blocks: [{ text: 'One bramble by the gate.' }] }]);
  await fs.mkdir(safeResolve(archiveDir, 'memory', 'notes'), { recursive: true });
  await fs.writeFile(safeResolve(archiveDir, 'memory', 'notes', 'walk.md'), 'I tore my sleeve on a bramble by the lantern today.\n');
  await book('w-beacon', 'English', [{ blocks: [{ text: 'A bright lantern shone across the bay.' }] }]);

  await check('the language is the passage’s: its block, then its chapter, then its book', async () => {
    const at = (workId, n, block) => passageLanguage(archiveDir, { workId, textId: `t-${workId.slice(2)}-${n}`, blockId: block && `t-${workId.slice(2)}-${n}:${block}` });
    assert.equal((await at('w-lantern', 1, 1)).code, 'en');
    assert.equal((await at('w-lantern', 1, 2)).code, 'fr');
    assert.equal((await at('w-pain', 1, 1)).code, 'fr');
    assert.equal((await at('w-pain', 2, 1)).code, 'en');
    assert.equal((await at('w-plain', 1, 1)).code, 'en');
    assert.equal((await at('w-three', 1, 1)).code, 'en');
    assert.equal((await passageLanguage(archiveDir, { workId: '../..' })).code, 'en');
  });

  server = await startServer({ archiveDir, port: 0 });
  const base = `http://${server.host}:${server.port}`;
  const get = async (query, token = server.token) => {
    const res = await fetch(`${base}/api/dictionary/${query}`, { headers: token ? { 'X-Alexandria-Token': token } : {} });
    return { status: res.status, body: await res.json() };
  };

  await check('a French passage gets no English meaning, and says which language it is', async () => {
    const { status, body } = await get('lookup?word=pain&workId=w-pain&textId=t-pain-1');
    assert.equal(status, 200);
    assert.deepEqual(body.language, { code: 'fr', name: 'French' });
    assert.equal(body.dictionary, false);
    assert.equal(body.found, false);
    assert.deepEqual(body.entries, []);
    assert.ok(body.places.some((p) => p.textId === 't-lantern-1'), JSON.stringify(body.places));
  });

  await check('Latin in an English book is looked up as Latin, and a word that neither knows is not', async () => {
    const at = 'workId=w-lantern&textId=t-lantern-1';
    for (const word of ['peccata', 'natura', 'meus']) {
      const { body } = await get(`lookup?word=${word}&${at}`);
      assert.deepEqual([body.language, body.dictionary, body.found], [{ code: 'la', name: 'Latin' }, false, false], word);
    }
    for (const word of ['‘peccata’', 'sed', 'tamen', 'virumque', 'populusque', 'ecce', 'vix', 'meque']) assert.equal((await get(`lookup?word=${encodeURIComponent(word)}&${at}`)).body.language.code, 'la', word);
    for (const word of ['corpus', 'amor']) assert.deepEqual([(await get(`lookup?word=${word}&${at}`)).body].map((b) => [b.language.code, b.found]), [['en', true]], word);
    assert.deepEqual([(await get(`lookup?word=corpusants&${at}`)).body].map((b) => [b.language.code, b.dictionary, b.found]), [['en', true, false]]);
    assert.equal((await get('lookup?word=peccata&workId=w-pain&textId=t-pain-1')).body.language.code, 'fr', 'a French book is not asked for its Latin');
  });

  await check('the other places are yours, a handful, and not the chapter you are reading', async () => {
    const { body } = await get('lookup?word=lantern&workId=w-lantern&textId=t-lantern-2');
    assert.equal(body.found, true);
    assert.equal(body.dictionary, true);
    assert.equal(body.places.length, 5);
    assert.ok(body.places.every((p) => p.textId !== 't-lantern-2' && p.snippet.length));
    assert.equal((await get('lookup?word=lantern&places=0')).body.places, undefined);
  });

  await check('upTo hides passages ahead in the book you are reading while leaving other books and notes free', async () => {
    const ch1 = (await get('lookup?word=lantern&workId=w-lantern&textId=t-lantern-1&upTo=t-lantern-1')).body;
    assert.equal(ch1.places.filter((p) => p.workId === 'w-lantern').length, 0, 'no later chapters of the same book: ' + JSON.stringify(ch1.places));
    assert.ok(ch1.places.some((p) => p.workId === 'w-beacon'), 'another book is still shown: ' + JSON.stringify(ch1.places));
    assert.ok(ch1.places.some((p) => p.kind !== 'passage'), 'your own note is still shown: ' + JSON.stringify(ch1.places));

    const ch3 = (await get('lookup?word=lantern&workId=w-lantern&textId=t-lantern-3&upTo=t-lantern-3&places=all')).body;
    const sameBook = ch3.places.filter((p) => p.workId === 'w-lantern').map((p) => p.textId);
    assert.deepEqual(sameBook, ['t-lantern-1', 't-lantern-2'], 'only earlier chapters of the same book');
    assert.ok(ch3.places.some((p) => p.workId === 'w-beacon'), 'other books stay free in places=all');

    const blockCap = (await get('lookup?word=gimlet&workId=w-crowd&textId=t-crowd-2&upTo=t-crowd-2')).body;
    assert.deepEqual(blockCap.places.map((p) => p.textId), ['t-crowd-1']);
    const blockMid = (await get('lookup?word=gimlet&workId=w-crowd&textId=t-crowd-1&upTo=t-crowd-1')).body;
    assert.deepEqual(blockMid.places, [], 'chapter 2 is hidden when furthest place is chapter 1');
    const blockPartial = (await get('lookup?word=gimlet&workId=w-crowd&textId=t-crowd-2&upTo=t-crowd-1&upToBlock=t-crowd-1:2&places=all')).body;
    assert.deepEqual(blockPartial.places.map((p) => p.blockId), ['t-crowd-1:1', 't-crowd-1:2'], 'upToBlock caps blocks inside the furthest chapter');
  });

  await check('a word picked up with an opening quote is still read as what it is', async () => {
    const { body } = await get(`lookup?places=0&word=${encodeURIComponent('‘tis')}`);
    assert.deepEqual([...new Set(body.entries.map((e) => e.word.toLowerCase()))].filter((w) => w === 'ti'), []);
    assert.ok(body.entries.some((e) => e.word.toLowerCase() === 'it'), JSON.stringify(body.entries.map((e) => e.word)));
  });

  await check('the chapter you are reading cannot crowd out the other places', async () => {
    const { body } = await get('lookup?word=gimlet&workId=w-crowd&textId=t-crowd-1');
    assert.deepEqual(body.places.map((p) => p.textId), ['t-crowd-2']);
    assert.equal(body.more, undefined);
  });

  await check('a chapter is given one place; all the places are there for the asking', async () => {
    const few = (await get('lookup?word=gimlet&workId=w-lantern&textId=t-lantern-1')).body;
    assert.deepEqual([few.places.length, few.more], [2, true], 'one for each chapter, and word that there are more');
    const one = (await get('lookup?word=bench&workId=w-lantern&textId=t-lantern-1&places=0')).body;
    assert.equal(one.more, undefined);
    const single = (await get('lookup?word=door&workId=w-pain&textId=t-pain-1')).body;
    assert.deepEqual([single.places.length, single.more], [1, undefined], 'one place is all there is');
    const all = (await get('lookup?word=gimlet&workId=w-lantern&textId=t-lantern-1&places=all')).body;
    assert.deepEqual([all.places.length, all.more], [31, undefined]);
    assert.deepEqual(all.places.map((p) => p.blockId), [...Array.from({ length: 30 }, (_, i) => `t-crowd-1:${i + 1}`), 't-crowd-2:1'], 'every paragraph, in the order of the book');
  });

  await check('a long book cannot crowd your notes and other books out of all the places', async () => {
    const { places, more } = (await get('lookup?word=bramble&places=all')).body;
    assert.deepEqual([places.length, more], [200, true]);
    const others = places.filter((p) => p.workId !== 'w-thicket');
    assert.ok(others.some((p) => p.workId === 'w-hedge'), JSON.stringify(others));
    assert.ok(others.some((p) => p.kind !== 'passage'), 'the note is there: ' + JSON.stringify(others));
  });

  await check('a word cut at a line end keeps its hyphen only if it needs one', async () => {
    assert.equal((await get(`lookup?places=0&word=${encodeURIComponent('lan-\ntern')}`)).body.word, 'lantern');
    const hyphened = (await get(`lookup?places=0&word=${encodeURIComponent('well-\nknown')}`)).body;
    assert.equal(hyphened.found, true);
  });

  await check('the route refuses no word, a whole sentence, and a caller without the token', async () => {
    assert.equal((await get('lookup?word=')).status, 400);
    assert.equal((await get('lookup?word=%E2%80%94')).status, 400);
    assert.equal((await get(`lookup?word=${'a'.repeat(200)}`)).status, 400);
    assert.ok([401, 403].includes((await get('lookup?word=go', null)).status));
  });

  await check('the folder for your dictionaries of a language is made and shown, and no other folder', async () => {
    const opened = [], open = system.open;
    system.open = async (dir) => { opened.push(dir); return true; };
    const ask = (body, token = server.token) => fetch(`${base}/api/dictionary/folder`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { 'X-Alexandria-Token': token }) }, body: JSON.stringify(body) });
    try {
      const made = await (await ask({ language: 'de' })).json();
      assert.deepEqual([made.folder, made.opened], ['dictionaries/de', true]);
      assert.ok((await fs.stat(path.join(archiveDir, 'dictionaries', 'de'))).isDirectory());
      assert.deepEqual(opened, [made.path]);
      assert.equal((await ask({ language: 'de' })).status, 200, 'and again, when it is already there');
      for (const body of [{ language: '../..' }, { language: 'de/../../x' }, { language: '' }, {}]) assert.equal((await ask(body)).status, 400, JSON.stringify(body));
      assert.ok([401, 403].includes((await ask({ language: 'fr' }, null)).status), 'not without the token');
      assert.equal(opened.length, 2);
    } finally {
      system.open = open;
    }
  });

  await check('the list names each dictionary, its licence and its language', async () => {
    const { body } = await get('list');
    assert.deepEqual(body.dictionaries.map((d) => [d.name, d.language, d.builtIn]), [[WORDNET, 'en', true], [WEBSTER, 'en', true]]);
    assert.match(body.dictionaries[0].licence, /CC BY 4\.0/);
    assert.equal(body.dictionaries[1].licence, 'Public domain');
  });
} finally {
  await server?.close?.();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
