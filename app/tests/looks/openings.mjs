// The openings of chapters, in the Reader and in the Studio: waits until the theme has drawn them.
import path from 'node:path';
import fs from 'node:fs';

const ch = [
 { n: 1, title: 'The Coast', text: `The coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. Everything that came inland came past it: the barrels, the news, and in the fourth winter the woman who counted for the harbour and had never once been wrong.\n\nShe kept her book under her coat. In it stood each cart that had taken the road since the bridge was mended, its load and its driver, and beside some of them, in a smaller hand, what the driver had said about the weather.\n\n“You write down the weather,” said the boy at the gate.\n\n“I write down what they say about it. That is another thing.”\n\nThe road went up from there in long bends, white at the edges where the sacks had leaked for two hundred years. Nothing grew within a yard of it. Beyond that yard the grass was thick and dark, as if it had been waiting for something and had decided to stop.\n` },
 { n: 2, title: 'What the ledger leaves out of the winter in which the bridge was mended', text: `That winter has eleven entries. For any other year there are three hundred, and the clerk who bound the volumes left the gap as he found it, with a strip of blue paper to say that nothing had been torn out.\n\nI have held the strip to the light. There is nothing on it.\n` },
 { n: 3, title: 'Salt', text: `*For whoever keeps the gate.*\n\nWhite on the sleeve,\nwhite on the sill,\nand the road gone up\nwithout us, still.\n` },
 { n: 4, title: 'الطريق إلى البحر', text: `كان الطريق ينزل من التل إلى البحر في منعطفات طويلة، أبيض الحواف حيث سال الملح من الأكياس مئتي سنة. لم ينبت شيء على جانبيه، ووراء ذلك كان العشب كثيفًا داكنًا كأنه ينتظر شيئًا ثم قرر أن يتوقف. وكانت المرأة التي تعد العربات تكتب كل شيء في دفترها، حتى ما يقوله السائقون عن الطقس.\n\nقال الصبي عند البوابة: أنت تكتبين الطقس.\n` }];
export async function prepare(dir) {
  const loom = JSON.parse(fs.readFileSync(path.join(dir, 'books/w-moby-dick/text/004.json'), 'utf8')).blocks[0].text, mark = (id, quote, author, note) => ({ id, workId: 'w-moby-dick', textId: 't-moby-dick-1', target: 't-moby-dick-1:1', start: loom.indexOf(quote), end: loom.indexOf(quote) + quote.length, quote, kind: note ? 'note' : 'mark', note, date: '2026-12-20', author });
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true }); fs.writeFileSync(path.join(dir, 'notes/w-moby-dick.jsonl'), [mark('a-1', 'Call me Ishmael.', 'reader-self', 'He does not say that this is his name.'), mark('a-2', 'the watery part of the world', 'claude', 'The first of many names for the sea. The Extracts gave it eighty before the story began.')].map((x) => JSON.stringify(x)).join('\n') + '\n');
  fs.mkdirSync(path.join(dir, 'memory/agents/claude'), { recursive: true }); fs.writeFileSync(path.join(dir, 'memory/agents/claude/interpretations.jsonl'), JSON.stringify({ id: 'cl-i-1', agent: 'claude', kind: 'interpretation', date: '2026-12-20', target: 't-moby-dick-1:1', title: 'A name asked for', text: 'He asks to be called by it. In Genesis the name belongs to the one who is sent away.' }) + '\n');
  const at = path.join(dir, 'manuscripts', 'ms-the-salt-road'); fs.mkdirSync(at, { recursive: true });
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/-$/, '');
const list = ch.map(({ text, ...c }) => { const file = `${String(c.n).padStart(2, '0')}-${slug(c.title)}.md`; fs.writeFileSync(path.join(at, file), text); return { ...c, file }; });
fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: 'ms-the-salt-road', title: 'The Salt Road', kind: 'novel', parts: [{ n: 1, title: 'Low Water' }, { n: 2, title: 'High Water' }], chapters: list.map((c) => ({ id: 'ms-the-salt-road/' + String(c.n).padStart(2, '0'), part: c.n < 3 ? 1 : 2, ...c })) }, null, 2));
}
export default async ({ page }) => {
  await page.waitForSelector('.opens > *, .cm-content', { state: 'attached', timeout: 12000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(1500); await page.waitForFunction(() => ![...document.querySelectorAll('.m-colour')].some((c) => !c.classList.contains('is-wet')), null, { timeout: 25000 }).catch(() => {}); await page.waitForTimeout(900);
};
