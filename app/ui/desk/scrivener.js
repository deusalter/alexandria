// A Scrivener project is a folder. The server reads one that was zipped, so that is what it gets: the list of what is in
// the project, and the words, notes and summaries of its pieces. Its pictures, papers and older states stay where they are.
const LIST = /\.scrivx$/i, PIECE = /^Files\/(?:Data\/[^/]+\/(?:content\.(?:rtf|txt|comments)|synopsis\.txt)|Docs\/[^/]+\.(?:rtf|txt|comments))$/i;
const clean = (path) => path.replace(/^\/+/, ''), nameOf = (path) => path.split('/').pop(), isList = (path) => LIST.test(path) && !nameOf(path).startsWith('._');
/** Older states and pictures of the project, which have lists and pieces of their own. */
const ASIDE = /^(?:Snapshots|QuickLook)$/i;
export const isProjectFile = (name) => LIST.test(name);

/** Everything in a folder that was dropped: [{ path, file() }] */
export async function inFolder(entry) {
  const out = [];
  const walk = async (dir, path) => { const reader = dir.createReader(); for (let some; (some = await new Promise((ok, no) => reader.readEntries(ok, no))).length;) for (const x of some) { const at = path + '/' + x.name; if (x.isFile) out.push({ path: at, file: () => new Promise((ok, no) => x.file(ok, no)) }); else if (!x.name.startsWith('.')) await walk(x, at); } };
  await walk(entry, entry.name); return out;
}
/** The same of a folder that was chosen. */
export const chosen = (files) => [...files].map((f) => ({ path: f.webkitRelativePath || f.name, file: () => f }));

/** all: [{ path, file() }] of one folder -> the project in it as a file, zipped, under its own name. */
export async function projectIn(all) {
  const lists = all.filter((x) => isList(clean(x.path)) && !clean(x.path).split('/').slice(1, -1).some(k => k.startsWith('.') || ASIDE.test(k))); if (!lists.length) return chaptersIn(all); if (lists.length > 1) throw new Error('There is more than one Scrivener project in it.');
  const path = clean(lists[0].path), home = path.slice(0, path.lastIndexOf('/') + 1), name = (nameOf(home.slice(0, -1)) || nameOf(path)).replace(/\.scrivx?$/i, '');
  const own = all.filter((x) => x === lists[0] || (clean(x.path).startsWith(home) && PIECE.test(clean(x.path).slice(home.length))));
  const parts = await Promise.all(own.map(async (x) => ({ name: `${name}.scriv/${x === lists[0] ? nameOf(path) : clean(x.path).slice(home.length)}`, bytes: new Uint8Array(await (await x.file()).arrayBuffer()) })));
  return new File([zipped(parts)], name + '.scriv.zip');
}

// A folder of chapters uses the same picker and preview as a project.
// Ignore hidden folders and temporary copies while they are still only names.
async function chaptersIn(all) {
  const entries = all.filter(x => !clean(x.path).split('/').some(k => /^(?:\.|~\$|__MACOSX$)/i.test(k)));
  const chapters = entries.filter(x => /\.(md|markdown|docx)$/i.test(x.path));
  if (!chapters.length) throw new Error('There are no Markdown or Word files or Scrivener project in it.');
  const home = clean(chapters[0].path).split('/')[0];
  const parts = [];
  let size = 0;
  for (const x of entries) {
    if (!/\.(md|markdown|docx|png|jpe?g|gif|webp)$/i.test(x.path)) continue;
    const file = await x.file();
    size += file.size;
    if (size > 100 * 1024 * 1024 || parts.length >= 2000) throw new Error('Choose a smaller folder.');
    parts.push({ name: clean(x.path).slice(home.length + 1), bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  return new File([zipped(parts)], home + '.folder.zip');
}

// ---- a zip whose files are only put one after the other ----
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (bytes) => { let c = -1; for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
const record = (...pairs) => { const out = new DataView(new ArrayBuffer(pairs.reduce((n, [size]) => n + size, 0))); let at = 0; for (const [size, value] of pairs) { if (size === 2) out.setUint16(at, value, true); else out.setUint32(at, value, true); at += size; } return out; };
/** parts: [{ name, bytes }] */
export function zipped(parts) {
  const files = [], index = []; let at = 0, long = 0;
  for (const { name, bytes } of parts) {
    // version, names in UTF-8, stored, no time and the first day there is, then what it is and how long
    const own = new TextEncoder().encode(name), what = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, crc(bytes)], [4, bytes.length], [4, bytes.length], [2, own.length], [2, 0]];
    const head = record([4, 0x04034B50], ...what), entry = record([4, 0x02014B50], [2, 20], ...what, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]);
    files.push(head, own, bytes); index.push(entry, own); at += head.byteLength + own.length + bytes.length; long += entry.byteLength + own.length;
  }
  return new Blob([...files, ...index, record([4, 0x06054B50], [2, 0], [2, 0], [2, parts.length], [2, parts.length], [4, long], [4, at], [2, 0])]);
}
