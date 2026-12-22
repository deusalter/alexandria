// A picture in a manuscript is a line of its own: ![Its caption](pictures/its-name.png). The file lies in the folder
// `pictures` beside the chapters. Read in one way by the Studio and by every export.
export const FOLDER = 'pictures/';
export const NAME = /^[a-z0-9][\w-]*(?:\.[\w-]+)*\.(?:png|jpe?g|gif)$/i;
// -> { caption, src, name, a, b }: the caption stands from a to b in the line.
export function pictureIn(line) {
  const m = /^(\s{0,3}!\[)(.*)\]\(pictures\/([^()\s/\\]+)\)\s*$/.exec(line);
  return m && !m[2].includes('](') && NAME.test(m[3]) ? { caption: m[2], src: FOLDER + m[3], name: m[3], a: m[1].length, b: m[1].length + m[2].length } : null;
}
// Its caption alone, for counting words and for reading.
export const captioned = (text) => text.includes('](' + FOLDER) ? text.split('\n').map((l) => { const p = pictureIn(l); return p ? p.caption : l; }).join('\n') : text;
