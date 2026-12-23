#!/usr/bin/env node
// Your own dictionaries: StarDict and tab-separated files read in place from <archive>/dictionaries/.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { languageOf } from '../server/dictionary/lookup.mjs';
import { unmarked } from '../server/dictionary/stardict.mjs';
import { headwords } from '../server/dictionary/latin.mjs';
import { keyOf, listYours, lookupYours, releaseYours } from '../server/dictionary/yours.mjs';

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

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };

/** A gzip file in dictzip's chunks, as dictzip itself writes them. */
function dictzip(bytes, length) {
  const chunks = [];
  for (let at = 0; at < bytes.length; at += length) chunks.push(zlib.deflateRawSync(bytes.subarray(at, at + length), { finishFlush: zlib.constants.Z_FULL_FLUSH }));
  const table = Buffer.concat([u16(1), u16(length), u16(chunks.length), ...chunks.map((c) => u16(c.length))]);
  const extra = Buffer.concat([Buffer.from('RA'), u16(table.length), table]);
  const tail = Buffer.alloc(8);
  tail.writeUInt32LE(zlib.crc32(bytes), 0);
  tail.writeUInt32LE(bytes.length, 4);
  return Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 4 | 8, 0, 0, 0, 0, 0, 3]), u16(extra.length), extra, Buffer.from('x.dict\0'), ...chunks, Buffer.from([3, 0]), tail]);
}

/** entries: [[word, meaning]]; synonyms: [[form, word]]. */
async function stardict(dir, name, entries, { synonyms = [], sequence = 'm', zip = 0, gzip = false, info = [] } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const idx = [];
  const data = [];
  let at = 0;
  for (const [word, meaning] of entries) {
    const bytes = Buffer.from(meaning);
    idx.push(Buffer.from(`${word}\0`), u32(at), u32(bytes.length));
    data.push(bytes);
    at += bytes.length;
  }
  const syn = synonyms.flatMap(([form, word]) => [Buffer.from(`${form}\0`), u32(entries.findIndex((e) => e[0] === word))]);
  const base = path.join(dir, name);
  await fs.writeFile(`${base}.ifo`, ["StarDict's dict ifo file", 'version=2.4.2', `bookname=${name} dictionary`, `wordcount=${entries.length}`,
    `idxfilesize=${Buffer.concat(idx).length}`, ...(sequence ? [`sametypesequence=${sequence}`] : []), ...info, ''].join('\n'));
  await fs.writeFile(`${base}.idx`, Buffer.concat(idx));
  if (syn.length) await fs.writeFile(`${base}.syn`, Buffer.concat(syn));
  const all = Buffer.concat(data);
  if (zip) await fs.writeFile(`${base}.dict.dz`, dictzip(all, zip));
  else if (gzip) await fs.writeFile(`${base}.dict.dz`, zlib.gzipSync(all));
  else await fs.writeFile(`${base}.dict`, all);
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dictionary-yours-'));
const archive = path.join(root, 'archive');
const dictionaries = path.join(archive, 'dictionaries');
const look = (word, ...codes) => lookupYours(archive, codes, word, languageOf);
let server = null;

/** Every file under dictionaries, with its size and time: looking words up must change none of them. */
async function state() {
  const out = [];
  for (const entry of await fs.readdir(dictionaries, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const stat = await fs.lstat(file);
    out.push(`${path.relative(archive, file)} ${entry.isFile() ? `${stat.size} ${stat.mtimeMs}` : ''}`);
  }
  return out.sort();
}

try {
  await ensureArchiveLayout(archive);

  await check('with no dictionaries folder nothing is covered and nothing is made', async () => {
    assert.deepEqual(await look('amo', 'la'), { entries: [], covered: false, skipped: [] });
    await assert.rejects(fs.stat(dictionaries), { code: 'ENOENT' });
  });

  const long = 'to love, to be fond of. '.repeat(40);
  await stardict(path.join(dictionaries, 'la', 'lewis'), 'lewis', [['amo', long], ['cano', 'to sing'], ['iam', 'now, already'], ['os1', 'the mouth'], ['os2', 'a bone']],
    { synonyms: [['amavi', 'amo'], ['cecini', 'cano'], ['amatum', 'amo']], zip: 100 });
  await stardict(path.join(dictionaries, 'grc'), 'liddell', [['λόγος', '<b>word</b><br>reckoning <a href="https://example.com/x">account</a><script>alert(1)</script><img src="x.png">'], ['ψυχή', 'breath, life, soul']],
    { sequence: 'h', synonyms: [['λόγου', 'λόγος']] });
  await stardict(path.join(dictionaries, 'French'), 'mixed', [['pain', 'm' + 'bread\0' + 'h<i>a loaf</i>\0']], { sequence: '', gzip: true });
  await fs.mkdir(path.join(dictionaries, 'fr'), { recursive: true });
  await fs.writeFile(path.join(dictionaries, 'fr', 'mine.tsv'), '\uFEFFpain|pains\tdu pain\\nbread\r\nchat\t<b>cat</b>\r\nno tab here\r\n');

  // Broken ones, each in its own way, beside the good ones.
  const broken = path.join(dictionaries, 'la', 'broken');
  await fs.mkdir(broken, { recursive: true });
  await fs.writeFile(path.join(broken, 'not-stardict.ifo'), 'hello\n');
  await fs.writeFile(path.join(broken, 'alone.ifo'), "StarDict's dict ifo file\nbookname=Alone\n");
  await stardict(broken, 'cut', [['amo', 'x']]);
  await fs.writeFile(path.join(broken, 'cut.idx'), 'amo\0\0');
  await stardict(broken, 'short', [['amo', 'a long meaning that is then cut away']]);
  await fs.writeFile(path.join(broken, 'short.dict'), 'a');
  await stardict(broken, 'torn', [['amo', 'meaning']], { zip: 4 });
  await fs.writeFile(path.join(broken, 'torn.dict.dz'), 'not gzip at all');
  await fs.writeFile(path.join(broken, 'empty.tsv'), 'nothing\n');
  await fs.writeFile(path.join(dictionaries, 'loose.tsv'), 'a\tb\n');
  await fs.mkdir(path.join(dictionaries, 'Downloads'), { recursive: true });

  const before = await state();

  await check('a headword is found with its meaning, under the dictionary’s own name', async () => {
    const { entries, covered } = await look('cano', 'la');
    assert.equal(covered, true);
    assert.deepEqual(entries, [{ word: 'cano', source: 'lewis dictionary', texts: ['to sing'] }]);
    assert.equal((await look('amo', 'la')).entries[0].texts[0], long.trim(), 'read across many dictzip chunks');
  });

  await check('an inflected word is found through the dictionary’s own list of forms, and not otherwise', async () => {
    const { entries } = await look('cecini', 'la');
    assert.deepEqual(entries.map((e) => [e.word, e.form]), [['cano', 'cecini']]);
    // λόγοις is a form of λόγος too, but Greek has no table: only what the dictionary lists is found.
    assert.deepEqual((await look('λόγοις', 'grc')).entries, []);
  });

  await check('the table of Latin forms knows what a form may be of, and is small', async () => {
    for (const [form, head] of [['amauit', 'amo'], ['uirum', 'uir'], ['fato', 'fatum'], ['fuerunt', 'sum'], ['cecini', 'cano'], ['regibus', 'rex'], ['armis', 'arma'],
      // Adjectives go under the masculine of the plain degree, whatever form of them is asked.
      ['fortem', 'fortis'], ['grauem', 'grauis'], ['felicem', 'felix'], ['facilem', 'facilis'], ['acrem', 'acer'], ['pulchrae', 'pulcher'], ['nostra', 'noster'],
      ['nigrum', 'niger'], ['nullam', 'nullus'], ['totam', 'totus'], ['solius', 'solus'], ['alterius', 'alter'], ['bonarum', 'bonus'], ['fortiorem', 'fortis'],
      // The short perfects.
      ['petiit', 'peto'], ['audierunt', 'audio'], ['iit', 'eo'], ['amasse', 'amo'], ['amarunt', 'amo'], ['audisse', 'audio'],
      ['hortatur', 'hortor'], ['eius', 'is'], ['cuius', 'qui'], ['tulit', 'fero'], ['potest', 'possum'], ['duobus', 'duo'], ['tribus', 'tres'], ['eunt', 'eo']]) {
      assert.ok(headwords(form).includes(head), `${form}: ${headwords(form)}`);
    }
    for (const nothing of ['xyzzy', '', 'a0', 'zzzzzzzz', '__proto__']) assert.deepEqual(headwords(nothing), [], nothing);
    const { size } = await fs.stat(new URL('../server/dictionary/latin-forms.bin', import.meta.url));
    assert.ok(size < 3_000_000, `${size} bytes`);
  });

  await check('an inflected Latin word reaches your dictionary though it lists no forms, and only in Latin', async () => {
    const dir = path.join(dictionaries, 'la', 'bare');
    await stardict(dir, 'bare', [['amo', 'to love'], ['uir', 'a man'], ['uirus', 'slime'], ['fatum', 'fate'], ['canis', 'a dog'], ['cano', 'to sing'], ['quoque', 'also']]);
    const bare = async (word) => (await look(word, 'la')).entries.filter((e) => e.source === 'bare dictionary').map((e) => [e.word, e.form]);
    assert.deepEqual(await bare('amavit'), [['amo', 'amavit']]);
    assert.deepEqual(await bare('virum'), [['uir', 'virum'], ['uirus', 'virum']]);
    assert.deepEqual(await bare('fato'), [['fatum', 'fato']]);
    assert.deepEqual(await bare('canis'), [['canis', undefined], ['cano', 'canis']], 'the word itself comes first');
    assert.deepEqual(await bare('virumque'), [['uir', 'virumque'], ['uirus', 'virumque']]);
    assert.deepEqual(await bare('quoque'), [['quoque', undefined]]);
    assert.deepEqual(await bare('xyzzyque'), []);
    // The same letters in a French dictionary are a French word.
    await fs.writeFile(path.join(dictionaries, 'fr', 'latin.tsv'), 'amo\tnot French\n');
    assert.equal((await look('amavit', 'fr')).entries.length, 0);
    await fs.rm(path.join(dictionaries, 'fr', 'latin.tsv'));
    await fs.rm(dir, { recursive: true });
  });

  await check('Latin is found however i, j, u and v are written, and homographs are all given', async () => {
    assert.equal(keyOf('Jam', 'la'), keyOf('iam', 'la'));
    assert.equal((await look('jam', 'la')).entries[0].word, 'iam');
    assert.equal((await look('Amāuī', 'la')).entries[0].word, 'amo');
    assert.deepEqual((await look('os', 'la')).entries.map((e) => e.texts[0]), ['the mouth', 'a bone']);
  });

  await check('Greek is found without its accents, and markup comes out as plain words', async () => {
    for (const word of ['λόγος', 'λογος', 'ΛΟΓΟΣ', 'λόγου']) assert.equal((await look(word, 'grc')).entries[0]?.word, 'λόγος', word);
    const [entry] = (await look('λόγος', 'grc')).entries;
    assert.equal(entry.texts[0], 'word\nreckoning account');
    assert.equal(unmarked('<entryFree>cano (<sense n="I">old) </sense><sense n="II">Lit.</sense><sense n="III">Fig.</sense></entryFree>').trim(), 'cano (old) \nII. Lit.\nIII. Fig.');
    assert.match(unmarked('a &amp; <style>p{}</style><p>b</p>'), /^a & \s*b\s*$/);
  });

  await check('entries with several kinds of field, a plain gzip and a tab file are read', async () => {
    const { entries } = await look('pain', 'fr');
    assert.deepEqual(entries.map((e) => [e.source, e.texts[0]]), [['mine', 'du pain\nbread'], ['mixed dictionary', 'bread\na loaf']]);
    assert.deepEqual((await look('pains', 'fr')).entries.map((e) => [e.word, e.form]), [['pain', 'pains']]);
    assert.equal((await look('chat', 'fr')).entries[0].texts[0], 'cat');
  });

  await check('each broken file is named with its reason, and the good ones still answer', async () => {
    const { entries, skipped } = await look('amo', 'la');
    assert.equal(entries.length, 1);
    const files = skipped.map((s) => s.file).sort();
    assert.deepEqual(files, ['Downloads', 'la/broken/alone.ifo', 'la/broken/cut.ifo', 'la/broken/empty.tsv', 'la/broken/not-stardict.ifo', 'la/broken/short.ifo', 'la/broken/torn.ifo', 'loose.tsv']);
    assert.ok(skipped.every((s) => /[a-z]{3}.*\.$/.test(s.reason)), JSON.stringify(skipped));
  });

  await check('the files are only read', async () => {
    releaseYours();
    await look('amo', 'la');
    await listYours(archive, languageOf);
    assert.deepEqual(await state(), before);
  });

  await check('a file you change is read again', async () => {
    await fs.writeFile(path.join(dictionaries, 'fr', 'mine.tsv'), 'chien\tdog, a longer meaning than before\n');
    assert.equal((await look('chien', 'fr')).entries.length, 1);
    assert.equal((await look('chat', 'fr')).entries.length, 0);
  });

  await check('a large dictionary is indexed without holding the server still, and then answers quickly', async () => {
    // Spelled in letters: a number at the end of a headword counts homographs.
    const name = (i) => `verbum ${[...i.toString(26)].map((c) => String.fromCharCode(97 + parseInt(c, 26))).join('')}`;
    const many = Array.from({ length: 120_000 }, (_, i) => [name(i), 'a word']);
    const big = path.join(dictionaries, 'eo');
    await stardict(big, 'big', many, { zip: 58_000 });
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 5);
    await look(name(7), 'eo');
    clearInterval(beat);
    assert.ok(longest < 1000, `the server stood still for ${longest.toFixed(0)} ms`);
    const t0 = performance.now();
    assert.equal((await look(name(119_999), 'eo')).entries.length, 1);
    assert.ok(performance.now() - t0 < 200, `${(performance.now() - t0).toFixed(0)} ms`);
    await fs.rm(big, { recursive: true });
  });

  await atomicWriteJson(safeResolve(archive, 'books', 'w-aeneid', 'meta.json'), { id: 'w-aeneid', title: 'Aeneis', language: 'Latin' });
  await atomicWriteJson(safeResolve(archive, 'books', 'w-phaedo', 'meta.json'), { id: 'w-phaedo', title: 'Phaedo', language: 'Greek' });
  server = await startServer({ archiveDir: archive, port: 0 });
  const get = async (query) => (await fetch(`http://${server.host}:${server.port}/api/dictionary/${query}`, { headers: { 'X-Alexandria-Token': server.token } })).json();

  await check('a Latin passage is answered from your Latin dictionary, and never in English', async () => {
    const body = await get('lookup?word=cano,&workId=w-aeneid&places=0');
    assert.deepEqual([body.language.code, body.dictionary, body.found], ['la', true, true]);
    assert.deepEqual(body.entries.map((e) => e.source), ['lewis dictionary']);
    assert.ok(body.skipped.length);
    const none = await get('lookup?word=rosa&workId=w-aeneid&places=0');
    assert.deepEqual([none.dictionary, none.found, none.entries], [true, false, []]);
  });

  await check('a Greek passage with no modern Greek dictionary is answered from the ancient one', async () => {
    const body = await get(`lookup?word=${encodeURIComponent('ψυχὴ·')}&workId=w-phaedo&places=0`);
    assert.equal(body.language.code, 'el');
    assert.equal(body.entries[0].source, 'liddell dictionary');
  });

  await check('a language with no dictionary says so', async () => {
    const body = await get('lookup?word=Haus&lang=de&places=0');
    assert.deepEqual([body.language.name, body.dictionary, body.found], ['German', false, false]);
  });

  await check('a Greek file that cannot be read does not hide the ancient one, and an elision may be a koronis', async () => {
    await fs.mkdir(path.join(dictionaries, 'el'), { recursive: true });
    await fs.writeFile(path.join(dictionaries, 'el', 'bad.ifo'), 'hello\n');
    const { entries, covered, skipped } = await look('ψυχή', 'el', 'grc');
    assert.deepEqual([covered, entries[0]?.source], [true, 'liddell dictionary']);
    assert.ok(skipped.some((s) => s.file === 'el/bad.ifo'));
    assert.equal(keyOf('ἀλλ\u1fbd', 'grc'), keyOf('ἀλλ’', 'grc'));
    await fs.rm(path.join(dictionaries, 'el'), { recursive: true });
  });

  await check('one bad entry leaves the good ones, a file in another encoding is named, spaces are not shown', async () => {
    const es = path.join(dictionaries, 'es');
    await stardict(es, 'half', [['os1', 'good'], ['os2', 'x']]);
    const idx = await fs.readFile(path.join(es, 'half.idx'));
    idx.writeUInt32BE(9999, idx.length - 8); // the second entry's place, past the end of the text
    await fs.writeFile(path.join(es, 'half.idx'), idx);
    await fs.writeFile(path.join(es, 'spaced.tsv'), ' perro \tdog\n');
    await fs.writeFile(path.join(es, 'latin1.tsv'), Buffer.from('a\u00f1o\tyear\n', 'latin1'));
    await fs.writeFile(path.join(es, 'wide.tsv'), Buffer.from('luz\tlight\n', 'utf16le'));
    const { entries, skipped } = await look('os', 'es');
    assert.deepEqual(entries.map((e) => e.texts[0]), ['good']);
    assert.deepEqual(skipped.filter((s) => s.file.startsWith('es/')).map((s) => s.file).sort(), ['es/half.ifo', 'es/latin1.tsv', 'es/wide.tsv']);
    assert.equal((await look('perro', 'es')).entries[0].word, 'perro');
    await fs.rm(es, { recursive: true });
  });

  await check('past two hundred files the rest are said to be left out', async () => {
    const nl = path.join(dictionaries, 'nl');
    await fs.mkdir(nl, { recursive: true });
    await Promise.all(Array.from({ length: 230 }, (_, i) => fs.writeFile(path.join(nl, `${String(i).padStart(3, '0')}.tsv`), 'wa\twhat\n')));
    const { skipped } = await look('wa', 'nl');
    assert.equal(skipped.filter((s) => /Only the first 200/.test(s.reason)).length, 1);
    await fs.rm(nl, { recursive: true });
  });

  await check('the list names your dictionaries and what was left out', async () => {
    const body = await get('list');
    const yours = body.dictionaries.filter((d) => !d.builtIn);
    assert.deepEqual(yours.map((d) => [d.language, d.name, d.words]).sort(), [['fr', 'mine', 1], ['fr', 'mixed dictionary', 1], ['grc', 'liddell dictionary', 2], ['la', 'lewis dictionary', 5], ['la', 'short dictionary', 1]]);
    assert.ok(yours.every((d) => d.file.startsWith('dictionaries/')));
    assert.ok(body.skipped.some((s) => s.file === 'loose.tsv'));
  });
} finally {
  releaseYours();
  await server?.close?.();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
