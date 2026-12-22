// A picture in a manuscript is a line of its own: ![Its caption](pictures/its-name.png). The file lies in the folder
// `pictures` beside the chapters. Read in one way by the Studio and by every export.
export const FOLDER = 'pictures/';
export const NAME = /^[a-z0-9][\w-]*(?:\.[\w-]+)*\.(?:png|jpe?g|gif)$/i;
// A bracket that closes and none opened belongs to another picture or a link in the same line, not to a caption.
const astray = (s) => { let open = 0; for (let i = 0; i < s.length; i++) if (s[i] === '[') open++; else if (s[i] === ']') { if (!open && s[i + 1] === '(') return true; open = Math.max(0, open - 1); } return false; };
// -> { caption, src, name, a, b }: the caption stands from a to b in the line.
export function pictureIn(line) {
  const m = /^(\s{0,3}!\[)(.*)\]\(pictures\/([^()\s/\\]+)\)\s*$/.exec(line);
  return m && !astray(m[2]) && NAME.test(m[3]) ? { caption: m[2], src: FOLDER + m[3], name: m[3], a: m[1].length, b: m[1].length + m[2].length } : null;
}
// Its caption alone, for counting words and for reading.
export const captioned = (text) => text.includes('](' + FOLDER) ? text.split('\n').map((l) => { const p = pictureIn(l); return p ? p.caption : l; }).join('\n') : text;
// The parts of a text that hold a picture and are never seen: [[from, to]], on either side of each caption.
export function hiddenIn(text) {
  const out = []; if (!text.includes('](' + FOLDER)) return out;
  for (const m of text.matchAll(/^.+$/gm)) { const p = pictureIn(m[0]); if (p) out.push([m.index, m.index + p.a], [m.index + p.b, m.index + m[0].length]); }
  return out;
}
// A photograph held sideways says so in its first bytes, and is to be turned before it is looked at. -> which of the eight ways it lies, 1 when upright
export const turned = (bytes) => wayOf(bytes) > 1;
export function wayOf(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let at = 2;
  try {
    if (v.getUint16(0) !== 0xffd8) return 1;
    for (; v.getUint8(at) === 0xff && v.getUint8(at + 1) !== 0xda; at += 2 + v.getUint16(at + 2)) {
      if (v.getUint8(at + 1) !== 0xe1 || v.getUint32(at + 4) !== 0x45786966) continue;
      const t = at + 10, little = v.getUint16(t) === 0x4949, dir = t + v.getUint32(t + 4, little);
      for (let i = 0, n = v.getUint16(dir, little); i < n; i++) if (v.getUint16(dir + 2 + i * 12, little) === 0x0112) return v.getUint16(dir + 10 + i * 12, little);
    }
  } catch { /* cut short: it says nothing */ }
  return 1;
}
