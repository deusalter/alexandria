// fetch-passages.mjs — cut short, exact public-domain passages out of Project Gutenberg
// plain-text files and write _build/passages.json.
//
//   node fetch-passages.mjs <dir-with-downloads> [--print]
//
// <dir-with-downloads> holds one sub-folder per source, e.g. 2701/pg2701.txt
// (downloaded with: curl -sL https://www.gutenberg.org/cache/epub/<id>/pg<id>.txt).
// Nothing here is typed from memory: every passage is sliced between a start
// and an end marker found in the downloaded file, then typographically normalised.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.argv[2];
const PRINT = process.argv.includes('--print');
if (!DIR) { console.error('usage: node fetch-passages.mjs <download-dir> [--print]'); process.exit(2); }

const cache = new Map();
const load = (rel) => {
  if (!cache.has(rel)) cache.set(rel, fs.readFileSync(path.join(DIR, rel), 'utf8').replace(/\r/g, '').replace(/^\uFEFF/, ''));
  return cache.get(rel);
};

const rx = (marker) => new RegExp(
  marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]'));

function cut(raw, start, end, after) {
  let from = 0;
  if (after) { const a = rx(after).exec(raw); if (!a) throw new Error('after-anchor not found: ' + after); from = a.index; }
  const s = rx(start).exec(raw.slice(from));
  if (!s) throw new Error('start not found: ' + start);
  const si = from + s.index;
  const e = rx(end).exec(raw.slice(si));
  if (!e) throw new Error('end not found: ' + end);
  return raw.slice(si, si + e.index + e[0].length);
}

const ELISION = /^(?:[tT] ?(?:is|was|were|will|would)\b|em\b|gainst\b|mid\b|neath\b|scape\b|twixt\b)/;

function typography(s) {
  s = s.replace(/\[\d+\]/g, '').replace(/\{\d+[a-z]?\}/g, '');          // footnote markers
  s = s.replace(/_/g, '');                                               // _italics_
  s = s.replace(/[ \t]*--[ \t]*/g, '—');                                  // -- → em dash
  s = s.replace(/\.\.\.\./g, '.…').replace(/\.\.\./g, '…');
  // straight double quotes
  s = s.replace(/"/g, (m, i) => (i === 0 || /[\s(\[—‘]/.test(s[i - 1])) ? '“' : '”');
  // straight single quotes
  s = s.replace(/'/g, (m, i) => {
    const prev = i === 0 ? ' ' : s[i - 1];
    if (!/[\s(\[—“]/.test(prev)) return '’';
    return ELISION.test(s.slice(i + 1)) ? '’' : '‘';
  });
  // wrong-way curly apostrophes in some transcriptions (‘tis → ’tis)
  s = s.replace(/‘(?=[tT] ?(?:is|was|were|will|would)\b)/g, '’');
  return s;
}

function prose(text, o = {}) {
  let paras = text.split(/\n\s*\n/).map(p => p.split('\n').map(l => l.trim()).join(' '));
  if (o.joinParas) paras = [paras.join(' ')];
  return paras.map(p => typography(p).replace(/\s+/g, ' ').replace(/ ([,;:.?!])/g, '$1').trim()).filter(Boolean).join('\n\n');
}

function verse(text) {
  const lines = text.split('\n').map(l => l.replace(/\s{2,}\d+\s*$/, '').trim());
  const out = [];
  for (const l of lines) { if (l === '' && (out.length === 0 || out[out.length - 1] === '')) continue; out.push(l); }
  while (out.length && out[out.length - 1] === '') out.pop();
  return typography(out.join('\n')).replace(/[ \t]{2,}/g, ' ');
}

// ─────────────────────────────────────────────────────────────────────────────
// SOURCES
// ─────────────────────────────────────────────────────────────────────────────
const G = (id) => `${id}/pg${id}.txt`;
const WORKS = {
  'w-moby-dick': { gutenberg: 2701, title: 'Moby Dick; Or, The Whale', author: 'Herman Melville', translator: null, file: G(2701), passages: [
    { loc: 'ch. 1, “Loomings”', start: 'Once more. Say you are in the country', end: 'meditation and water are wedded for ever.' },
    { loc: 'ch. 12, “Biographical”', start: 'Queequeg was a native of Rokovoko', end: 'true places never are.' },
    { loc: 'ch. 35, “The Mast-Head”', start: '“Why, thou monkey,” said a harpooneer', end: 'every shore the round globe over.' },
    { loc: 'ch. 58, “Brit”', start: 'Consider all this; and then turn to this green', end: 'thou canst never return!' },
  ]},
  'w-confessions': { gutenberg: 3296, title: 'The Confessions of St. Augustine', author: 'Augustine of Hippo', translator: 'E. B. Pusey', file: G(3296), passages: [
    { loc: 'Book I, ch. 1', start: 'Great art Thou, O Lord, and greatly to be praised', end: 'until it repose in Thee.' },
    { loc: 'Book XI, ch. 14', start: 'For what is time? Who can readily', end: 'time present were not.' },
  ]},
  'w-religio-medici': { gutenberg: 586, title: 'Religio Medici, Hydriotaphia, and the Letter to a Friend', author: 'Sir Thomas Browne', translator: null, file: G(586), passages: [
    { loc: 'Part I, sect. 15', start: 'I could never content my contemplation', end: 'a divided piece and endless volume.' },
  ]},
  'w-montaigne': { gutenberg: 3600, title: 'Essays of Michel de Montaigne — Complete', author: 'Michel de Montaigne', translator: 'Charles Cotton (ed. W. Carew Hazlitt, 1877)', file: G(3600), passages: [
    { loc: 'Book I, ch. 9, “Of Liars”', after: 'OF LIARS\n\nThere is not', start: 'There is not a man living whom it would so little become', end: 'commonly coupled with infirm judgment.' },
    { loc: 'Book III, ch. 2, “Of Repentance”', start: 'Now, though the features of my picture alter and change', end: 'not only by fortune, but also by intention.' },
  ]},
  'w-lucretius': { gutenberg: 785, title: 'On the Nature of Things', author: 'Titus Lucretius Carus', translator: 'William Ellery Leonard', file: G(785), passages: [
    { loc: 'Book II, proem, ll. 1–17', form: 'verse', start: "'Tis sweet, when, down the mighty main, the winds", end: 'For summits of power and mastery of the world.' },
  ]},
  'w-anatomy': { gutenberg: 10800, title: 'The Anatomy of Melancholy', author: 'Robert Burton', translator: null, file: G(10800), passages: [
    { loc: 'Part. 2, Sect. 2, Memb. 4, “Exercise rectified of Body and Mind”', start: 'Methinks it would please any man to look upon a geographical map', end: 'Mercator, Hondius, &c.?' },
    { loc: '“Democritus Junior to the Reader”', start: 'As a good housewife out of divers fleeces', end: 'Whom have I injured?' },
  ]},
  'w-marriage-heaven-hell': { gutenberg: 45315, title: 'The Marriage of Heaven and Hell', author: 'William Blake', translator: null, file: G(45315), passages: [
    { loc: 'plate 14', start: 'If the doors of perception were cleansed', end: 'narrow chinks of his cavern.' },
  ]},
  'w-ancient-mariner': { gutenberg: 11101, title: 'Coleridge’s Ancient Mariner and Select Poems', author: 'Samuel Taylor Coleridge', translator: null,
    edition: 'Scribner English Classics, ed. F. H. Sykes, 1908; text of J. Dykes Campbell’s Globe edition (the 1834 text, with the marginal gloss of 1817)', file: G(11101), passages: [
    { loc: 'Part IV, ll. 263–271', form: 'verse', start: 'The moving Moon went up the sky,', end: 'A still and awful red.' },
    { loc: 'marginal gloss to Part IV', start: 'In his loneliness and fixedness he yearneth', end: 'there is a silent joy at their arrival.' },
    { loc: 'Part II, ll. 119–126', form: 'verse', start: 'Water, water, every where,\n  And all the boards did shrink;', end: 'Upon the slimy sea.' },
  ]},
  'w-keats-letters': { gutenberg: 35698, title: 'Letters of John Keats to His Family and Friends', author: 'John Keats', translator: null, edition: 'ed. Sidney Colvin (Macmillan, 1891)', file: G(35698), passages: [
    { loc: 'letter XXIV, to George and Thomas Keats, Hampstead, 22 December 1817', start: 'I had not a dispute, but a disquisition, with Dilke', end: 'or rather obliterates all consideration.' },
  ]},
  'w-walden': { gutenberg: 205, title: 'Walden, and On The Duty Of Civil Disobedience', author: 'Henry David Thoreau', translator: null, file: G(205), passages: [
    { loc: '“Spring”', start: 'We need the tonic of wildness', end: 'We can never have enough of Nature.' },
    { loc: '“Conclusion”', start: 'What does Africa,—what does the West stand for?', end: 'opening new channels, not of trade, but of thought.' },
  ]},
  'w-cape-cod': { gutenberg: 34392, title: 'Cape Cod', author: 'Henry David Thoreau', translator: null, edition: 'Thomas Y. Crowell, 1908 (ill. Clifton Johnson)', file: G(34392), passages: [
    { loc: 'ch. VIII, “The Highland Light”', start: 'He spoke of the anxiety and sense of responsibility', end: 'That were surely a summer-strained mercy.' },
    { loc: 'ch. VIII, “The Highland Light”', start: 'Our host said that the frost, too, on the windows', end: 'only one such accident is pardoned.' },
    { loc: 'ch. X, “Provincetown” (closing paragraph)', start: 'But this shore will never be more attractive than it is now.', end: 'A man may stand there and put all America behind him.' },
  ]},
  'w-thoreau-journal': { gutenberg: 57393, title: 'Journal 01, 1837-1846 (The Writings of Henry David Thoreau, vol. 7)', author: 'Henry David Thoreau', translator: null, edition: 'ed. Bradford Torrey (Houghton Mifflin, 1906)', file: G(57393), passages: [
    { loc: 'Journal, March 1842 (among the entries following March 23)', start: 'In the New England noontide I have discovered', end: 'My mind contemplates them, as Brahma his scribe.' },
  ]},
  'w-dickinson': { gutenberg: 12242, title: 'Poems by Emily Dickinson, Three Series, Complete', author: 'Emily Dickinson', translator: null, edition: 'ed. Mabel Loomis Todd and T. W. Higginson (1890–96)', file: G(12242), passages: [
    { loc: 'First Series (1890), III. Nature, XXXI', form: 'verse', start: "There's a certain slant of light,", end: 'On the look of death.' },
    { loc: 'First Series (1890), IV. Time and Eternity, VII, “Setting Sail”', form: 'verse', start: 'Exultation is the going', end: 'Of the first league out from land?' },
  ]},
  'w-leaves-of-grass': { gutenberg: 1322, title: 'Leaves of Grass', author: 'Walt Whitman', translator: null, file: G(1322), passages: [
    { loc: 'Sea-Drift, “As I Ebb’d with the Ocean of Life”, §2', form: 'verse', start: 'As I wend to the shores I know not,', end: 'Gather, and merge myself as part of the sands and drift.' },
  ]},
  'w-origin': { gutenberg: 1228, title: 'On the Origin of Species By Means of Natural Selection', author: 'Charles Darwin', translator: null, edition: 'first edition, 1859', file: G(1228), passages: [
    { loc: 'ch. IX, “On the Imperfection of the Geological Record”', start: 'For my part, following out Lyell’s metaphor', end: 'our consecutive, but widely separated formations.' },
  ]},
  'w-beagle': { gutenberg: 944, title: 'The Voyage of the Beagle', author: 'Charles Darwin', translator: null, file: G(944), passages: [
    { loc: 'ch. IV, “Rio Negro to Bahia Blanca”', start: 'One day I rode to a large salt-lake, or Salina', end: 'offers an extraordinary spectacle.' },
    { loc: 'ch. IV, “Rio Negro to Bahia Blanca”', start: 'This salt is crystallized in great cubes', end: 'is mixed with that from these salinas.' },
  ]},
  'w-cosmos': { gutenberg: 14565, title: 'Cosmos: A Sketch of the Physical Description of the Universe, Vol. 1', author: 'Alexander von Humboldt', translator: 'E. C. Otté', file: G(14565), passages: [
    { loc: 'vol. 1, Author’s Preface', start: 'The principal impulse by which I was directed', end: 'would be nothing more than a vain illusion.' },
  ]},
  'w-swanns-way': { gutenberg: 7178, title: 'Swann’s Way', author: 'Marcel Proust', translator: 'C. K. Scott Moncrieff', file: G(7178), passages: [
    { loc: '“Overture”', start: 'But when from a long-distant past nothing subsists', end: 'the vast structure of recollection.' },
  ]},
  'w-ulysses': { gutenberg: 4300, title: 'Ulysses', author: 'James Joyce', translator: null, file: G(4300), passages: [
    { loc: 'episode 3, “Proteus”', start: 'Ineluctable modality of the visible: at least that', end: 'Shut your eyes and see.' },
  ]},
  'w-to-the-lighthouse': { gutenberg: null, source: 'Project Gutenberg Australia, eBook 0100101 (https://gutenberg.net.au/ebooks01/0100101.txt)', title: 'To the Lighthouse', author: 'Virginia Woolf', translator: null, file: 'gau-lighthouse/0100101.txt', passages: [
    { loc: 'Part III, “The Lighthouse”, section 3', start: 'What is the meaning of life? That was all', end: 'this was of the nature of a revelation.' },
    { loc: 'Part I, “The Window”, section 11', start: 'Losing personality, one lost the fret', end: 'until she became the thing she looked at—that light, for example.', endRaw: 'until she became the thing she looked at--that light,\nfor example.' },
  ]},
  'w-heart-of-darkness': { gutenberg: 219, title: 'Heart of Darkness', author: 'Joseph Conrad', translator: null, file: G(219), passages: [
    { loc: 'part I', start: 'Now when I was a little chap I had a passion for maps.', end: 'The glamour’s off.', note: 'Marlow speaking; the paragraph’s opening quotation mark is omitted.' },
    { loc: 'part I', start: 'True, by this time it was not a blank space any more.', end: 'It had become a place of darkness.', note: 'Marlow speaking; the paragraph’s opening quotation mark is omitted.' },
  ]},
  'w-snark': { gutenberg: 13, title: 'The Hunting of the Snark: An Agony in Eight Fits', author: 'Lewis Carroll', translator: null, file: G(13), passages: [
    { loc: 'Fit the Second, “The Bellman’s Speech”', form: 'verse', start: 'He had bought a large map representing the sea,', end: 'A perfect and absolute blank!”' },
  ]},
  'w-sylvie-bruno': { gutenberg: 48795, title: 'Sylvie and Bruno Concluded (Illustrated)', author: 'Lewis Carroll', translator: null, edition: 'Macmillan, 1893', file: G(48795), passages: [
    { loc: 'ch. XI, “The Man in the Moon”', start: '“What a useful thing a pocket-map is!” I remarked.', end: 'I assure\nyou it does nearly as well.', append: '”',
      note: 'Closing quotation mark supplied: Mein Herr’s speech continues in the original.' },
  ]},
  'w-pym': { gutenberg: 51060, title: 'The Narrative of Arthur Gordon Pym of Nantucket', author: 'Edgar Allan Poe', translator: null, file: G(51060), passages: [
    { loc: 'ch. XXV, final journal entry', start: '_March 22._ The darkness had materially increased', end: 'of the perfect whiteness of the snow.' },
  ]},
  'w-frankenstein': { gutenberg: 84, title: 'Frankenstein; or, The Modern Prometheus', author: 'Mary Wollstonecraft Shelley', translator: null, file: G(84), passages: [
    { loc: 'Letter 1 (Walton to Mrs. Saville, on the North Pole)', start: 'There, Margaret, the sun is for ever\nvisible', end: 'a land never before imprinted by\nthe foot of man.' },
  ]},
  'w-odyssey': { gutenberg: 1728, title: 'The Odyssey of Homer', author: 'Homer', translator: 'S. H. Butcher and A. Lang', file: G(1728), passages: [
    { loc: 'Book XI (the prophecy of Teiresias)', start: 'But when thou hast slain the\nwooers in thy halls', end: 'to each in order due.' },
  ]},
  'w-kjv': { gutenberg: 10, title: 'The King James Version of the Bible', author: null, translator: 'Authorized Version, 1611', file: G(10), passages: [
    { loc: 'Genesis 19:24–26', joinParas: true, strip: /\b\d+:\d+ /g, start: 'Then the LORD rained upon Sodom', end: 'she became a\npillar of salt.' },
    { loc: 'Job 38:4–5, 16', joinParas: true, strip: /\b\d+:\d+ /g, pieces: [
        { start: 'Where wast thou when I laid the foundations of the earth?', end: 'who hath\nstretched the line upon it?' },
        { start: 'Hast thou entered into the springs of the sea?', end: 'walked in the search of the depth?' } ], sep: '\n\n' },
    { loc: 'Matthew 5:13', joinParas: true, start: 'Ye are the salt of the earth:', end: 'to be trodden under foot of men.' },
    { loc: 'Leviticus 2:13', joinParas: true, start: 'And every oblation of thy meat offering shalt thou season with\nsalt;', end: 'with all thine offerings thou shalt\noffer salt.' },
  ]},
  'w-tempest': { gutenberg: 23042, title: 'The Tempest', author: 'William Shakespeare', translator: null, edition: 'The Works of William Shakespeare, Cambridge Edition, ed. W. G. Clark and J. Glover (1863)', file: G(23042), passages: [
    { loc: 'Act I, scene 2, ll. 396–404 (Ariel’s song)', form: 'verse', start: 'Full fathom five thy father lies;', end: 'Hark! now I hear them,--Ding-dong, bell.',
      replace: [[/^\s*_Ari\._\s*/m, ''], [/\n\s*\n/g, '\n']], note: 'Speech prefix “Ari.” removed before the last line; “Burthen:” is the edition’s stage direction.' },
  ]},
  'w-donne': { gutenberg: 48688, title: 'The Poems of John Donne, Volume 1 (of 2)', author: 'John Donne', translator: null, edition: 'ed. Herbert J. C. Grierson (Oxford, Clarendon Press, 1912), old spelling', file: G(48688), passages: [
    { loc: '“Hymne to God my God, in my sicknesse”, ll. 6–15', form: 'verse', after: '_Hymne to God my God, in my sicknesse._', start: 'Whilst my Physitians by their love are growne', end: 'So death doth touch the Resurrection.' },
  ]},
  'w-arnold': { gutenberg: 27739, title: 'Poetical Works of Matthew Arnold', author: 'Matthew Arnold', translator: null, edition: 'Macmillan, 1890', file: G(27739), passages: [
    { loc: '“Switzerland”, 5. “To Marguerite—Continued”, first stanza', form: 'verse', start: 'Yes! in the sea of life enisled,', end: 'And then their endless bounds they know.' },
    { loc: '“Switzerland”, 5. “To Marguerite—Continued”, last stanza', form: 'verse', start: "Who order'd, that their longing's fire", end: "The unplumb'd, salt, estranging sea." },
  ]},
  'w-hopkins': { gutenberg: 22403, title: 'Poems of Gerard Manley Hopkins', author: 'Gerard Manley Hopkins', translator: null, edition: 'ed. Robert Bridges (Humphrey Milford, 1918)', file: G(22403), passages: [
    { loc: 'no. 2, “Heaven-Haven: A nun takes the veil”', form: 'verse', start: 'I HAVE desired to go', end: 'And out of the swing of the sea.',
      replace: [[/^(\s*)I HAVE desired/, '$1I have desired']], note: 'The edition sets the poem’s first words in capitals (“I HAVE”); lower-cased here.' },
  ]},
  'w-swift': { gutenberg: 14353, title: 'The Poems of Jonathan Swift, D.D., Volume 1', author: 'Jonathan Swift', translator: null, edition: 'ed. William Ernst Browning (G. Bell and Sons, 1910)', file: G(14353), passages: [
    { loc: '“On Poetry: A Rhapsody” (1733)', form: 'verse', start: 'So geographers, in Afric maps,', end: 'Place elephants for want of towns.' },
  ]},
  'w-pensees': { gutenberg: 18269, title: 'Pascal’s Pensées', author: 'Blaise Pascal', translator: 'W. F. Trotter', file: G(18269), passages: [
    { loc: '§206', start: 'The eternal silence of these infinite spaces', end: 'frightens me.' },
    { loc: '§72', start: 'This is our true state; this is what makes us incapable', end: 'and the earth opens to\nabysses.' },
  ]},
  'w-family-of-engineers': { gutenberg: 280, title: 'Records of a Family of Engineers', author: 'Robert Louis Stevenson', translator: null, edition: 'Chatto & Windus, 1912', file: G(280), passages: [
    { loc: 'ch. III, “The Building of the Bell Rock”', start: 'Off the mouths of the Tay and the Forth', end: 'it was a favourite resting-place of\nseals.' },
    { loc: 'ch. III, “The Building of the Bell Rock” (Robert Stevenson’s journal, Tuesday, 18th Aug. 1807)', start: 'In a short time the Bell Rock was laid completely under water', end: 'in the smoothest and calmest state of the sea.' },
  ]},
  'w-stevenson-essays': { gutenberg: 492, title: 'Essays in the Art of Writing', author: 'Robert Louis Stevenson', translator: null, file: G(492), passages: [
    { loc: '“My First Book: ‘Treasure Island’”', start: 'I am told\nthere are people who do not care for maps', end: 'seeing it grow populous with fairy armies.' },
  ]},
  'w-pliny': { gutenberg: 60688, title: 'The Natural History of Pliny, Volume 5 (of 6)', author: 'Pliny the Elder', translator: 'John Bostock and H. T. Riley', edition: 'Bohn’s Classical Library, 1856', file: G(60688), passages: [
    { loc: 'Book XXXI, ch. 41, “The various properties of salt”', start: 'We may conclude, then, by Hercules!', end: 'is derived.' },
  ]},
  'w-zhuangzi-giles': { gutenberg: 59709, title: 'Chuang Tzŭ: Mystic, Moralist, and Social Reformer', author: 'Zhuangzi (Chuang Tzŭ)', translator: 'Herbert A. Giles', edition: 'London: Bernard Quaritch, 1889', file: G(59709), passages: [
    { loc: 'ch. II, “The Identity of Contraries”', start: 'Once upon a time, I, Chuang Tzŭ, dreamt I was a butterfly', end: 'The transition is called _Metempsychosis_.' },
    { loc: 'ch. XXVI, “Contingencies”', start: 'The _raison d\'être_ of a fish-trap is the fish.', end: 'with whom I may be able to converse?',
      note: 'Spoken by Chuang Tzŭ; the enclosing quotation marks of the speech are omitted.' },
  ]},
  'w-leopardi': { gutenberg: 55236, title: 'I Canti', author: 'Giacomo Leopardi', translator: null, language: 'it', file: G(55236), passages: [
    { loc: 'XII, “L’infinito”', form: 'verse', start: "Sempre caro mi fu quest'ermo colle,", end: "E il naufragar m'è dolce in questo mare." },
  ]},
  'w-encantadas': { gutenberg: 15859, title: 'The Piazza Tales', author: 'Herman Melville', translator: null, file: G(15859), passages: [
    { loc: '“The Encantadas; or, Enchanted Isles”, Sketch First, “The Isles at Large”', start: 'The difference in\nthe reckonings of navigators', end: 'or Enchanted Group.' },
    { loc: '“The Encantadas; or, Enchanted Isles”, Sketch First, “The Isles at Large”', start: 'However wavering their place may seem', end: 'the very body of cadaverous death.' },
  ]},
  'w-scott-journals': { gutenberg: 11579, title: 'Scott’s Last Expedition, Volume I', author: 'Robert Falcon Scott', translator: null, edition: 'arr. Leonard Huxley (Smith, Elder, 1913)', file: G(11579), passages: [
    { loc: 'Journal, Wednesday, January 17 [1912], Camp 69, at the Pole', start: 'Great God! this is an awful place', end: 'I wonder if we can do it.' },
  ]},
};

// ─────────────────────────────────────────────────────────────────────────────
const out = {};
const problems = [];
for (const [id, w] of Object.entries(WORKS)) {
  const raw = load(w.file);
  const rec = { gutenberg: w.gutenberg, title: w.title, author: w.author, translator: w.translator };
  if (w.edition) rec.edition = w.edition;
  if (w.language) rec.language = w.language;
  if (w.source) rec.source = w.source;
  else rec.source = `Project Gutenberg eBook #${w.gutenberg} (https://www.gutenberg.org/ebooks/${w.gutenberg})`;
  rec.passages = [];
  for (const p of w.passages) {
    try {
      const form = p.form || 'prose';
      const pieces = (p.pieces || [{ start: p.start, end: p.endRaw || p.end }]).map(pc => {
        let t = cut(raw, pc.start, pc.end, p.after);
        for (const [a, b] of p.replace || []) t = t.replace(a, b);
        if (p.strip) t = t.replace(p.strip, '');
        return form === 'verse' ? verse(t) : prose(t, p);
      });
      let text = pieces.join(p.sep || '\n\n') + (p.append || '');
      const entry = { loc: p.loc, form, text };
      if (p.note) entry.note = p.note;
      rec.passages.push(entry);
      // lint
      const words = text.split(/\s+/).length, lines = text.split('\n').filter(Boolean).length;
      const bad = [];
      if (/["']|--|_|\.\.\.|  |\[\d|\{\d/.test(text)) bad.push('artefact');
      if (/\s\d{1,4}$/m.test(text) && form === 'verse') bad.push('line-number?');
      if (form === 'prose' && (words < 25 || words > 180)) bad.push(`len ${words}w`);
      if (form === 'verse' && (lines < 4 || lines > 16)) bad.push(`len ${lines}l`);
      if (bad.length) problems.push(`${id} · ${p.loc}: ${bad.join(', ')}`);
      if (PRINT) console.log(`\n=== ${id} · ${p.loc} · ${form} · ${form === 'verse' ? lines + ' lines' : words + ' words'}\n${text}`);
    } catch (e) { problems.push(`${id} · ${p.loc}: ${e.message}`); }
  }
  out[id] = rec;
}

fs.writeFileSync(path.join(HERE, 'passages.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
const n = Object.values(out).reduce((a, w) => a + w.passages.length, 0);
console.log(`\nwrote passages.json: ${Object.keys(out).length} works, ${n} passages`);
if (problems.length) console.log('\nLINT:\n' + problems.join('\n'));
