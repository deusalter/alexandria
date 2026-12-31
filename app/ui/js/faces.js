/* The faces for scripts our own fonts do not have. They come from the computer, by name, the first that is there, in the
   order Windows, Mac, Linux: one with serifs and one without for each script, so a word is never set in two of them.
   A script that has no italics is declared to have none, or the browser would slant its letters by machine.
   Chinese, Japanese and Korean share characters but not their shapes: there the language decides which comes first. */
const HAN = 'U+2E80-2FDF, U+2FF0-303F, U+3100-312F, U+31A0-31EF, U+3200-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FE30-FE4F, U+FF00-FFEF, U+20000-323AF', KANA = 'U+3040-30FF, U+31F0-31FF', HANGUL = 'U+1100-11FF, U+3130-318F, U+A960-A97F, U+AC00-D7FF';
// range, then with serifs, then without. [regular, bold] where the bold has a name of its own.
const SCRIPTS = {
  arabic: ['U+0600-06FF, U+0750-077F, U+0870-08FF, U+200C, U+FB50-FDFF, U+FE70-FEFC',
    [['Sakkal Majalla', 'Sakkal Majalla Bold'], ['Al Nile', 'Al Nile Bold'], ['Geeza Pro', 'Geeza Pro Bold'], ['Noto Naskh Arabic', 'Noto Naskh Arabic Bold'], ['Amiri', 'Amiri Bold'], ['Times New Roman', 'Times New Roman Bold'], ['DejaVu Sans', 'DejaVu Sans Bold']],
    [['Segoe UI', 'Segoe UI Bold'], ['Geeza Pro', 'Geeza Pro Bold'], ['Noto Sans Arabic', 'Noto Sans Arabic Bold'], ['DejaVu Sans', 'DejaVu Sans Bold']]],
  hebrew: ['U+0590-05FF, U+FB1D-FB4F',
    [['FrankRuehl'], ['Times New Roman', 'Times New Roman Bold'], ['New Peninim MT', 'New Peninim MT Bold'], ['Noto Serif Hebrew', 'Noto Serif Hebrew Bold'], ['Frank Ruhl Libre', 'Frank Ruhl Libre Bold'], ['DejaVu Sans', 'DejaVu Sans Bold']],
    [['Segoe UI', 'Segoe UI Bold'], ['Arial Hebrew', 'Arial Hebrew Bold'], ['Noto Sans Hebrew', 'Noto Sans Hebrew Bold'], ['DejaVu Sans', 'DejaVu Sans Bold']]],
  indic: ['U+0900-0DFF, U+1CD0-1CFF, U+A8E0-A8FF',
    [['Nirmala Text', 'Nirmala Text Bold'], ['Nirmala UI', 'Nirmala UI Bold'], ['Kohinoor Devanagari', 'Kohinoor Devanagari Semibold'], ['Noto Serif Devanagari', 'Noto Serif Devanagari Bold'], ['Noto Sans Devanagari', 'Noto Sans Devanagari Bold']],
    [['Nirmala UI', 'Nirmala UI Bold'], ['Kohinoor Devanagari', 'Kohinoor Devanagari Semibold'], ['Noto Sans Devanagari', 'Noto Sans Devanagari Bold']]],
  thai: ['U+0E00-0E7F',
    [['Leelawadee UI', 'Leelawadee UI Bold'], ['Thonburi', 'Thonburi Bold'], ['Noto Serif Thai', 'Noto Serif Thai Bold'], ['Noto Sans Thai', 'Noto Sans Thai Bold']],
    [['Leelawadee UI', 'Leelawadee UI Bold'], ['Thonburi', 'Thonburi Bold'], ['Noto Sans Thai', 'Noto Sans Thai Bold']]],
  zh: [`${HAN}, ${KANA}`,
    [['SimSun'], ['Songti SC', 'Songti SC Bold'], ['Noto Serif CJK SC', 'Noto Serif CJK SC Bold'], ['Noto Serif SC', 'Noto Serif SC Bold'], ['Noto Sans CJK SC', 'Noto Sans CJK SC Bold']],
    [['Microsoft YaHei', 'Microsoft YaHei Bold'], ['PingFang SC', 'PingFang SC Semibold'], ['Noto Sans CJK SC', 'Noto Sans CJK SC Bold'], ['Noto Sans SC', 'Noto Sans SC Bold']]],
  hant: [`${HAN}, ${KANA}`,
    [['PMingLiU'], ['Songti TC', 'Songti TC Bold'], ['Noto Serif CJK TC', 'Noto Serif CJK TC Bold'], ['Noto Serif TC', 'Noto Serif TC Bold'], ['Microsoft JhengHei', 'Microsoft JhengHei Bold']],
    [['Microsoft JhengHei', 'Microsoft JhengHei Bold'], ['PingFang TC', 'PingFang TC Semibold'], ['Noto Sans CJK TC', 'Noto Sans CJK TC Bold'], ['Noto Sans TC', 'Noto Sans TC Bold']]],
  ja: [`${HAN}, ${KANA}`,
    [['Yu Mincho', 'Yu Mincho Demibold'], ['Hiragino Mincho ProN W3', 'Hiragino Mincho ProN W6'], ['Noto Serif CJK JP', 'Noto Serif CJK JP Bold'], ['Noto Serif JP', 'Noto Serif JP Bold'], ['Yu Gothic Regular', 'Yu Gothic Bold']],
    [['Yu Gothic Regular', 'Yu Gothic Bold'], ['Hiragino Sans W3', 'Hiragino Sans W6'], ['Noto Sans CJK JP', 'Noto Sans CJK JP Bold'], ['Noto Sans JP', 'Noto Sans JP Bold']]],
  ko: [`${HAN}, ${HANGUL}`,
    [['Batang'], ['AppleMyungjo'], ['Noto Serif CJK KR', 'Noto Serif CJK KR Bold'], ['Noto Serif KR', 'Noto Serif KR Bold'], ['Malgun Gothic', 'Malgun Gothic Bold']],
    [['Malgun Gothic', 'Malgun Gothic Bold'], ['Apple SD Gothic Neo Regular', 'Apple SD Gothic Neo Bold'], ['Noto Sans CJK KR', 'Noto Sans CJK KR Bold'], ['Noto Sans KR', 'Noto Sans KR Bold']]],
};
const CJK = ['zh', 'hant', 'ja', 'ko'], MARKS = 'U+2014, U+201C-201D, U+2026';   // as wide as a character in Chinese. ’ is not among them: it is also the apostrophe of an English word there
// Greek with its accents, and Cyrillic: these have both, with italics of their own.
const GREEK = { serif: ['Palatino Linotype', 'Times New Roman', 'Noto Serif', 'Liberation Serif', 'DejaVu Serif'], sans: ['Segoe UI', 'Helvetica Neue', 'Noto Sans', 'DejaVu Sans'], mono: ['Consolas', 'Menlo', 'Noto Sans Mono', 'DejaVu Sans Mono'] };
const LANGS = { zh: ':lang(zh)', hant: ':is(:lang(zh-Hant), :lang(zh-TW), :lang(zh-HK), :lang(zh-MO))', ja: ':lang(ja)', ko: ':lang(ko)' };
const FACES = ['--f-text', '--f-you', '--f-display', '--f-label', '--f-mono', '--f-sc'], name = (script, kind) => `"the ${script} ${kind}"`;

function declare(script, i, range = SCRIPTS[script][0], as = script) {
  const list = SCRIPTS[script][i], src = (k) => [...new Set(list.map((f) => f[k] || f[0]))].map((f) => `local("${f}")`).join(', '), bold = list[0].length > 1 ? [['1 599', 0], ['600 1000', 1]] : [['1 599', 0]];
  return ['normal', 'italic'].flatMap((style) => bold.map(([weight, k]) => `@font-face { font-family: ${name(as, i === 1 ? 'serif' : 'sans')}; font-style: ${style}; font-weight: ${weight}; src: ${src(k)}; unicode-range: ${range}; }`));
}
const declared = () => [1, 2].flatMap((i) => [...Object.keys(SCRIPTS).flatMap((s) => declare(s, i)), ...['zh', 'hant'].flatMap((s) => declare(s, i, MARKS, s + ' marks'))]).join('\n');

/** A theme's list of faces with those of the other scripts around it. first: the language of the
    words, where it is one of the four that share characters; only then are its dashes and quotation marks as wide as they. */
export function around(list, first = null) {
  const own = list.split(',').map((x) => x.trim()).filter(Boolean), last = /^(serif|sans-serif|monospace)$/.test(own.at(-1)) ? own.pop() : 'serif', kind = last === 'serif' ? 'serif' : 'sans', behind = GREEK[last === 'monospace' ? 'mono' : kind];
  const marks = ['zh', 'hant'].includes(first) ? [name(first + ' marks', kind)] : [];
  return [...marks, ...['arabic', 'hebrew', 'indic', 'thai', ...new Set([first || 'zh', ...CJK])].map((s) => name(s, kind)), ...own.filter((x) => !/^"?(Georgia|Times New Roman|Segoe UI|Arial|Consolas|Courier New)"?$/.test(x)), ...behind.map((f) => `"${f}"`), last].join(', ');
}

/** The same for a page made outside the app, set in `list`: what a style sheet needs, so that a book goes on in the faces of its scripts. */
export const facesFor = (list) => [declared(), ...Object.entries(LANGS).map(([k, sel]) => `:where(${sel}) { font-family: ${around(list, k)}; }`), `:where(:lang(und)) { font-family: ${around(list)}; }`].join('\n');

let base = null, style = null;
/** After a theme was put on. */
export function faces() {
  if (style) style.textContent = '';
  const now = getComputedStyle(document.documentElement), had = FACES.map((f) => [f, now.getPropertyValue(f).trim()]).filter(([, v]) => v);
  if (!base) {
    base = document.createElement('style');
    base.setAttribute('data-ax-faces', '');
    base.textContent = declared();
    style = document.createElement('style');
    style.setAttribute('data-ax-faces', '');
    document.head.append(base, style);
  }
  const rule = (sel, first) => `${sel} { ${had.map(([f, v]) => `${f}: ${around(v, first)};`).join(' ')} }`;
  style.textContent = [rule('html[data-theme][data-light]'), ...Object.entries(LANGS).map(([k, sel]) => rule('html[data-theme][data-light] ' + sel, k))].join('\n');
}

/** When the faces of what stands on the page are here, or after so many ms: a page is not shown in one face and then in another. */
export async function facesHere(ms) {
  const end = performance.now() + ms;
  // What is drawn asks for its faces as soon as it is laid out; one that came can let the next be asked for.
  for (let i = 0; i < 4; i++) {
    void document.body.offsetWidth;
    const left = end - performance.now();
    if (document.fonts.status !== 'loading' || left <= 0) return;
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, left))]);
  }
}
/** Once the app is quiet: the faces the worn theme uses that no page has asked for yet, so that the next place has them. */
export const facesToCome = () => {
  const now = getComputedStyle(document.documentElement), lists = new Set([...FACES, '--f-claude', '--f-codex', '--f-antigravity'].map((f) => now.getPropertyValue(f).trim()).filter(Boolean));
  return Promise.all([...lists].flatMap((l) => ['', 'italic '].map((s) => document.fonts.load(s + '16px ' + l, 'Aa').catch(() => {}))));
};
