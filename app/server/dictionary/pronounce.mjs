// Pronunciation helpers: borrowing missing IPA from sibling forms in the dictionary, and turning unambiguous English IPA
// into plain readable letters ("VIT-l"). Anything doubtful returns null rather than guessing wrong.

/** Finds the first WordNet IPA string kept under a dictionary key. */
function ipaAt(dict, key) {
  const rows = dict.find('words', key);
  if (!rows) return null;
  for (const [, groups] of rows) {
    for (const [, , ipa] of groups) {
      if (ipa?.length && ipa[0]?.[0]) return ipa[0];
    }
  }
  return null;
}

/**
 * When a headword has no IPA of its own (like "victual"), looks for an inflected or closely derived sibling in the
 * dictionary ("victuals" -> /ˈvɪtl̩z/) and strips the matching phonetic suffix cleanly ("ˈvɪtl̩").
 */
export function borrowIpa(dict, word) {
  const w = String(word || '').toLowerCase();
  if (!w || w.length < 2 || /[^a-z'-]/.test(w)) return null;

  const endsTD = /[td]e?$/.test(w);
  const endsSibilant = /(?:s|x|z|ch|sh|ce|ge|se|ze)$/.test(w);
  const candidates = [];

  // Plural / 3sg -s, -es, -ies (skip misleading homographs like "more" -> "mores").
  if (w !== 'more') {
    candidates.push([w + 's', endsSibilant ? /(?:ɪz|əz)$/ : /[sz]$/]);
    if (/(?:s|x|z|ch|sh|o)$/.test(w)) candidates.push([w + 'es', /(?:ɪz|əz|[sz])$/]);
    if (/[^aeiou]y$/.test(w)) candidates.push([w.slice(0, -1) + 'ies', /[sz]$/]);
  }
  // Past / participle -ed, -d, doubled consonant + ed: only strip ɪd/əd when the stem ends in t/d.
  const edStrip = endsTD ? /(?:ɪd|əd)$/ : /[td]$/;
  if (w.endsWith('e')) candidates.push([w + 'd', edStrip]);
  else {
    candidates.push([w + 'ed', edStrip]);
    if (/[bdfglmnprtz]$/.test(w)) candidates.push([w + w.at(-1) + 'ed', edStrip]);
  }
  // Progressive -ing
  if (w.endsWith('e') && !w.endsWith('ee')) candidates.push([w.slice(0, -1) + 'ing', /\.?ɪŋ$/]);
  else {
    candidates.push([w + 'ing', /\.?ɪŋ$/]);
    if (/[bdfglmnprtz]$/.test(w)) candidates.push([w + w.at(-1) + 'ing', /\.?ɪŋ$/]);
  }
  // Derived -ly, -ness
  if (/[^aeiou]y$/.test(w)) candidates.push([w.slice(0, -1) + 'ily', /\.?li$/]);
  else candidates.push([w + 'ly', /\.?li$/]);
  candidates.push([w + 'ness', /\.?n[əɪ]s$/]);

  for (const [sib, strip] of candidates) {
    const found = ipaAt(dict, sib);
    if (!found) continue;
    const [val, variety] = found;
    if (!strip.test(val)) continue;
    // Remove suffix and any dangling syllable dot before a final consonant (e.g. "ˈtɜɹ.n" -> "ˈtɜɹn").
    const stem = val.replace(strip, '').replace(/\.$/, '').replace(/\.([^aeiouɑæɛɪɒɔʊʌəɜɚɝ]+)$/, '$1');
    // Keep only if a real vowel/syllabic core remains and no malformed bare syllable boundary.
    if (stem.length >= 2 && /[aeiouɑæɛɪɒɔʊʌəɜɚɝl̩n̩m̩]/i.test(stem) && !/^[ˈˌ.]/.test(stem.slice(-1))) {
      return variety ? { value: stem, variety } : { value: stem };
    }
  }
  return null;
}

// Ordered multi-char IPA tokens first, then single-char tokens. Every entry maps unambiguously to plain English letters.
// Ambiguous phonemes (/ʊ/, /aɪ/, non-English symbols) are intentionally rejected so plainIpa returns null rather than guess.

const TOKENS = [
  // Syllabic consonants
  ['l̩', 'l', true, false],
  ['n̩', 'n', true, false],
  ['m̩', 'm', true, false],
  // Optional rhotic parentheticals
  ['(ɹ)', '', false, false],
  ['(r)', '', false, false],
  // Affricates
  ['tʃ', 'ch', false, false],
  ['t͡ʃ', 'ch', false, false],
  ['dʒ', 'j', false, false],
  ['d͡ʒ', 'j', false, false],
  // Centering diphthongs (consume following rhotic cleanly)
  ['ɛəɹ', 'air', false, false],
  ['ɛər', 'air', false, false],
  ['ɛə', 'air', false, false],
  ['eəɹ', 'air', false, false],
  ['eər', 'air', false, false],
  ['ɪəɹ', 'eer', false, false],
  ['ɪər', 'eer', false, false],
  // Diphthongs and long vowels
  ['eɪ', 'ay', false, false],
  ['oʊ', 'oh', false, false],
  ['əʊ', 'oh', false, false],
  ['aʊ', 'ow', false, false],
  ['ɔɪ', 'oy', false, false],
  ['iː', 'ee', false, false],
  ['uː', 'oo', false, false],
  ['ɑː', 'ah', false, false],
  ['ɔː', 'aw', false, false],
  ['ɜː', 'ur', false, false],
  ['ɜɹ', 'ur', false, false],
  ['ɜr', 'ur', false, false],
  ['ɝ', 'ur', false, false],
  ['ɚ', 'er', false, false],
  // Short vowels (4th flag = short checked vowel that prefers closing with a single following consonant when stressed)
  ['ɪ', 'i', false, true],
  ['ɨ', 'i', false, true],
  ['ɛ', 'e', false, true],
  ['æ', 'a', false, true],
  ['ʌ', 'u', false, true],
  ['ɒ', 'o', false, true],
  ['ɔ', 'aw', false, false],
  ['ɑ', 'ah', false, false],
  ['a', 'a', false, true],
  ['e', 'e', false, true],
  ['i', 'ee', false, false],
  ['u', 'oo', false, false],
  ['ə', 'uh', false, false],
  // Consonants
  ['ʃ', 'sh', false, false],
  ['ʒ', 'zh', false, false],
  ['θ', 'th', false, false],
  ['ð', 'th', false, false],
  ['ŋ', 'ng', false, false],
  ['ɹ', 'r', false, false],
  ['r', 'r', false, false],
  ['ɡ', 'g', false, false],
  ['g', 'g', false, false],
  ['j', 'y', false, false],
  ['p', 'p', false, false],
  ['b', 'b', false, false],
  ['t', 't', false, false],
  ['d', 'd', false, false],
  ['k', 'k', false, false],
  ['f', 'f', false, false],
  ['v', 'v', false, false],
  ['s', 's', false, false],
  ['z', 'z', false, false],
  ['h', 'h', false, false],
  ['m', 'm', false, false],
  ['n', 'n', false, false],
  ['l', 'l', false, false],
  ['w', 'w', false, false],
];

const VOWELS = new Set(['air', 'eer', 'ay', 'oh', 'ow', 'oy', 'ee', 'oo', 'ah', 'aw', 'ur', 'er', 'i', 'e', 'a', 'u', 'o', 'uh']);
const NO_CODA = new Set(['h', 'w', 'y']);

/**
 * Turns an English IPA string into plain readable syllables (e.g. "ˈvɪtl̩" -> "VIT-l", "pɹɪˈvɛnt" -> "pri-VENT").
 * Returns null whenever any symbol is unknown, ambiguous, or produces an awkward/unclear respelling.
 */
export function plainIpa(raw) {
  const s = String(raw || '').trim().replace(/^\/|\/$/g, '');
  if (!s || /\s/.test(s)) return null;
  // Reject ambiguous diphthongs / standalone /ʊ/ (keeping oʊ/əʊ/aʊ) and /aɪ/ rather than guessing.
  if (/(?<![oəa])ʊ|aɪ|ɑɪ/.test(s)) return null;

  const parts = []; // { stress: 0|1|2, chunks: [{ text, isVowel, isShort, syllabic }] }
  let cur = { stress: 0, chunks: [] };
  const pushCur = () => {
    if (cur.chunks.length) parts.push(cur);
    cur = { stress: 0, chunks: [] };
  };

  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (ch === '.') { pushCur(); i += 1; continue; }
    if (ch === 'ˈ') { pushCur(); cur.stress = 1; i += 1; continue; }
    if (ch === 'ˌ') { pushCur(); cur.stress = 2; i += 1; continue; }
    if (ch === 'ː') return null;

    let hit = null;
    for (const tok of TOKENS) {
      if (s.startsWith(tok[0], i)) { hit = tok; break; }
    }
    if (!hit) return null;

    const [sym, out, syllabic, isShort] = hit;
    i += sym.length;
    if (!out) continue;
    if (syllabic) {
      // If current syllable only holds an onset consonant (e.g. ".dn̩" in abandon), keep it with the syllabic consonant.
      if (cur.chunks.length && cur.chunks.every((c) => !c.isVowel)) {
        cur.chunks.push({ text: 'u', isVowel: true, isShort: false, syllabic: false });
        cur.chunks.push({ text: out, isVowel: false, isShort: false, syllabic: false });
        pushCur();
      } else {
        if (cur.chunks.length) pushCur();
        parts.push({ stress: 0, chunks: [{ text: out, isVowel: true, isShort: false, syllabic: true }] });
      }
      continue;
    }
    cur.chunks.push({ text: out, isVowel: VOWELS.has(out), isShort, syllabic: false });
  }
  pushCur();

  if (!parts.length) return null;

  // Reject a bare short /e/ at the very end of the word (usually non-standard transcription of /eɪ/ as in "ways" /wez/).
  const lastChunk = parts.at(-1)?.chunks.at(-1);
  if (lastChunk?.text === 'e') return null;

  // Split multi-vowel parts cleanly into syllables.
  const syllables = [];
  for (const part of parts) {
    const vowelIdx = [];
    part.chunks.forEach((c, idx) => { if (c.isVowel) vowelIdx.push(idx); });
    if (vowelIdx.length <= 1) {
      syllables.push(part);
      continue;
    }
    let start = 0;
    for (let k = 0; k < vowelIdx.length - 1; k++) {
      const v1 = vowelIdx[k], v2 = vowelIdx[k + 1];
      const gap = v2 - v1 - 1;
      const sylStress = k === 0 ? part.stress : 0;
      let splitAt;
      if (gap === 0) {
        splitAt = v1 + 1;
      } else if (gap === 1) {
        const c = part.chunks[v1 + 1];
        // Short stressed vowel prefers closing with a single consonant ("VIZ-ij", "PROD-i-gul", "in-VET-uh-rit").
        splitAt = (sylStress === 1 && part.chunks[v1].isShort && !NO_CODA.has(c.text)) ? v1 + 2 : v1 + 1;
      } else {
        splitAt = v1 + 2;
      }
      syllables.push({ stress: sylStress, chunks: part.chunks.slice(start, splitAt) });
      start = splitAt;
    }
    syllables.push({ stress: 0, chunks: part.chunks.slice(start) });
  }

  // Every syllable must have a vowel or syllabic core; reject broken consonant-only fragments.
  if (syllables.some((syl) => !syl.chunks.some((c) => c.isVowel))) return null;

  const renderSyl = (syl) => {
    let text = '';
    for (let i = 0; i < syl.chunks.length; i++) {
      const c = syl.chunks[i];
      const next = syl.chunks[i + 1]?.text || '';
      if (c.text === 'uh' && next && /^(?:l|n|m|s|t|d)$/.test(next)) text += 'u';
      else text += c.text;
    }
    return syl.stress === 1 ? text.toUpperCase() : text.toLowerCase();
  };

  const out = syllables.length === 1
    ? renderSyl({ ...syllables[0], stress: 1 })
    : syllables.map(renderSyl).join('-');

  if (!out || out.length > 32 || /--/.test(out) || /^-|-$/.test(out)) return null;
  return out;
}

// English POS-alternating heteronyms (stress shift, -s/-z voicing, -ate reduction, or vowel shift between noun/adj and verb).
// When WordNet copies one undifferentiated IPA across both parts of speech (e.g. "use" /juːs/ on verb, "present" /ˈpɹɛzənt/
// on verb, "produce" /pɹəˈdjuːs/ on noun), we suppress that undifferentiated pronunciation rather than show the wrong one.
const HETERONYMS = new Set(`
  abuse alternate animate appropriate approximate articulate associate attribute
  bow buffet close combat commune compact compound compress concert conduct confine conflict conscript console construct consummate content contest contract contrast converse convert convict coordinate
  degenerate deliberate delegate descant desert desolate detail diffuse digest discount duplicate
  elaborate envelop escort estimate excuse exploit export extract
  ferment frequent graduate house
  impact implant import incense incline increase insert insult intimate invalid
  lead live minute misconduct moderate
  object overthrow
  perfect permit pervert polish predicate present proceeds produce progress project protest
  read rebel recess record recount redo refuse refund reject relay repeat research resume row
  second segment separate sow subject survey suspect
  tear torment transfer transport upset use wind wound
`.trim().split(/\s+/));

/**
 * True when `entry` is a known POS-alternating heteronym whose WordNet groups all carry the exact same undifferentiated
 * IPA string (meaning the dictionary did not distinguish noun/adj vs verb pronunciations).
 */
export function hasUndifferentiatedHeteronymIpa(entry) {
  if (!entry?.groups || entry.groups.length < 2) return false;
  if (!HETERONYMS.has(String(entry.word || '').toLowerCase())) return false;
  const posList = new Set(entry.groups.map((g) => g.pos));
  if (posList.size < 2) return false;
  const sigs = entry.groups
    .map((g) => (g.ipa || []).map((x) => x.value).filter(Boolean).sort().join('|'))
    .filter(Boolean);
  return sigs.length >= 2 && new Set(sigs).size === 1;
}

/**
 * Picks an unambiguous plain pronunciation for the selected primary group after POS ordering.
 * Returns null if competing IPA variants disagree on which syllable carries primary stress (e.g. "object"
 * /ˈɒb.dʒɛkt/ vs /əbˈdʒɛkt/), if multiple groups of the same POS carry different pronunciations (e.g. "wind"),
 * or if a POS-alternating heteronym carries undifferentiated IPA across parts of speech.
 */
export function plainForEntry(entry) {
  if (!entry?.groups?.length) return null;
  if (hasUndifferentiatedHeteronymIpa(entry)) return null;
  const primary = entry.groups[0];
  // Collect all IPA entries across groups that share the selected primary POS (e.g. heteronym noun "wind").
  const samePos = entry.groups.filter((g) => g.pos === primary.pos);
  const ipas = samePos.flatMap((g) => g.ipa || []).map((x) => x.value).filter(Boolean);
  if (!ipas.length) return null;

  // Reject if variants carry conflicting primary-stress positions or conflicting monosyllable pronunciations.
  const stressOf = (v) => {
    const clean = v.replace(/^\/|\/$/g, '');
    const p = plainIpa(clean);
    if (!p) {
      // Even if plainIpa omits one variant (e.g. /aɪ/), detect stress mismatch or heteronymy by checking stress index.
      const idx = clean.indexOf('ˈ');
      return { plain: null, stressPos: idx < 0 ? -1 : idx === 0 ? 0 : 1, raw: clean };
    }
    const syls = p.split('-');
    const stressed = syls.findIndex((s) => s === s.toUpperCase() && /[A-Z]/.test(s));
    return { plain: p, stressPos: stressed, raw: clean };
  };

  const analyzed = ipas.map(stressOf);
  const stressPositions = new Set(analyzed.map((a) => a.stressPos).filter((n) => n >= 0));
  if (stressPositions.size > 1) return null;
  // If same-POS groups carry distinct heteronymic pronunciations (one fails plainIpa like /waɪnd/ beside /ˈwɪnd/), omit.
  if (samePos.length > 1) {
    const distinctRoots = new Set(analyzed.map((a) => (a.plain || a.raw).toLowerCase().replace(/[^a-z]/g, '')));
    if (distinctRoots.size > 1) return null;
  }
  return analyzed.find((a) => a.plain)?.plain || null;
}
