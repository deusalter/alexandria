/**
 * What Word has to be told about scripts, paragraph by paragraph. Word does not look at the letters itself: which way a
 * paragraph and each piece of it runs, which of a run's three faces is meant, and the language are all written down.
 */
import { directionOf, languageOf } from '../../ui/js/script.js';
import { escapeXml } from './markdown-ast.mjs';
import { setApart } from './script.mjs';

const LOCALES = { en: 'en-US', ar: 'ar-SA', fa: 'fa-IR', ur: 'ur-PK', he: 'he-IL', ps: 'ps-AF', hi: 'hi-IN', mr: 'mr-IN', ne: 'ne-NP', sa: 'sa-IN', th: 'th-TH', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN', 'zh-hans': 'zh-CN', 'zh-hant': 'zh-TW', el: 'el-GR', ru: 'ru-RU', uk: 'uk-UA', be: 'be-BY', sr: 'sr-Cyrl-RS', bg: 'bg-BG', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT', pt: 'pt-PT', nl: 'nl-NL', la: 'la-Latn', pl: 'pl-PL', da: 'da-DK', sv: 'sv-SE', no: 'nb-NO' };
export const localeOf = (lang) => LOCALES[String(lang || '').toLowerCase()] || String(lang || 'en-US');

// Faces that Word has on Windows and on a Mac, or finds something close to.
const EAST_FACE = { ja: 'MS Mincho', ko: 'Batang', 'zh-TW': 'PMingLiU', 'zh-HK': 'PMingLiU', 'zh-Hant': 'PMingLiU', zh: 'SimSun' };
export const eastFace = (lang) => EAST_FACE[lang] || EAST_FACE[String(lang || '').split('-')[0]] || null;
const COMPLEX_FACE = { hi: 'Nirmala UI', mr: 'Nirmala UI', ne: 'Nirmala UI', sa: 'Nirmala UI', th: 'Leelawadee UI' };
const complexFace = (lang) => COMPLEX_FACE[lang] || 'Times New Roman';

const BEYOND = /[\u0370-\u1dff\u1f00-\u1fff\u2e80-\ufeff\uff01-\uffef]|[\ud83a-\ud83b\ud840-\ud888]/;
// right: letters that run from the right. complex: the other scripts Word sets with its third face. east: characters as wide as they are high.
const KINDS = [
  ['right', /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u],
  ['complex', /[\u0900-\u0dff\u0e00-\u0eff\u0f00-\u109f\u1780-\u17ff]/],
  ['east', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff01-\uff60]/u],
  ['other', /[\p{Script=Greek}\p{Script=Cyrillic}]/u],
  ['latin', /\p{L}/u],
];
const kindOf = (ch) => { for (const [kind, re] of KINDS) if (re.test(ch)) return kind; return null; };

/** For each character what it belongs to. A space, a mark or a number between two letters of a kind belongs to them, otherwise to the paragraph. */
function kindsOf(chars, own) {
  const kinds = chars.map(kindOf);
  for (let i = 0, last = null; i < kinds.length; i++) {
    if (kinds[i]) { last = kinds[i]; continue; }
    let j = i;
    while (j < kinds.length && !kinds[j]) j++;
    // A vowel sign goes with its letter, whatever comes after it.
    while (i < j && last && /\p{M}/u.test(chars[i])) kinds[i++] = last;
    for (const kind = last && last === kinds[j] ? last : own; i < j; i++) kinds[i] = kind;
    i = j - 1;
  }
  return kinds;
}

const ORDER = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'color', 'sz', 'szCs', 'highlight', 'u', 'vertAlign', 'rtl', 'cs', 'em', 'lang'];
/** The properties of one piece, from those of its run. */
function propertiesOf(inner, kind, text, known) {
  const has = new Map([...String(inner || '').matchAll(/<w:(\w+)[^>]*\/>/g)].map((m) => [m[1], m[0]]));
  if (kind === 'right' || kind === 'complex' || kind === 'east' || kind === 'other') {
    const lang = languageOf(text, known) || (/\p{L}/u.test(text) ? null : known), place = localeOf(lang), apart = setApart(lang), leaning = has.has('i') && !/val="0"/.test(has.get('i'));
    if (kind === 'right') has.set('rtl', '<w:rtl/>');
    if (kind === 'complex') has.set('cs', '<w:cs/>');
    if (kind === 'right' || kind === 'complex') has.set('rFonts', (has.get('rFonts') || '<w:rFonts/>').replace(/ w:cs="[^"]*"/, '').replace('/>', ` w:cs="${complexFace(lang)}"/>`));
    if (kind === 'east') has.set('rFonts', (has.get('rFonts') || '<w:rFonts/>').replace('<w:rFonts', '<w:rFonts w:hint="eastAsia"').replace('/>', ` w:eastAsia="${eastFace(lang) || 'SimSun'}"/>`));
    if (lang) has.set('lang', `<w:lang ${kind === 'east' ? 'w:eastAsia' : kind === 'other' ? 'w:val' : 'w:bidi'}="${escapeXml(place)}"/>`);
    if (apart) {
      // Words set apart are heavier, or have a dot each: a slant would be made by machine. That also undoes a slanted style.
      has.set('i', '<w:i w:val="0"/>'); has.set('iCs', '<w:iCs w:val="0"/>');
      if (leaning && apart === 'bold') { if (!has.has('b') && !has.has('rStyle')) has.set('rStyle', '<w:rStyle w:val="SetApart"/>'); has.set('b', '<w:b/>'); has.set('bCs', '<w:bCs/>'); }
      if (leaning && apart === 'dots') has.set('em', '<w:em w:val="dot"/>');
    }
  }
  const out = ORDER.filter((k) => has.has(k)).map((k) => has.get(k)).join('');
  return out ? `<w:rPr>${out}</w:rPr>` : '';
}

const RUN = /<w:r>(?:<w:rPr>((?:(?!<\/w:rPr>)[\s\S])*)<\/w:rPr>)?<w:t xml:space="preserve">([^<]*)<\/w:t><\/w:r>/g;
const plain = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&(?:apos|#39);/g, "'").replace(/&amp;/g, '&');

/** The runs of a paragraph, cut where the script changes, and whether the paragraph runs from the right.
    dir: when the paragraph is known to run so, though it may have no letters. lang: the language it is said to be in. */
export function inScripts(runsXml, { dir = null, lang = null } = {}) {
  if (dir !== 'rtl' && !BEYOND.test(runsXml)) return { xml: runsXml, bidi: false };
  const runs = [...runsXml.matchAll(RUN)].map((m) => [...plain(m[2])]), all = runs.flat();
  const bidi = (dir || directionOf(all.join(''))) === 'rtl', kinds = kindsOf(all, bidi ? 'right' : null);
  let at = 0, n = 0;
  const xml = runsXml.replace(RUN, (whole, inner) => {
    const chars = runs[n++], from = at;
    at += chars.length;
    if (!chars.length) return whole;
    let out = '';
    for (let i = 0; i < chars.length; ) {
      let j = i + 1;
      while (j < chars.length && kinds[from + j] === kinds[from + i]) j++;
      const text = chars.slice(i, j).join('');
      out += `<w:r>${propertiesOf(inner, kinds[from + i], text, lang)}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
      i = j;
    }
    return out;
  });
  // The number of a footnote runs with the words it stands among.
  return { xml: bidi ? xml.replace(/(<w:rStyle w:val="FootnoteReference"\/>)(?=<\/w:rPr><w:(?:footnoteRef|t>))/g, '$1<w:rtl/>') : xml, bidi };
}
