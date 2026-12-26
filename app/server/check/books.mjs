// What a book's own details say it has, and what is really there: its chapters, its cover and its pictures. Everything
// that is not as it should be in one book is one entry in the list.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { isOnlineOnly, statOrNull } from './files.mjs';

const CHAPTER = /^books\/[^/]+\/text\/[^/]+\.json$/i;
const PICTURE = /^assets\/([^/\\]+)$/;
const MOST_NAMES = 12;
const SOURCE = /^books\/[^/]+\/source\.[a-z0-9]+$/i;
const SOURCE_NAMES = { epub: 'epub', mobi: 'mobi', azw3: 'azw3', pdf: 'pdf', docx: 'docx', md: 'md', txt: 'txt', html: 'html', web: 'html' };
const PAGE_ENDING = /\.(html?|xhtml)$/i;
// The files books came from are large. Each full reading goes on with those that were read longest ago.
const MOST_PROVED = 4 * 1024 * 1024 * 1024;

export const isChapter = (rel) => CHAPTER.test(rel);
const parse = (buf) => { try { return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const plainName = (v) => (typeof v === 'string' && v && !/[\\/]/.test(v) && !v.startsWith('.') ? v : null);
export const coverFile = (meta) => plainName(typeof meta?.cover === 'string' ? meta.cover : meta?.cover?.file);
export const isSource = (rel) => SOURCE.test(rel);
/** What the file a book came from must be, or null when its details do not say. */
export const hashOf = (meta) => (typeof meta?.sourceHash === 'string' && meta.sourceHash.trim().toLowerCase()) || null;
/** The name that file has beside the book, or null when none is expected there. */
export function sourceFile(meta) {
  const format = String(meta?.sourceFormat || '').toLowerCase();
  const name = hashOf(meta) && SOURCE_NAMES[format];
  return name ? `source.${(format === 'html' && PAGE_ENDING.exec(meta.sourceFilename)?.[1].toLowerCase()) || name}` : null;
}
export const chapterIds = (meta) => (Array.isArray(meta?.textIds) ? meta.textIds.filter((id) => typeof id === 'string' && id) : []);

/** The id of a chapter and the pictures it shows, or null when these bytes are not a chapter with its words. */
export function readChapter(buf) {
  const data = parse(buf);
  if (!data || Array.isArray(data) || typeof data !== 'object' || typeof data.id !== 'string' || !Array.isArray(data.blocks)) return null;
  if (!data.blocks.length && data.chars > 0) return null;
  const pictures = new Set();
  (function look(it) {
    if (!it || typeof it !== 'object') return;
    for (const [key, v] of Object.entries(it)) {
      if (typeof v === 'string') {
        const name = key === 'src' && PICTURE.exec(v)?.[1];
        if (name) pictures.add(name);
      } else look(v);
    }
  })([data.blocks, data.footnotes]);
  return { id: data.id, pictures: [...pictures], data };
}

/** `toc` as one list, with what each chapter is called and how many letters it has. */
export function tocOf(meta) {
  const of = new Map();
  (function walk(nodes) {
    for (const n of Array.isArray(nodes) ? nodes : []) {
      if (typeof n?.textId === 'string') {
        const at = of.get(n.textId) || { label: null, chars: [] };
        if (!at.label && typeof n.label === 'string' && n.label.trim()) at.label = n.label.trim();
        if (Number.isFinite(n.chars)) at.chars.push(n.chars);
        of.set(n.textId, at);
      }
      walk(n?.children);
    }
  })(meta?.toc);
  return of;
}

/** What came into the book after it was made (../import/left-out.mjs), with the file each is in, between the numbers of the others. */
export const addedTo = (meta) => new Map((Array.isArray(meta?.addedLater?.texts) ? meta.addedLater.texts : []).filter((t) => typeof t?.id === 'string' && /^\d+[a-z]\.json$/.test(t.file)).map((t) => [t.id, t.file]));

/** Which file each chapter should be in. The number in its name counts from 1, unless most of the ones here say otherwise. */
export function chapterPlaces(all, here, added = new Map()) {
  const count = new Map(), ids = all.filter((id) => !added.has(id));
  for (const [name, id] of here) {
    const n = /^(\d+)\.json$/i.exec(name)?.[1];
    if (n && ids.includes(id)) count.set(n - ids.indexOf(id), (count.get(n - ids.indexOf(id)) || 0) + 1);
  }
  const from = [...count].find(([, n]) => n * 2 > here.size)?.[0] ?? 1;
  return new Map(all.map((id) => [id, added.get(id) || `${String(ids.indexOf(id) + from).padStart(3, '0')}.json`]));
}

const many = (n, one, more) => (n === 1 ? one : `${n.toLocaleString('en')} ${more}`);

/** What is wrong with one book, said plainly: the chapters first. */
export function saidOf(parts, { total, called }) {
  const of = (is, why) => parts.filter((p) => p.is === is && (p.lost ? 'gone' : p.why) === why);
  const said = [];
  const chapters = (list, how) => {
    if (!list.length) return;
    const name = list.length === 1 && called(list[0].textId);
    if (list.length === total) said.push(total === 1 ? `Its words ${how === 'gone' ? 'are gone' : 'cannot be read'}.` : `None of its chapters ${how === 'gone' ? 'are there' : 'can be read'}.`);
    else said.push(name ? `The chapter “${name}” ${how === 'gone' ? 'is gone' : 'cannot be read'}.` : `${many(list.length, 'A chapter', 'chapters')} ${how === 'gone' ? (list.length === 1 ? 'is gone' : 'are gone') : 'cannot be read'}.`);
  };
  chapters(of('chapter', 'gone'), 'gone');
  chapters(of('chapter', 'broken'), 'broken');
  if (of('chapter', 'moved').length) said.push('Its chapters are out of order.');
  const foreign = of('chapter', 'foreign').length;
  if (foreign) said.push(many(foreign, 'A chapter in it is of another book.', 'chapters in it are of another book.'));
  if (of('cover', 'gone').length) said.push('Its cover is gone.');
  if (of('cover', 'broken').length) said.push('Its cover cannot be shown.');
  const gone = of('picture', 'gone').length;
  const broken = of('picture', 'broken').length;
  if (gone) said.push(many(gone, 'A picture in it is gone.', 'of its pictures are gone.'));
  if (broken) said.push(many(broken, 'A picture in it cannot be shown.', 'of its pictures cannot be shown.'));
  if (of('source', 'gone').length) said.push('The file it came from is gone.');
  if (of('source', 'broken').length) said.push('The file it came from is damaged.');
  return said.join(' ');
}

/** What stays so in a book that is left as it is, for the line will not be there to say it. */
export function staysOf(parts, { total, called }) {
  const chapters = parts.filter((p) => p.is === 'chapter' && (p.why === 'gone' || p.why === 'broken' || p.lost));
  if (chapters.length) {
    const how = chapters.every((p) => p.why === 'gone' || p.lost) ? 'gone' : chapters.every((p) => p.why === 'broken') ? 'unreadable' : 'missing';
    const name = chapters.length === 1 && called(chapters[0].textId);
    if (chapters.length === total) return `${total === 1 ? 'Its words stay' : 'All its chapters stay'} ${how} in the Reader.`;
    return `${name ? `The chapter “${name}” stays` : chapters.length === 1 ? 'A chapter stays' : `${chapters.length.toLocaleString('en')} chapters stay`} ${how} in the Reader.`;
  }
  if (parts.some((p) => p.is === 'chapter')) return 'Its chapters stay as they are in the Reader.';
  const pictures = parts.filter((p) => p.is === 'picture').length;
  const source = parts.find((p) => p.is === 'source');
  const shown = [parts.some((p) => p.is === 'cover') && 'its cover', pictures && (pictures === 1 ? 'a picture in it' : `${pictures.toLocaleString('en')} pictures in it`)].filter(Boolean);
  const said = [shown.length && `${shown.join(' and ')} ${shown.length === 1 && pictures < 2 ? 'stays' : 'stay'} missing`, source && `the file it came from stays ${source.why === 'gone' ? 'gone' : 'damaged'}`].filter(Boolean).join(', and ');
  return `${said.replace(/^./, (c) => c.toUpperCase())}.`;
}

/** A picture that holds nothing: no bytes, or only zeros where every picture says what it is. */
async function holdsNothing(file, stat) {
  if (!stat.size) return true;
  const fh = await fs.open(file, 'r');
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(16), 0, 16, 0);
    return buffer.subarray(0, bytesRead).every((b) => b === 0);
  } finally {
    await fh.close();
  }
}

/** One book, looked at closely: the parts that are gone, broken or in another's place. */
async function partsOf(base, dir, meta, own, { states, read, inCloud, proof }) {
  const parts = [];
  const ids = [...new Set(chapterIds(meta))];
  const here = new Map(); // file name -> chapter id, null for one that cannot be read, undefined for one not looked into
  for (const rel of own) if (isChapter(rel)) here.set(path.posix.basename(rel), states[rel] ? states[rel][3] ?? null : undefined);
  const placed = new Map([...here].filter(([, id]) => ids.includes(id)).map(([name, id]) => [id, name]));
  const place = chapterPlaces(ids, here, addedTo(meta));
  const atHome = (id) => here.get(place.get(id)) === id;
  for (const id of placed.keys()) if (atHome(id)) placed.set(id, place.get(id)); // whatever other copy there is of it
  const wanting = new Set(ids.filter((id) => !placed.has(id)));
  // The book is read in the order of the names. When some changed places, all of those are put right.
  const order = [...placed].sort((a, b) => a[1].localeCompare(b[1], 'en', { numeric: true })).map(([id]) => ids.indexOf(id));
  const astray = order.some((n, i) => i && n < order[i - 1]) ? [...placed].filter(([id, name]) => place.get(id) !== name) : [];
  const names = new Set(place.values());
  if (astray.every(([, name]) => names.has(name))) for (const [id] of astray) wanting.add(id);
  // What stands where another belongs has to go back to its own place as well.
  for (const id of wanting) {
    const there = here.get(place.get(id));
    if (ids.includes(there) && !atHome(there)) wanting.add(there);
  }
  for (const id of wanting) {
    const name = place.get(id);
    const rel = `${dir}/text/${name}`;
    const there = here.get(name);
    let why = placed.has(id) ? 'moved' : 'gone';
    if (here.has(name)) {
      if (there === undefined) continue; // in the cloud, or on its way
      if (there === null) why = 'broken';
      else if (ids.includes(there)) why = 'moved';
      else {
        const { workId } = readChapter(await fs.readFile(path.join(base, ...rel.split('/'))))?.data || {};
        if (!workId || workId === meta.id) continue; // other chapters of this very book: its details are not of these
        why = 'foreign';
      }
    }
    // Another chapter of the book stands in its place, and it is nowhere itself.
    parts.push({ rel, is: 'chapter', why, textId: id, ...(why === 'moved' && !placed.has(id) ? { lost: true } : {}) });
  }
  const mine = new Set(own);
  const cover = coverFile(meta);
  const wanted = new Map();
  if (cover) wanted.set(`${dir}/${cover}`, 'cover');
  for (const rel of own) {
    if (rel.startsWith(`${dir}/assets/`)) wanted.set(rel, 'picture');
    if (!isChapter(rel) || !states[rel]?.[3]) continue;
    for (const name of await read(rel)) wanted.set(`${dir}/assets/${name}`, 'picture');
  }
  for (const [rel, is] of wanted) {
    if (!mine.has(rel)) { parts.push({ rel, is, why: 'gone' }); continue; }
    const file = path.join(base, ...rel.split('/'));
    const stat = await statOrNull(file);
    if (stat?.isFile() && !isOnlineOnly(stat, inCloud) && await holdsNothing(file, stat).catch(() => false)) parts.push({ rel, is, why: 'broken' });
  }
  // The file it came from: there, and once in a while read to see that it is still the same.
  const name = sourceFile(meta);
  if (name) {
    const kept = own.find((rel) => SOURCE.test(rel));
    if (!kept) parts.push({ rel: `${dir}/${name}`, is: 'source', why: 'gone' });
    else if (proof && !proof.ok) parts.push({ rel: kept, is: 'source', why: 'broken' });
  }
  for (const part of parts) {
    const stat = part.why === 'gone' ? null : await statOrNull(path.join(base, ...part.rel.split('/')));
    part.stamp = stat ? [stat.size, stat.mtimeMs] : null;
  }
  return { parts, total: ids.length };
}

/** Which of the files books came from are still the ones they were: `{ stamp, ok, at }` by book, `at` when it was read. */
async function proveSources(base, own, { before, states, full, inCloud, now }) {
  const proofs = new Map();
  const asked = [];
  for (const [dir, rels] of own) {
    const rel = rels.find((r) => SOURCE.test(r));
    if (!rel || !states[`${dir}/meta.json`]) continue;
    const stat = await statOrNull(path.join(base, ...rel.split('/'))).catch(() => null);
    if (!stat?.isFile()) continue;
    const stamp = [stat.size, stat.mtimeMs].join();
    const was = before[dir]?.proof;
    proofs.set(dir, was?.stamp === stamp ? was : { stamp, ok: true, at: 0 });
    if (!isOnlineOnly(stat, inCloud)) asked.push({ dir, rel, size: stat.size, at: was?.stamp === stamp ? was.at : 0 });
  }
  let left = full ? MOST_PROVED : 0;
  for (const { dir, rel, size } of asked.sort((a, b) => a.at - b.at)) {
    if (left <= 0) break;
    left -= size;
    try {
      const known = hashOf(parse(await fs.readFile(path.join(base, dir, 'meta.json'))));
      if (!known) continue;
      const hash = crypto.createHash('sha256');
      const fh = await fs.open(path.join(base, ...rel.split('/')), 'r');
      for await (const chunk of fh.createReadStream()) hash.update(chunk);
      proofs.set(dir, { ...proofs.get(dir), ok: hash.digest('hex') === known, at: now });
    } catch { /* busy: another time */ }
  }
  return proofs;
}

/**
 * Every book whose own details can be read. `before` is what was found the last time, by book: one whose files have
 * the same names, sizes and times is not opened again.
 */
export async function lookAtBooks(base, { files: all, states, pictures, unread, before = {}, full, inCloud, retryMs = 0, now }) {
  const own = new Map();
  for (const rel of all.keys()) {
    const dir = /^books\/[^/]+(?=\/)/.exec(rel)?.[0];
    if (dir) own.has(dir) ? own.get(dir).push(rel) : own.set(dir, [rel]);
  }
  const books = {};
  const wrong = [];
  const proofs = await proveSources(base, own, { before, states, full, inCloud, now });
  for (const [dir, rels] of own) {
    const metaRel = `${dir}/meta.json`;
    if (!states[metaRel] || states[metaRel][2] || unread.some((u) => u === dir || u.startsWith(`${dir}/`) || dir.startsWith(`${u}/`))) continue;
    const key = crypto.createHash('sha256').update(rels.map((rel) => `${rel}\0${(states[rel] || []).slice(0, 2).join()}`).sort().join('\n') + (proofs.get(dir)?.stamp || '')).digest('hex').slice(0, 16);
    const was = before[dir];
    if (!full && was?.key === key && (!was.parts || await partsStand(base, was))) {
      books[dir] = was;
      if (was.parts) wrong.push(dir);
      continue;
    }
    try {
      const meta = parse(await fs.readFile(path.join(base, metaRel)));
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) continue;
      const read = async (rel) => pictures.get(rel) || readChapter(await fs.readFile(path.join(base, rel)))?.pictures || [];
      const proof = proofs.get(dir);
      const { parts, total } = await partsOf(base, dir, meta, rels, { states, read, inCloud, proof });
      const kept = proof?.at ? { proof } : {};
      if (!parts.length) { books[dir] = { key, ...kept }; continue; }
      const toc = tocOf(meta);
      const called = (id) => toc.get(id)?.label;
      const names = parts.filter((p) => p.is === 'chapter').map((p) => called(p.textId)).filter(Boolean);
      books[dir] = {
        key, ...kept, parts, hash: hashOf(meta), seen: was?.parts ? was.seen : now, meta: states[metaRel].slice(0, 2), problem: saidOf(parts, { total, called }), stays: staysOf(parts, { total, called }),
        opens: parts.filter((p) => p.is === 'chapter').length < total,
        ...(names.length > 1 ? { detail: names.slice(0, MOST_NAMES).join(', ') + (names.length > MOST_NAMES ? '…' : '') } : {}),
      };
      wrong.push(dir);
    } catch { /* busy, or gone while being read: the next reading sees it */ }
  }
  // Something may be in the middle of writing the book anew.
  if (wrong.some((dir) => books[dir].seen === now) && retryMs > 0) await new Promise((done) => setTimeout(done, retryMs));
  const items = [];
  for (const dir of wrong) {
    if (await partsStand(base, books[dir])) items.push({ dir, ...books[dir] });
    else delete books[dir];
  }
  return { books, items };
}

/** Whether every part is still gone or as it was read, and the book still the same. */
export async function partsStand(base, { parts, meta }) {
  const same = async (rel, stamp) => {
    const stat = await statOrNull(path.join(base, ...rel.split('/')));
    return stamp ? Boolean(stat && stat.size === stamp[0] && stat.mtimeMs === stamp[1]) : !stat;
  };
  if (meta && !(await same(`${parts[0].rel.split('/').slice(0, 2).join('/')}/meta.json`, meta))) return false;
  for (const part of parts) if (!(await same(part.rel, part.stamp))) return false;
  return true;
}
