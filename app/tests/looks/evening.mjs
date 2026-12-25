// Three months of evenings with five books: what you marked, and the ways to it. For look-on-github.mjs, from app/:
//   notes library reader do=tests/looks/evening.mjs
import fs from 'node:fs';
import path from 'node:path';
const BOOKS = ['w-moby-dick', 'w-frankenstein', 'w-walden-and-on-the-duty-of-civil-disobedience', 'w-on-the-origin-of-species-by-means-of-natural-selection', 'w-essays-by-ralph-waldo-emerson'];
const SAID = ['Fear without a face', 'Compare with the letters', 'Try this for a week in January', 'He never names the city', 'The same turn as in the first chapter', 'Is this still true?', 'For the talk in spring', 'Ice again, as if it were a person', 'Too neat', 'Where does this come from?', 'A better word than solitude', 'Read this aloud', 'The harbour in the second part', 'He contradicts himself here', 'Weather as character', 'Keep for the preface'];
const day = (n) => { const d = new Date(Date.now() - n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export async function prepare(dir) {
  let seed = 7, made = 0; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  for (const [b, w] of BOOKS.entries()) {
    const at = path.join(dir, 'books', w, 'text'), files = fs.readdirSync(at).sort(), lines = []; let f = 1, block = 0;
    for (let ago = 88 - b * 5; ago >= 0; ago -= 1 + rnd(4)) for (let k = 1 + rnd(4); k > 0; k--) {
      let t = JSON.parse(fs.readFileSync(path.join(at, files[Math.min(f, files.length - 1)]), 'utf8')); block += 1 + rnd(6); while (block >= t.blocks.length && f < files.length - 1) { f++; block = rnd(4); t = JSON.parse(fs.readFileSync(path.join(at, files[f]), 'utf8')); }
      const p = t.blocks[Math.min(block, t.blocks.length - 1)], s = p?.text && [...p.text.matchAll(/[^.!?]{30,260}[.!?]/g)][0]; if (!s) continue; const start = s.index + /^\s*/.exec(s[0])[0].length, quote = s[0].trim();
      made++; lines.push(JSON.stringify({ id: `a-${String(made).padStart(3, '0')}-eve${b}`, date: day(ago), kind: made % 3 ? 'mark' : 'note', workId: w, textId: t.id, target: p.id, targetType: 'block', quote, start, end: start + quote.length, note: made % 3 ? '' : SAID[rnd(SAID.length)], motifs: [], links: [] }));
    }
    fs.writeFileSync(path.join(dir, 'notes', w + '.jsonl'), lines.join('\n') + '\n');
  }
}
export default async ({ page: p, shot, place }) => {
  const rest = (ms = 700) => p.waitForTimeout(ms), type = async (words) => { await p.keyboard.type(words, { delay: 15 }); await rest(1100); };
  if (place.startsWith('human-memory')) {
    await p.evaluate(() => AX.go('#human-memory/marks')); await rest(1500); await shot('marks'); await p.mouse.move(640, 500); await p.mouse.wheel(0, 6000); await rest(); await shot('marks-far');
    await p.locator('.nc-find').click(); await type('solitude'); await shot('left-find');
  } else if (place.startsWith('library')) {
    await rest(); await p.keyboard.press('/'); await rest(); await type('ice person'); await shot('search-note'); await p.keyboard.press('Control+a'); await type('whale'); await shot('search-common'); await p.keyboard.press('Escape'); await rest();
    await p.evaluate(() => AX.go('#library/w-moby-dick')); await rest(900); await p.getByText('Details', { exact: true }).click(); await rest(900); await shot('details');
  } else {
    await p.evaluate(() => AX.go('#reader/w-moby-dick')); await p.waitForSelector('.book .blk'); await rest(900); await p.keyboard.press('c'); await rest(); await p.getByRole('tab', { name: 'Notes' }).click(); await rest(); await shot('book-notes');
    await p.keyboard.press('Escape'); await rest(300); await p.keyboard.press('f'); await rest(300); await type('fear without a face'); await shot('book-find'); await p.keyboard.press('Escape');
    await p.evaluate(() => { const a = ALEXANDRIA.annotations.filter((x) => x.workId === 'w-moby-dick' && x.note).at(-1); AX.go(`#reader/${a.textId}?at=${a.id}`); }); await rest(1800);
  }
};
