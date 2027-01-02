// Passages against which a remark is tried before the writer hears it: would the rule behind it spoil these as well?
//
// They are first of all what you marked while you read, since that is what you hold good prose to be. Two are taken that go
// quite differently from each other: the one whose sentences walk most like the pages in question, and the one that walks least
// like them. Somebody who has marked nothing yet gets four old passages that no single rule of good writing could hold together.
import { getTextById } from '../archive.mjs';
import { withArchiveIndex } from '../index-db.mjs';
import { passageBlocks } from '../passage-blocks.mjs';
import { measure } from './measure.mjs';
import { lookAgain, ofMark } from './rests.mjs';

const MOST_WORDS = 170, LEAST_WORDS = 35, LOOK_AT = 80;

export const OLD_ONES = [
  { from: 'Thomas Browne, 1658', text: 'Darkness and light divide the course of time, and oblivion shares with memory a great part even of our living beings; we slightly remember our felicities, and the smartest strokes of affliction leave but short smart upon us. Sense endureth no extremities, and sorrows destroy us or themselves. To weep into stones are fables. Afflictions induce callosities; miseries are slippery, or fall like snow upon us, which notwithstanding is no unhappy stupidity.' },
  { from: 'Mark Twain, 1884', text: 'You don’t know about me without you have read a book by the name of The Adventures of Tom Sawyer; but that ain’t no matter. That book was made by Mr. Mark Twain, and he told the truth, mainly. There was things which he stretched, but mainly he told the truth. That is nothing. I never seen anybody but lied one time or another.' },
  { from: 'Ernest Hemingway, 1929', text: 'In the bed of the river there were pebbles and boulders, dry and white in the sun, and the water was clear and swiftly moving and blue in the channels. Troops went by the house and down the road and the dust they raised powdered the leaves of the trees. The trunks of the trees too were dusty and the leaves fell early that year and we saw the troops marching along the road and the dust rising and leaves, stirred by the breeze, falling and the soldiers marching and afterward the road bare and white except for the leaves.' },
  { from: 'William Faulkner, 1930', text: 'In a strange room you must empty yourself for sleep. And before you are emptied for sleep, what are you. And when you are emptied for sleep, you are not. And when you are filled with sleep, you never were. I dont know what I am. I dont know if I am or not. Jewel knows he is, because he does not know that he does not know whether he is or not. He cannot empty himself for sleep because he is not what he is and he is what he is not.' },
];

const count = (t) => (t.match(/[\p{L}\p{N}]+/gu) || []).length;
/** Around the words that were marked, as much of their paragraph as is needed, and never more than MOST_WORDS. */
export function around(paragraph, quote) {
  if (count(paragraph) <= MOST_WORDS) return paragraph.trim();
  const at = Math.max(0, paragraph.indexOf(quote.slice(0, 40))), parts = paragraph.match(/[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$/g) || [paragraph];
  let from = 0, i = 0;
  while (i < parts.length - 1 && from + parts[i].length <= at) from += parts[i++].length;
  let text = '';
  for (; i < parts.length && count(text + parts[i]) <= MOST_WORDS; i++) text += parts[i];
  return (text || parts[i].split(/\s+/).slice(0, MOST_WORDS).join(' ')).trim();
}

/** How a text walks, as a few numbers between 0 and about 1. */
function walk(text) {
  const m = measure([{ n: 1, text }]), l = m.sentences.map((s) => s.words), mean = l.reduce((a, b) => a + b, 0) / (l.length || 1);
  const spread = Math.sqrt(l.reduce((a, b) => a + (b - mean) ** 2, 0) / (l.length || 1)) / (mean || 1), commas = (text.match(/[,;:—–]/g) || []).length / (m.words || 1);
  return [Math.log2(1 + mean) / 7, Math.min(1, spread / 1.5), Math.min(1, commas * 6)];
}
const apart = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));

/** One that walks like the pages and one that does not, by different hands where there are. */
export function nearAndFar(pages, all, most = 2) {
  const here = walk(pages), list = all.map((s) => ({ ...s, far: apart(here, walk(s.text)) })).sort((a, b) => a.far - b.far);
  const near = list[0], far = list.slice(1).reverse().find((s) => s.by !== near.by) || list.at(-1);
  const out = near === far || !near ? [near].filter(Boolean) : [near, far];
  for (const s of list) if (out.length < most && !out.includes(s)) out.push(s);
  return out.slice(0, most).map(({ far: _, ...s }) => s);
}

/** What you marked in books and agents may read, for this work: [{ ref, workId, textId, blocks, by, from, text }], the newest first, those with a note of yours before the others. */
export async function markedPassages(archiveDir, ms) {
  const rows = await withArchiveIndex(archiveDir, (idx) => idx.db.prepare(`SELECT a.id, a.work_id, a.text_id, a.target, a.quote, a.data_json, w.title, w.author FROM annotations a JOIN works w ON w.id = a.work_id
    WHERE a.text_id IS NOT NULL AND length(a.quote) > 24 ORDER BY (length(trim(a.note)) > 0) DESC, a.date DESC LIMIT ?`).all(LOOK_AT)).catch(() => []);
  const out = [], open = lookAgain(archiveDir, ms), seen = new Set();
  for (const r of rows) {
    let more = {};
    try { more = JSON.parse(r.data_json) || {}; } catch { /* it has its columns */ }
    if (more.by && more.by !== 'you') continue;
    const block = String(r.target).split(/[#:]/)[1]?.split(/[.@]/)[0] || '', key = `${r.text_id}:${block}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A passage of which nobody can say where all of it stands is not taken. A block may be named with # or with :.
    const stands = passageBlocks({ ...more, target: String(r.target).split('@')[0] }, more.endBlockId ? (await getTextById(archiveDir, r.text_id).catch(() => null))?.blocks || [] : undefined);
    if (!stands) continue;
    const blocks = [...new Set(stands.flatMap((b) => [b, b.replace('#', ':'), b.replace(':', '#')]))], it = { ref: r.id, workId: r.work_id, textId: r.text_id, blocks };
    if (!await open([ofMark(it)])) continue;
    const text = await getTextById(archiveDir, r.text_id).catch(() => null), its = text?.blocks?.find((b) => b.id === block || b.id === r.target || `${r.text_id}:${b.id}` === r.target);
    const passage = around(typeof its?.text === 'string' && its.text.includes(r.quote.slice(0, 20)) ? its.text : r.quote, r.quote);
    if (count(passage) < LEAST_WORDS) continue;
    out.push({ ...it, by: r.author || r.title, from: [r.author, r.title].filter(Boolean).join(', '), text: passage });
  }
  return out;
}

/** { loved: passages you marked, or []; others: what remarks are tried against, never empty }. */
export async function touchstonesFor(archiveDir, ms, pages) {
  const marked = await markedPassages(archiveDir, ms), loved = marked.length ? nearAndFar(pages, marked) : [];
  const old = nearAndFar(pages, OLD_ONES.map((s) => ({ ...s, by: s.from })), loved.length ? 1 : 3);
  return { loved, others: [...loved, ...old] };
}
