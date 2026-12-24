// An archive a week old: two books, two marks, two notes in a folder, a day, one discovery and two things an agent
// supposes. For look-on-github.mjs, from app/:   discoveries agents graph/planet empty do=tests/looks/few.mjs
import fs from 'node:fs';
import path from 'node:path';
import { addStarter } from '../../server/starters.mjs';

const put = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const MARKS = [
  ['w-walden-and-on-the-duty-of-civil-disobedience', 'I went to the woods because I wished to live deliberately', 'Slowly enough to choose.'],
  ['w-frankenstein', 'I beheld the wretch', ''],
];
const plain = s => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
function whereIs(dir, book, words) {
  const at = path.join(dir, 'books', book, 'text');
  for (const f of fs.readdirSync(at)) {
    const t = JSON.parse(fs.readFileSync(path.join(at, f), 'utf8'));
    const block = t.blocks?.find(b => b.text && plain(b.text).includes(plain(words)));
    if (block) return { textId: t.id, block };
  }
  return null;
}

export async function prepare(dir) {
  await addStarter(dir, 'walden');
  await addStarter(dir, 'frankenstein');
  const found = JSON.parse(fs.readFileSync(new URL('../fixtures/discoveries-starter.json', import.meta.url), 'utf8')).find(d => d.id === 'd-005');
  put(dir, 'discoveries/d-005.json', JSON.stringify(found, null, 2) + '\n');
  put(dir, 'memory/notes/Ideas/The pond.md', '# The pond\n\nHe measures it because everybody says it has no bottom.\n\nSee [[Cold rooms]].\n');
  put(dir, 'memory/notes/Ideas/Cold rooms.md', '# Cold rooms\n\nThe workshop at the top of the house, and the hut on the ice.\n');
  const d = new Date(Date.now() - 864e5),
    day = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  put(dir, `memory/yours/${day}-entry.md`, `---\nid: h-${day}\ndate: ${day}\ntitle: ${day}\nkind: journal\n---\n\nRead the first chapter on the train and missed the stop.\n`);
}

export default async ({ page, base, headers, dir, place, shot }) => {
  const send = async (url, body) => {
    const r = await fetch(base + url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${url}: ${r.status} ${(await r.text()).slice(0, 120)}`);
  };
  const refs = [];
  for (const [book, words, note] of MARKS) {
    const { textId, block } = whereIs(dir, book, words),
      start = plain(block.text).indexOf(plain(words)),
      quote = block.text.slice(start, start + words.length);
    await send('/api/annotations', { textId, block: block.id, start, end: start + quote.length, quote, kind: note ? 'note' : 'mark', ...(note && { note }) });
    refs.push({ ref: block.id, quote, for: true });
  }
  await send('/api/agent-memory', { agent: 'claude', claim: 'You slow down where a book describes water.', sure: 0.8, kind: 'understanding', evidence: [refs[0]] });
  await send('/api/agent-memory', { agent: 'claude', claim: 'You read at night.', sure: 0.35, kind: 'understanding', evidence: [refs[1]] });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('main')?.childElementCount);
  const go = async hash => {
    await page.evaluate(async h => (await import('/ui/js/router.js')).go(h), hash);
    await page.waitForTimeout(700);
  };
  const [name, which] = place.split('/');
  if (name === 'graph' && which) {
    await go('#settings');
    await page.evaluate(async g => (await import('/ui/js/store.js')).store.set('graph.' + document.documentElement.dataset.theme, g), which);
    await go('#graph');
  }
  if (name === 'discovery' && !which) {
    await shot('one');
    await go('#discovery/new');
    await shot('all');
    await go('#discovery/look');
  }
  if (name === 'agent-memory' && !which) {
    await shot('voices');
    await page.locator('.cl a').first().click();
    await page.waitForTimeout(700);
  }
};
