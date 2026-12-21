/**
 * Pure-JS English soft-hyphenation engine for print book typography.
 * Inserts Unicode soft hyphens (\u00AD) at valid syllable boundaries (leftMin >= 3, rightMin >= 3)
 * so Chromium/Blink breaks justified lines evenly on every OS without external dictionaries.
 */

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);

const INSEPARABLE_ONSETS = new Set([
  'bl', 'br', 'ch', 'cl', 'cr', 'dr', 'dw', 'fl', 'fr', 'gh', 'gl', 'gr',
  'kn', 'ph', 'pl', 'pr', 'qu', 'sc', 'sh', 'sk', 'sl', 'sm', 'sn', 'sp',
  'st', 'sw', 'th', 'tr', 'tw', 'wh', 'wr', 'ck', 'ng', 'dg', 'tch',
  'chr', 'phr', 'sch', 'scr', 'shr', 'spl', 'spr', 'squ', 'str', 'thr',
]);

const PREFIXES = [
  'counter', 'electro', 'hydro', 'inter', 'intra', 'macro', 'micro', 'multi',
  'neuro', 'over', 'para', 'photo', 'post', 'pre', 'proto', 'pseudo', 'semi',
  'sub', 'super', 'tele', 'trans', 'ultra', 'under', 'anti', 'auto', 'extra',
  'hyper', 'infra', 'meta', 'mono', 'poly', 'retro', 'circum', 'contra',
  'dis', 'mis', 'non', 'out', 'un', 'com', 'con', 'pro',
];

const SUFFIXES = [
  'ational', 'ization', 'ibility', 'ability', 'fulness', 'lessnes', 'iveness',
  'ography', 'ological', 'graphy', 'logical', 'ically', 'iously', 'eously',
  'tional', 'sional', 'ment', 'ness', 'less', 'able', 'ible', 'ical', 'ious',
  'eous', 'tion', 'sion', 'cian', 'ship', 'hood', 'ward', 'wise', 'ture',
  'sure', 'ence', 'ance', 'ency', 'ancy', 'ings', 'ingly', 'edly', 'fully',
  'lessly', 'ity', 'ary', 'ory', 'ery', 'ive', 'ous', 'ful', 'ing', 'est',
];

const EXCEPTIONS = new Map([
  ['knowledge', 'knowl\u00ADedge'],
  ['acknowledge', 'ac\u00ADknowl\u00ADedge'],
  ['manuscript', 'man\u00ADu\u00ADscript'],
  ['manuscripts', 'man\u00ADu\u00ADscripts'],
  ['extraordinary', 'ex\u00ADtraor\u00ADdi\u00ADnary'],
  ['hydrographic', 'hy\u00ADdro\u00ADgraph\u00ADic'],
  ['hydrographical', 'hy\u00ADdro\u00ADgraph\u00ADi\u00ADcal'],
  ['hydrographer', 'hy\u00ADdro\u00ADgraph\u00ADer'],
  ['cartography', 'car\u00ADtog\u00ADra\u00ADphy'],
  ['archipelago', 'ar\u00ADchi\u00ADpel\u00ADa\u00ADgo'],
  ['whiteness', 'white\u00ADness'],
  ['everything', 'ev\u00ADery\u00ADthing'],
  ['something', 'some\u00ADthing'],
  ['nothing', 'noth\u00ADing'],
  ['somewhere', 'some\u00ADwhere'],
  ['nowhere', 'no\u00ADwhere'],
  ['throughout', 'through\u00ADout'],
  ['without', 'with\u00ADout'],
  ['therefore', 'there\u00ADfore'],
  ['however', 'how\u00ADev\u00ADer'],
  ['whenever', 'when\u00ADev\u00ADer'],
  ['whatever', 'what\u00ADev\u00ADer'],
  ['together', 'to\u00ADgeth\u00ADer'],
  ['another', 'an\u00ADoth\u00ADer'],
  ['remember', 're\u00ADmem\u00ADber'],
  ['remembered', 're\u00ADmem\u00ADbered'],
  ['literature', 'lit\u00ADer\u00ADa\u00ADture'],
  ['typography', 'ty\u00ADpog\u00ADra\u00ADphy'],
  ['bibliography', 'bib\u00ADli\u00ADog\u00ADra\u00ADphy'],
  ['photograph', 'pho\u00ADto\u00ADgraph'],
  ['photographed', 'pho\u00ADto\u00ADgraphed'],
  ['philosophy', 'phi\u00ADlos\u00ADo\u00ADphy'],
  ['atmosphere', 'at\u00ADmo\u00ADsphere'],
  ['lighthouse', 'light\u00ADhouse'],
  ['lighthouses', 'light\u00ADhous\u00ADes'],
  ['benchmark', 'bench\u00ADmark'],
  ['benchmarks', 'bench\u00ADmarks'],
  ['waterline', 'wa\u00ADter\u00ADline'],
  ['uninterruptedly', 'un\u00ADin\u00ADter\u00ADrupt\u00ADed\u00ADly'],
  ['incomprehensible', 'in\u00ADcom\u00ADpre\u00ADhen\u00ADsi\u00ADble'],
  ['meteorological', 'me\u00ADte\u00ADo\u00ADro\u00ADlog\u00ADi\u00ADcal'],
  ['phosphorescent', 'phos\u00ADpho\u00ADres\u00ADcent'],
  ['constellations', 'con\u00ADstel\u00ADla\u00ADtions'],
  ['measurements', 'mea\u00ADsure\u00ADments'],
  ['consciousness', 'con\u00ADscious\u00ADness'],
  ['nevertheless', 'nev\u00ADer\u00ADthe\u00ADless'],
  ['characteristic', 'char\u00ADac\u00ADter\u00ADis\u00ADtic'],
  ['correspondence', 'cor\u00ADre\u00ADspon\u00ADdence'],
  ['understanding', 'un\u00ADder\u00ADstand\u00ADing'],
  ['interpretation', 'in\u00ADter\u00ADpre\u00ADta\u00ADtion'],
]);

function isVowel(ch) {
  return VOWELS.has(ch);
}

function hasVowel(str) {
  for (let i = 0; i < str.length; i++) {
    if (isVowel(str[i])) return true;
  }
  return false;
}

function matchCase(original, hyphenatedLower) {
  let out = '';
  let origIdx = 0;
  for (let i = 0; i < hyphenatedLower.length; i++) {
    if (hyphenatedLower[i] === '\u00AD') {
      out += '\u00AD';
    } else {
      out += original[origIdx++] ?? hyphenatedLower[i];
    }
  }
  return out;
}

/**
 * Hyphenate a single pure-ASCII alphabetic English word.
 */
export function hyphenateWord(word, { leftMin = 3, rightMin = 3, minLength = 6 } = {}) {
  if (!word || word.length < minLength) return word;
  // Skip ALL-CAPS acronyms and mixed camelCase identifiers
  if (/^[A-Z]+$/.test(word)) return word;
  if (!/^[A-Za-z]+$/.test(word)) return word;

  const lower = word.toLowerCase();
  const exc = EXCEPTIONS.get(lower);
  if (exc) return matchCase(word, exc);

  const n = lower.length;
  const breaks = new Set();

  const canBreakAt = (pos) => {
    if (pos < leftMin || n - pos < rightMin) return false;
    const left = lower.slice(0, pos);
    const right = lower.slice(pos);
    if (!hasVowel(left) || !hasVowel(right)) return false;
    // Never break right before a silent final -e syllable with no other vowel (e.g. `mak-e`)
    if (right.length <= 3 && right.endsWith('e') && !hasVowel(right.slice(0, -1))) return false;
    // Never break inside an inseparable digraph like th, sh, ch, ph, qu, ck, ng
    const pair = lower.slice(pos - 1, pos + 1);
    if (pair === 'ch' || pair === 'sh' || pair === 'th' || pair === 'ph' || pair === 'wh' || pair === 'qu' || pair === 'ck' || pair === 'ng' || pair === 'gh') {
      return false;
    }
    return true;
  };

  // 1. Morphological prefix break
  for (const pre of PREFIXES) {
    if (lower.startsWith(pre) && canBreakAt(pre.length)) {
      breaks.add(pre.length);
      break;
    }
  }

  // 2. Morphological suffix break
  for (const suf of SUFFIXES) {
    if (lower.endsWith(suf)) {
      const pos = n - suf.length;
      // Avoid breaking `-ing` after doubled consonant (`run-ning`, not `runn-ing`)
      if ((suf === 'ing' || suf === 'ings' || suf === 'edly' || suf === 'est') && pos >= 2 && lower[pos - 1] === lower[pos - 2] && !isVowel(lower[pos - 1])) {
        if (canBreakAt(pos - 1)) breaks.add(pos - 1);
      } else if (canBreakAt(pos)) {
        breaks.add(pos);
      }
      break;
    }
  }

  // 3. Consonant-cluster syllabification between vowel nuclei
  let i = 0;
  while (i < n) {
    // Advance over current vowel nucleus
    while (i < n && !isVowel(lower[i])) i++;
    while (i < n && isVowel(lower[i])) i++;
    const consStart = i;
    while (i < n && !isVowel(lower[i])) i++;
    const consEnd = i;
    if (consEnd >= n) break; // trailing consonants, no following vowel

    const cluster = lower.slice(consStart, consEnd);
    const len = cluster.length;

    if (len === 1) {
      // V-C-V -> prefer break before consonant (V-CV) if left side has >= leftMin
      if (canBreakAt(consStart)) breaks.add(consStart);
    } else if (len === 2) {
      if (INSEPARABLE_ONSETS.has(cluster)) {
        if (canBreakAt(consStart)) breaks.add(consStart);
      } else if (canBreakAt(consStart + 1)) {
        breaks.add(consStart + 1);
      }
    } else if (len >= 3) {
      const lastTwo = cluster.slice(-2);
      const lastThree = cluster.slice(-3);
      if (len >= 4 && INSEPARABLE_ONSETS.has(lastThree)) {
        if (canBreakAt(consEnd - 3)) breaks.add(consEnd - 3);
      } else if (INSEPARABLE_ONSETS.has(lastTwo)) {
        if (canBreakAt(consEnd - 2)) breaks.add(consEnd - 2);
      } else if (canBreakAt(consStart + 1)) {
        breaks.add(consStart + 1);
      }
    }
  }

  if (breaks.size === 0) return word;

  // Filter out breaks too close together (< 2 chars apart)
  const sorted = [...breaks].sort((a, b) => a - b);
  const kept = [];
  let prev = 0;
  for (const pos of sorted) {
    if (pos - prev >= 2 && n - pos >= rightMin) {
      kept.push(pos);
      prev = pos;
    }
  }

  if (!kept.length) return word;
  let out = '';
  let last = 0;
  for (const pos of kept) {
    out += word.slice(last, pos) + '\u00AD';
    last = pos;
  }
  out += word.slice(last);
  return out;
}

/**
 * Insert soft hyphens into plain text prose, leaving URLs, numbers, and short words untouched.
 */
export function hyphenateText(text, options = {}) {
  const s = String(text ?? '');
  if (!s) return s;
  // Do not touch URLs or emails; hyphenate alphabetic words of length >= 6.
  return s.replace(/https?:\/\/\S+|\S+@\S+|[A-Za-z]{6,}/g, (token) => {
    if (token.includes('://') || token.includes('@')) return token;
    return hyphenateWord(token, options);
  });
}
