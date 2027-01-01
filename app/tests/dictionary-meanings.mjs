#!/usr/bin/env node
// Sentence-context part of speech, borrowed and plain pronunciation, pre-1930 Webster 1913 historical senses,
// old/dialect forms, verifiable cross-references, and fast (<60 ms) warm lookup with places=0.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { lookup } from '../server/dictionary/english.mjs';
import { plainIpa } from '../server/dictionary/pronounce.mjs';
import { WEBSTER_EXTRA } from '../server/dictionary/webster-extra.mjs';
import { EXTRA as BUILD_EXTRA } from '../scripts/build-dictionary.mjs';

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

const answered = (word, opts) => [...new Set(lookup(word, opts).map((e) => `${e.form ? '>' : ''}${e.word.toLowerCase()}`))];

await check('sentence context puts the right part of speech first and marks sure cases', () => {
  const sallow = lookup('sallow', { before: 'Thou belongest to that hopeless,', after: 'tribe which no wine' })[0];
  assert.equal(sallow.groups[0].pos, 'adjective', 'sallow before noun is adjective, not willow');
  assert.equal(sallow.surePos, true);

  const ply = lookup('ply', { before: 'with my own hand I', after: 'my own shuttle' })[0];
  assert.equal(ply.groups[0].pos, 'verb', 'I ply my shuttle is verb, not yarn ply');
  assert.equal(ply.surePos, true);

  const victualNoun = lookup('victual', { before: 'He carried the', after: 'in a sack' })[0];
  assert.equal(victualNoun.groups[0].pos, 'noun');
  assert.equal(victualNoun.surePos, true);

  const victualVerb = lookup('victual', { before: 'ordered them to', after: 'the ship before dawn' })[0];
  assert.equal(victualVerb.groups[0].pos, 'verb');
  assert.equal(victualVerb.surePos, true);

  const bear = lookup("bear's", { before: 'nor castor oil, nor', after: 'oil, nor train oil' })[0];
  assert.equal(bear.groups[0].pos, 'noun', "possessive bear's is noun, not verb");
  assert.equal(bear.surePos, true);

  const antediluvian = lookup('antediluvian', { before: 'no better than the', after: 'Hindoo.' })[0];
  assert.equal(antediluvian.groups[0].pos, 'adjective');
  assert.equal(antediluvian.surePos, true);

  const fain = lookup('fain', { before: 'We were', after: 'to button up our monkey jackets' })[0];
  assert.equal(fain.groups[0].pos, 'adjective');
  assert.equal(fain.surePos, true);

  // Split parts of a hyphenated compound keep their own POS rather than inheriting the compound's slot.
  const wellFill = lookup("well-fill'd", { before: 'lacking on all your', after: 'shelves' });
  assert.equal(wellFill[0].word, 'well');
  assert.equal(wellFill[0].groups[0].pos, 'adverb');

  // Contraction let’s puts verb "allow" first (never the tennis noun), and arch’d stays verb (never sly adj).
  const lets = lookup('let’s')[0];
  assert.equal(lets.groups[0].pos, 'verb');
  const archd = lookup('arch’d', { before: 'enter the', after: 'gates of a cemetery' })[0];
  assert.equal(archd.groups[0].pos, 'verb');

  // Prepositional "went to bed/school." stays noun (never confidently verb); progressive "was running/runnin'." promotes verb run.
  const bed = lookup('bed', { before: 'He went to', after: '.' })[0];
  assert.equal(bed.groups[0].pos, 'noun');
  assert.notEqual(bed.surePos, true);
  const school = lookup('school', { before: 'He went to', after: '.' })[0];
  assert.equal(school.groups[0].pos, 'noun');
  assert.notEqual(school.surePos, true);
  const running = lookup('running', { before: 'He was', after: '.' })[0];
  assert.equal(running.word, 'run');
  assert.equal(running.groups[0].pos, 'verb');
  const runnin = lookup("runnin'", { before: 'He was', after: '.' })[0];
  assert.equal(runnin.word, 'run');
  assert.equal(runnin.groups[0].pos, 'verb');
});

await check('missing IPA is borrowed cleanly from sibling forms and plain letters appear only when unambiguous', () => {
  const victual = lookup('victual')[0];
  assert.equal(victual.groups[0].ipa[0]?.value, 'ˈvɪtl̩');
  assert.equal(victual.plain, 'VIT-l');

  // Victual keeps its borrowed IPA and VIT-l plain pronunciation when context picks the verb too.
  const victualVerb = lookup('victual', { before: 'ordered them to', after: 'the ship' })[0];
  assert.equal(victualVerb.groups[0].pos, 'verb');
  assert.equal(victualVerb.groups[0].ipa[0]?.value, 'ˈvɪtl̩');
  assert.equal(victualVerb.plain, 'VIT-l');

  const victualled = lookup('victualled')[0];
  assert.equal(victualled.word, 'victual');
  assert.equal(victualled.groups[0].ipa[0]?.value, 'ˈvɪtl̩');
  assert.equal(victualled.plain, 'VIT-l');

  // Heteronyms derive plain pronunciation AFTER POS ordering, and omit when stress patterns conflict.
  const refuseVerb = lookup('refuse', { before: 'I', after: 'to go.' })[0];
  assert.equal(refuseVerb.groups[0].pos, 'verb');
  assert.equal(refuseVerb.plain, 'ri-FYOOZ');
  const recordVerb = lookup('record', { before: 'I will', after: 'it.' })[0];
  assert.equal(recordVerb.groups[0].pos, 'verb');
  assert.match(recordVerb.plain || '', /^ri-KAW/);
  const objectVerb = lookup('object', { before: 'I', after: 'to this.' })[0];
  assert.equal(objectVerb.groups[0].pos, 'verb');
  assert.equal(objectVerb.plain, undefined, 'competing stress patterns within one group omit plain');

  // POS-alternating heteronyms where WordNet copied one undifferentiated IPA across noun and verb omit both IPA and plain
  // rather than show a contradicting pronunciation ("use" /juːs/ on verb, "present" PREZ-unt on verb, "produce" pruh-DYOOS on noun).
  const useVerb = lookup('use', { before: 'I will', after: 'it' })[0];
  assert.equal(useVerb.groups[0].pos, 'verb');
  assert.deepEqual(useVerb.groups[0].ipa, []);
  assert.equal(useVerb.plain, undefined);
  const presentVerb = lookup('present', { before: 'I will', after: 'it' })[0];
  assert.equal(presentVerb.groups[0].pos, 'verb');
  assert.deepEqual(presentVerb.groups[0].ipa, []);
  assert.equal(presentVerb.plain, undefined);
  const produceNoun = lookup('produce', { before: 'The', after: 'was fresh' })[0];
  assert.equal(produceNoun.groups[0].pos, 'noun');
  assert.deepEqual(produceNoun.groups[0].ipa, []);
  assert.equal(produceNoun.plain, undefined);

  // Guard against bad borrows from misleading siblings.
  const master = lookup('master')[0];
  assert.ok(!/\.t$/.test(master.groups[0].ipa[0]?.value || ''), 'master does not truncate -er from mastered');
  const note = lookup('note')[0];
  assert.ok(!/ɪ$/.test(note.groups[0].ipa[0]?.value || ''), 'note does not leave trailing ɪ from noted');

  // Clear IPA produces readable plain letters; ambiguous IPA returns null rather than guessing.
  assert.equal(plainIpa('ˈvɪtl̩'), 'VIT-l');
  assert.equal(plainIpa('pɹɪˈvɛnt'), 'pri-VENT');
  assert.equal(plainIpa('ˈvɪzɪdʒ'), 'VIZ-ij');
  assert.equal(plainIpa('ˈbeɪl.fəl'), 'BAYL-ful');
  assert.equal(plainIpa('ʌnˈkuːθ'), 'un-KOOTH');
  assert.equal(plainIpa('ˈpɛnjʊɹi'), null, 'ambiguous /ʊ/ is omitted');
  assert.equal(plainIpa('saɪn'), null, 'ambiguous /aɪ/ is omitted');
  assert.equal(plainIpa('ʁy'), null, 'non-English IPA is omitted');
});

await check('pre-1930 books carry a distinct Webster 1913 sense matching the part of speech, and skip [Obs.] when a living sense exists after 1700', () => {
  // Early-modern books (<= 1700) still surface obsolete senses like KJV "prevent" ("To go before").
  const preventEarly = lookup('prevent', { before: 'shall not', after: 'them which are asleep', year: 1611 })[0];
  assert.equal(preventEarly.historical?.year, 1913);
  assert.match(preventEarly.historical?.definition || '', /To go before/i);
  // Modern / 19th-century books (> 1700) do not show an [Obs.] 1913 sense when a living sense exists for the same use.
  const propose1851 = lookup('propose', { before: 'I do not', after: 'to write an ode', year: 1851 })[0];
  assert.match(propose1851.groups[0].senses[0].definition, /propose or intend/i);
  assert.equal(propose1851.historical, undefined, 'propose does not show obsolete "To set forth. [Obs.]"');
  assert.equal(lookup('prevent', { before: 'to', after: 'it', year: 2020 })[0].historical, undefined);

  const cleaveOld = lookup('cleave', { before: 'Laurel crowns', after: 'to deserts', year: 1841 })[0];
  assert.match(cleaveOld.groups[0].senses[0].definition, /stick or hold together/i, 'cleave to puts adhere/stick sense first');
  // When nearby "together" already selects WordNet's "stick or hold together", 1913 does not duplicate it.
  const cleaveTogether = lookup('cleave', { before: 'they', after: 'together', year: 1851 })[0];
  assert.match(cleaveTogether.groups[0].senses[0].definition, /stick or hold together/i);
  assert.equal(cleaveTogether.historical, undefined);

  const whaleOld = lookup('whale', { before: 'the great', after: 'rose', year: 1851 })[0];
  assert.equal(whaleOld.historical?.year, 1913);
  assert.match(whaleOld.historical?.definition || '', /aquatic mammal|Cetacea/i);

  // Restored public-domain Webster 1913 senses for fain, hypo/hypos, and inured, plus Webster's "See Leech, a physician" for leach.
  const fainOld = lookup('fain', { before: 'We were', after: 'to button up', year: 1851 })[0];
  assert.match(fainOld.historical?.definition || '', /Well-pleased; glad/i);
  const hyposOld = lookup('hypos', { before: 'whenever my', after: 'get such an upper hand', year: 1851 })[0];
  assert.match(hyposOld.historical?.definition || '', /Hypochondria/i);
  const inuredOld = lookup('inured', { before: 'have duly', after: 'to you', year: 1855 })[0];
  assert.match(inuredOld.historical?.definition || '', /take or have effect/i);
  const leachOld = lookup("leach's", { before: 'no skill of', after: 'art', year: 1851 })[0];
  assert.match(leachOld.historical?.definition || '', /See Leech, a physician/i);
  assert.deepEqual(leachOld.historical?.refs, ['Leech']);

  // Paraphrase of the same leading concept ("air moving..." vs "Air naturally in motion...") does not attach as a distinct 1913 sense.
  const windOld = lookup('wind', { before: 'The', after: 'blows.', year: 1900 })[0];
  assert.equal(windOld.historical, undefined, 'same-concept paraphrase is not attached as a distinct 1913 sense');
  assert.equal(windOld.plain, undefined, 'heteronymic noun wind omits ambiguous plain pronunciation');
  const spleenOld = lookup('spleen', { before: 'driving off the', after: 'and regulating', year: 1851 })[0];
  assert.equal(spleenOld.historical, undefined, 'anatomical spleen paraphrase is not attached as 1913 sense');

  // Verb complement grammar (to + verb, to + person, person + that, that + clause, inverted auxiliary questions).
  const proposeTo = lookup('propose', { before: 'I do not', after: 'to write an ode', year: 1851 })[0];
  assert.equal(proposeTo.groups[0].pos, 'verb');
  assert.match(proposeTo.groups[0].senses[0].definition, /propose or intend/i);
  const proposeMarry = lookup('propose', { before: 'He meant to', after: 'to Elizabeth in June', year: 1851 })[0];
  assert.match(proposeMarry.groups[0].senses[0].definition, /marry/i);
  const proposeToast = lookup('propose', { before: 'He rose to', after: 'a toast at dinner', year: 1851 })[0];
  assert.match(proposeToast.groups[0].senses[0].definition, /proposal/i);
  const meanTo = lookup('mean', { before: 'I did not', after: 'to offend you', year: 1851 })[0];
  assert.match(meanTo.groups[0].senses[0].definition, /have in mind as a purpose/i);
  const meanThat = lookup('mean', { before: 'The shortage will', after: 'that we must ration water', year: 1851 })[0];
  assert.match(meanThat.groups[0].senses[0].definition, /logical consequence/i);
  const meanQ = lookup('mean', { before: 'What does this word', after: 'in Greek?', year: 1851 })[0];
  assert.equal(meanQ.groups[0].pos, 'verb');
  assert.match(meanQ.groups[0].senses[0].definition, /express or convey/i);
  const resolveTo = lookup('resolve', { before: 'He did', after: 'to keep silent', year: 1851 })[0];
  assert.match(resolveTo.groups[0].senses[0].definition, /reach a decision/i);
  const observeThat = lookup('observe', { before: 'I', after: 'that the wind has turned', year: 1851 })[0];
  assert.match(observeThat.groups[0].senses[0].definition, /make mention of/i);
  const strikeThat = lookup('strike', { before: 'It did', after: 'me that he was right', year: 1851 })[0];
  assert.match(strikeThat.groups[0].senses[0].definition, /impact/i);
  const affectTo = lookup('affect', { before: 'He did', after: 'to despise all praise', year: 1851 })[0];
  assert.match(affectTo.groups[0].senses[0].definition, /make believe/i);
  assert.equal(affectTo.historical, undefined, 'affect does not show already-covered sense 1 as 1913');

  // Sentence words and domains promote the matching sense inside the chosen POS group.
  const hullSea = lookup("hull's", { before: 'all four oceans, her old', after: 'complexion', year: 1851 })[0];
  assert.match(hullSea.groups[0].senses[0].definition, /frame or body of ship/i);
  assert.equal(hullSea.matchedSense, true);
  const repleteWith = lookup('replete', { before: 'Has this mind, so', after: 'with ideas', year: 1818 })[0];
  assert.match(repleteWith.groups[0].senses[0].definition, /deeply filled/i);
  const redolentWith = lookup('redolent', { before: 'jewelled tusks, and', after: 'with myrrh', year: 1851 })[0];
  assert.match(redolentWith.groups[0].senses[0].definition, /odorous/i);
  const lashFast = lookup("lash'd", { before: 'My captain', after: 'fast with his own hands', year: 1855 })[0];
  assert.match(lashFast.groups[0].senses[0].definition, /bind with a rope/i);

  // Mid-sentence capitalized proper names without their own dictionary entry are not turned into common words ("fan", "gay").
  assert.deepEqual(lookup("Fanning's", { before: 'off lone', after: 'Island', year: 1851 }), []);
  assert.deepEqual(lookup("Gay-Header's", { before: 'adventure of the', after: 'will be sure', year: 1851 }), []);
  // Mother-o'-pearl resolves directly; unlisted compounds split into parts carry compound: true.
  assert.equal(lookup("mother-o'-pearl")[0].word, 'mother-of-pearl');
  const splitComp = lookup("just-open'd");
  assert.equal(splitComp[0].compound, true);

  // Strict POS match prevents a 1913 verb sense from attaching to a noun ("Cook's" != "cuckoo").
  const cookOld = lookup("Cook's", { before: 'the', after: 'galley', year: 1851 })[0];
  assert.equal(cookOld.groups[0].pos, 'noun');
  assert.ok(!/cuckoo/i.test(cookOld.historical?.definition || ''), 'verb 1913 sense does not attach to noun');

  // Explicit register markers carry quiet tags without inventing text.
  assert.equal(lookup("o'er")[0].tag, 'poetic');
  assert.equal(lookup("ain't")[0].tag, 'dialect');
  assert.equal(lookup('forsooth')[0].groups[0].senses[0].tag, 'dated');
});

await check('old forms, contractions, aphaeresis and dialect spellings reach the right word', () => {
  assert.ok(answered('thoo').includes('>thou'));
  assert.deepEqual(answered("let's"), ['>let', '>us']);
  assert.equal(answered("saw'st")[0], '>see');
  assert.ok(!answered("saw'st").includes('>saw'));
  assert.deepEqual(answered("warn't"), ['>be', '>not']);
  assert.ok(!/To wear/i.test(lookup("warn't")[0].brief || ''), "warn't resolves to verb be, not obsolete 'were = to wear'");
  assert.equal(lookup("warn't")[0].contraction, true, "two-word contraction carries contraction: true");
  assert.equal(lookup("don't")[0].contraction, true, "don't carries contraction: true");
  assert.deepEqual(answered("didn't"), ['>did', '>not']);
  assert.deepEqual(answered("hadn't"), ['>had', '>not']);
  assert.equal(Boolean(lookup("'bout")[0].contraction), false, "single-word aphaeresis is not a two-word contraction");
  assert.equal(Boolean(lookup("he'd")[0].contraction), false, "single-part 'd contraction is not marked multi-part");
  assert.equal(answered("'bout")[0], '>about');
  assert.ok(answered("runnin'").includes('>running') || answered("runnin'").includes('>run'));
  assert.equal(answered("not'ing")[0], '>nothing');
  // Contraction briefs read cleanly: no Gutenberg #29765 truncated quote on "be", no stray leading dot on I'm/I've, no trailing Etym on Might.
  assert.equal(lookup('be')[0].brief, 'To exist actually, or in the world of fact.');
  assert.equal(lookup("warn't")[0].brief, 'To exist actually, or in the world of fact.');
  assert.ok(!/to have ex|Pope/i.test(lookup("warn't")[0].brief || ''), 'warn’t brief has no garbled quote');
  assert.equal(lookup("I'm")[0].brief, 'A contraction of I am.');
  assert.equal(lookup("I've")[0].brief, 'Colloquial contraction of I have.');
  assert.equal(lookup("mightn't")[0].brief, 'imp. of May.');
});

await check('scripts/build-dictionary.mjs EXTRA stays in sync with server/dictionary/webster-extra.mjs', () => {
  assert.deepEqual([...BUILD_EXTRA].sort(), [...WEBSTER_EXTRA.keys()].sort());
  assert.ok(BUILD_EXTRA.size >= 8, 'all restored Webster entries are included');
});

await check('cross-references name only real dictionary headwords and ignore quotation proper nouns', () => {
  // Bare Webster pointers ("o'er", "durst", "spake") put the resolved base word first and keep the pointer entry with its refs below.
  assert.equal(lookup("o'er")[0].word.toLowerCase(), 'over');
  assert.deepEqual(lookup("o'er").find((e) => e.refs?.includes('Over'))?.refs, ['Over']);
  assert.deepEqual(lookup("ain't")[0].refs, ["An't"]);
  assert.equal(lookup('durst')[0].word.toLowerCase(), 'dare');
  assert.deepEqual(lookup('durst').find((e) => e.refs?.includes('Dare'))?.refs, ['Dare']);
  assert.equal(lookup('spake')[0].word.toLowerCase(), 'speak');
  assert.equal(lookup('spake').find((e) => e.brief === 'archaic imp. of Speak.')?.brief, 'archaic imp. of Speak.');
  assert.deepEqual(lookup('spake').find((e) => e.refs?.includes('Speak'))?.refs, ['Speak']);
  // Quotation proper nouns ("of England", "of Italy") are not cross-references.
  assert.ok(!(lookup("they've")[0].refs || []).includes('Italy'));
  assert.ok(!(lookup("we've")[0].refs || []).includes('England'));
});

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dict-meanings-'));
const archiveDir = path.join(root, 'archive');
let server = null;

try {
  await ensureArchiveLayout(archiveDir);
  const dir = safeResolve(archiveDir, 'books', 'w-moby');
  await atomicWriteJson(safeResolve(dir, 'meta.json'), { id: 'w-moby', title: 'Moby-Dick', author: 'Herman Melville', language: 'English', year: 1851 });
  await atomicWriteJson(safeResolve(dir, 'text', '001.json'), {
    id: 't-moby-1',
    workId: 'w-moby',
    title: 'Chapter 1',
    blocks: [{ id: 't-moby-1:1', kind: 'p', text: 'Thou belongest to that hopeless, sallow tribe; I ply my shuttle to prevent harm.' }],
    footnotes: [],
  });

  server = await startServer({ archiveDir, port: 0 });
  const base = `http://${server.host}:${server.port}`;
  const get = async (query) => {
    const t0 = performance.now();
    const res = await fetch(`${base}/api/dictionary/lookup?${query}`, { headers: { 'X-Alexandria-Token': server.token } });
    return { status: res.status, body: await res.json(), ms: performance.now() - t0 };
  };

  await check('HTTP lookup reads book year from meta.json, applies before/after context, and answers warm lookups fast', async () => {
    const q1 = new URLSearchParams({ word: 'sallow', before: 'that hopeless,', after: 'tribe', workId: 'w-moby', textId: 't-moby-1', places: '0' });
    const r1 = await get(q1);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.entries[0].groups[0].pos, 'adjective');
    assert.equal(r1.body.entries[0].surePos, true);

    const q2 = new URLSearchParams({ word: 'fain', before: 'We were', after: 'to button up', workId: 'w-moby', textId: 't-moby-1', places: '0' });
    const r2 = await get(q2);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.entries[0].historical?.year, 1913);
    assert.match(r2.body.entries[0].historical?.definition || '', /Well-pleased; glad/i);

    const q3 = new URLSearchParams({ word: 'propose', before: 'I do not', after: 'to write an ode', workId: 'w-moby', textId: 't-moby-1', places: '0' });
    const r3 = await get(q3);
    assert.equal(r3.status, 200);
    assert.match(r3.body.entries[0].groups[0].senses[0].definition, /propose or intend/i);
    assert.equal(r3.body.entries[0].historical, undefined);

    // Warm lookup latency with places=0 stays fast (well under 60ms locally; generous ceiling for busy CI runners).
    const samples = [];
    for (const word of ['insular', 'victual', 'ply', 'visage', 'cleave']) {
      const { ms } = await get(new URLSearchParams({ word, workId: 'w-moby', textId: 't-moby-1', places: '0' }));
      samples.push(ms);
    }
    const median = samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
    assert.ok(median < 250, `warm lookup median ${median.toFixed(1)} ms`);
  });
} finally {
  await server?.close?.();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
