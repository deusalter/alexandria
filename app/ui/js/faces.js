/* The faces for scripts our own fonts do not have. They come from the computer, by name, so that a word is never set in
   two of them. Each list is in the order Windows, Mac, Linux, and stands behind the theme's own face, which keeps its
   letters. Chinese, Japanese and Korean share characters but not their shapes, so there the language decides. */
const SERIF = {
  right: ['Sakkal Majalla', 'Al Nile', 'Geeza Pro', 'Noto Naskh Arabic', 'Amiri', 'FrankRuehl', 'New Peninim MT', 'Noto Serif Hebrew', 'Frank Ruhl Libre'],
  // Greek with all its accents and Cyrillic: the first of these has both, so no word needs the next.
  all: ['Palatino Linotype', 'Times New Roman', 'Georgia', 'Noto Serif', 'Liberation Serif', 'DejaVu Serif'],
  far: ['Nirmala Text', 'Nirmala UI', 'Kohinoor Devanagari', 'Noto Serif Devanagari', 'Leelawadee UI', 'Thonburi', 'Noto Serif Thai'],
  ja: ['Yu Mincho', 'Hiragino Mincho ProN', 'Noto Serif CJK JP', 'Noto Serif JP', 'Yu Gothic'],
  zh: ['SimSun', 'Songti SC', 'Noto Serif CJK SC', 'Noto Serif SC'],
  hant: ['PMingLiU', 'Songti TC', 'Noto Serif CJK TC', 'Noto Serif TC', 'Microsoft JhengHei'],
  ko: ['Batang', 'AppleMyungjo', 'Noto Serif CJK KR', 'Noto Serif KR', 'Malgun Gothic'],
};
const SANS = {
  right: [],
  all: ['Segoe UI', 'Helvetica Neue', 'Geeza Pro', 'Arial Hebrew', 'Noto Sans', 'Noto Sans Arabic', 'Noto Sans Hebrew', 'DejaVu Sans'],
  far: ['Nirmala UI', 'Kohinoor Devanagari', 'Noto Sans Devanagari', 'Leelawadee UI', 'Thonburi', 'Noto Sans Thai'],
  ja: ['Yu Gothic', 'Hiragino Sans', 'Noto Sans CJK JP', 'Noto Sans JP'],
  zh: ['Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'Noto Sans SC'],
  hant: ['Microsoft JhengHei', 'PingFang TC', 'Noto Sans CJK TC', 'Noto Sans TC'],
  ko: ['Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans CJK KR', 'Noto Sans KR'],
};
const FACES = ['--f-text', '--f-you', '--f-display', '--f-label', '--f-mono', '--f-sc'];
const LANGS = { ja: ':lang(ja)', zh: ':lang(zh)', hant: ':is(:lang(zh-Hant), :lang(zh-TW), :lang(zh-HK), :lang(zh-MO))', ko: ':lang(ko)' };

/** A theme's list of faces with those of the other scripts behind its own, for one of the four that share characters. */
export function behind(list, first = 'ja') {
  const own = list.split(',').map(x => x.trim()).filter(Boolean), last = /^(serif|sans-serif|monospace)$/.test(own.at(-1)) ? own.pop() : 'serif';
  const set = last === 'serif' ? SERIF : SANS, rest = [first, 'ja', 'zh', 'hant', 'ko'];
  return [...new Set([...own.filter(x => !set.all.includes(x.replace(/"/g, ''))), ...[set.right, set.all, set.far, ...rest.map(k => set[k])].flat().map(f => `"${f}"`), last])].join(', ');
}

let style = null;
/** After a theme was put on. */
export function faces() {
  style ||= document.head.appendChild(document.createElement('style')); style.textContent = '';
  const now = getComputedStyle(document.documentElement), had = FACES.map(f => [f, now.getPropertyValue(f).trim()]).filter(([, v]) => v);
  const rule = (sel, first) => `${sel} { ${had.map(([f, v]) => `${f}: ${behind(v, first)};`).join(' ')} }`;
  style.textContent = [rule('html[data-theme][data-light]', 'ja'), ...Object.entries(LANGS).map(([k, sel]) => rule('html[data-theme][data-light] ' + sel, k))].join('\n');
}
