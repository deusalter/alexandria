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
// A photograph held sideways says so in its first bytes, and is to be turned before it is looked at.
export function turned(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let at = 2;
  try {
    if (v.getUint16(0) !== 0xffd8) return false;
    for (; v.getUint8(at) === 0xff && v.getUint8(at + 1) !== 0xda; at += 2 + v.getUint16(at + 2)) {
      if (v.getUint8(at + 1) !== 0xe1 || v.getUint32(at + 4) !== 0x45786966) continue;
      const t = at + 10, little = v.getUint16(t) === 0x4949, dir = t + v.getUint32(t + 4, little);
      for (let i = 0, n = v.getUint16(dir, little); i < n; i++) if (v.getUint16(dir + 2 + i * 12, little) === 0x0112) return v.getUint16(dir + 10 + i * 12, little) > 1;
    }
  } catch { /* cut short: it says nothing */ }
  return false;
}
