// An errand that has come back, for scripts/look-on-github.mjs: a draft, a long book, all together, or one still reading; and errands?notes, the notes an agent proposes. All of it invented.
//   node scripts/look-on-github.mjs errands?draft errands?book errands?both errands?running mordant night 1920x1080 do=tests/looks/errands.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { resetConversationRunner, setConversationRunner } from '../../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { atomicWriteJson } from '../../server/fs-atomic.mjs';
import { startServer } from '../../server/index.mjs';
import { proposeNote } from '../../server/memory/index.mjs';

const T = ['Dusk', 'Eleven Tins', 'The Uncle', 'What the Harbour Heard', 'Salt', 'The Second Lantern', 'A Letter from the Company', 'Low Water', 'The Relief', 'Names', 'The Glass', 'Morning'];
const KEY = { 1: 'She turned the lamp down before the boat came in, and nobody on the stairs said a word.', 2: 'She wrote eleven in the book under the ten her father had written, and did not say which of them was wrong.', 4: 'Mara told them that she had been asleep. It was the first thing she had ever told them that they believed at once.', 7: 'She read the letter from the Company twice and put it under the oil, where nobody looked but her.', 9: 'When the relief came she gave him the keys and kept the small one.', 11: '“I wanted it dark,” said Mara. “Only once. I wanted to see what it was that we were keeping them from.”', 12: 'In the morning she cleaned the glass, as she had every morning, and it was the cleaning that her uncle could not forgive.' };
const F = ['The stairs were wet, as they had been all winter, and she took them two at a time with the *small* lantern held away from her skirt.', 'Down in the harbour a rope ran out. Somebody called a name that was not hers.', 'The wind had gone round to the north in the night and brought the smell of the kelp up as far as the door.', 'By noon the whole town had heard of it, and each of them had heard something else.', 'Her uncle came up without his hat. He looked at the wick, and at the glass, and at everything in the room except her.', 'There were things one said on the stairs and things one said in the lamp room, and he had always known the difference.', 'She counted the steps, as she had when she was small, and came to a number she did not know.'];
const q = { 1: 'She turned the lamp down before the boat came in', 2: 'did not say which of them was wrong', 4: ['Mara told them that she had been asleep', 'It was the first thing she had ever told them that they believed at once'], 7: 'put it under the oil, where nobody looked but her', 9: 'she gave him the keys and kept the small one', 11: ['I wanted it dark', 'I wanted to see what it was that we were keeping them from'], 12: 'it was the cleaning that her uncle could not forgive' };
const quotes = n => [q[n] || []].flat();
const CLAIMS = [['Mara puts the light out herself, on purpose, and says so only near the end.', [1, 4, 11]], ['She keeps back what she knows long before that: the wrong number, the letter, the small key.', [2, 7, 9]], ['What her uncle cannot forgive is that she goes on as if nothing had happened.', [12]], ['Nowhere is it told what she saw in the dark.', []]];
const book = async (dir, name, title, author, chapters) => { const id = 'w-' + name, texts = []; for (let n = 1; n <= chapters; n++) { const t = `t-${name}-${n}`; texts.push(t); await atomicWriteJson(path.join(dir, 'books', id, 'text', `${String(n).padStart(3, '0')}.json`), { id: t, workId: id, n, title: `Night ${n}`, form: 'prose', footnotes: [], blocks: [{ id: t + ':0', n: 0, kind: 'p', text: F[n % 7].replaceAll('*', '') }, { id: t + ':1', n: 1, kind: 'p', text: `On night ${n} the keeper let the light go out, and told nobody in the town.` }, { id: t + ':2', n: 2, kind: 'p', text: F[(n + 3) % 7].replaceAll('*', '') }] }); } await atomicWriteJson(path.join(dir, 'books', id, 'meta.json'), { id, title, author, textIds: texts, anchorTexts: texts }); };
const answers = (kind) => async ({ prompt }) => {
  if (prompt.includes('"findings":[{"text"')) { const refs = [...prompt.matchAll(/\[(ms-room\/(\d+):\d+)\] (.+)/g)], nights = [...prompt.matchAll(/\[(t-[a-z]+-(\d+):1)\] On night/g)];
    return JSON.stringify({ findings: [...refs.filter(m => quotes(+m[2]).some(x => m[3].includes(x))).map(m => ({ text: `Chapter ${+m[2]}`, evidence: quotes(+m[2]).map(quote => ({ ref: m[1], quote })) })), ...nights.filter(m => +m[2] % 5 === 2).map(m => ({ text: `Night ${m[2]} ${m[1]}`, evidence: [{ ref: m[1], quote: 'the keeper let the light go out' }] }))] }); }
  const f = [...prompt.matchAll(/\[(f\d+)\] (.+)/g)], by = n => f.find(m => m[2].trim() === 'Chapter ' + n)?.[1], nights = f.filter(m => m[2].startsWith('Night')).map(m => m[1]);
  return JSON.stringify({ claims: kind === 'book' ? [{ text: 'The keeper let the light go out more than once, and never told anybody.', findings: nights }, { text: 'Nobody in the town ever learned of it.', findings: [] }] : CLAIMS.map(([text, ch], i) => ({ text, findings: [...ch.map(by), ...(kind === 'both' && !i ? nights.slice(0, 2) : [])].filter(Boolean) })) });
};

const KINDS = { draft: ['claude', ['ms-room'], 'What does Mara want, and where does she say so?'], book: ['codex', ['w-harbour'], 'How often did the light go out?'], both: ['antigravity', ['ms-room', 'w-harbour', 'w-island'], 'What does Mara want, and where does she say so?'] };

let before = Promise.resolve(); // one after the other: there is one stand-in for all of them
export const prepare = (dir) => (before = before.catch(() => {}).then(() => made(dir)));
async function made(dir) {
  await ensureArchiveLayout(dir);
  const at = path.join(dir, 'manuscripts', 'ms-room'); await fs.mkdir(at, { recursive: true });
  await atomicWriteJson(path.join(at, 'manuscript.json'), { id: 'ms-room', title: 'The Lamp Room', chapters: T.map((title, i) => ({ n: i + 1, title, file: `${String(i + 1).padStart(2, '0')}.md` })) });
  for (let n = 1; n <= 12; n++) { const f = k => F[(n * 3 + k) % F.length]; await fs.writeFile(path.join(at, `${String(n).padStart(2, '0')}.md`), [f(0), f(1), ...(KEY[n] ? [KEY[n]] : []), f(2), f(3), f(4)].join('\n\n') + '\n'); }
  await book(dir, 'harbour', 'The Harbour', 'A. Keeper', 24); await book(dir, 'island', 'The Island', 'A. Keeper', 7);
  for (const [n, agent, note] of [[3, 'codex', 'The first time that the oil is counted twice.'], [9, 'antigravity', 'He says “we” here, and never again.'], [12, 'claude', 'The keeper does it himself, and the sentence hides it behind “was”.']]) {
    const [{ id: target, text }] = JSON.parse(await fs.readFile(path.join(dir, 'books/w-harbour/text', `${String(n).padStart(3, '0')}.json`), 'utf8')).blocks;
    await proposeNote(dir, agent, { target, textId: `t-harbour-${n}`, workId: 'w-harbour', quote: text.split(/(?<=[.,]) /)[0], note, source: 'external-mcp' });
  }
  const srv = await startServer({ archiveDir: dir, port: 0 }), headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
  const call = async (method, url, body) => (await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
  try {
    for (const [kind, [agent, works, question]] of Object.entries(KINDS)) {
      setConversationRunner(answers(kind));
      let errand = await call('POST', '/api/errands', { agent, question, works }); errand = errand.errand || errand;
      for (let i = 0; i < 400 && !['done', 'stopped'].includes(errand.state); i += 1) { await new Promise((next) => setTimeout(next, 50)); const got = await call('GET', '/api/errands/' + errand.id); errand = got.errand || got; }
      if (errand.state !== 'done') throw new Error(`${kind}: ${errand.state} ${errand.problem || ''}`);
    }
  } finally { resetConversationRunner(); await srv.close(); }
}

export default async ({ page, shot, place, base, headers }) => {
  const kind = place.split('?')[1] || 'draft', running = kind === 'running';
  if (kind === 'notes') { await page.evaluate(() => { location.hash = '#proposed'; }); await page.locator('.proposed .ec.on').waitFor(); return; }
  const agent = KINDS[running ? 'draft' : kind][0];
  const { errands } = await (await fetch(base + '/api/errands', { headers })).json(), { id } = errands.find((one) => one.agent === agent);
  if (running) await page.route('**/api/errands/' + id, async (route) => {
    const got = await route.fetch(), said = await got.json(), one = said.errand || said;
    Object.assign(one, { state: 'running', answer: null, endedAt: null, claims: null, reading: { workId: 'ms-room', title: 'The Lamp Room', chapter: 8, chapters: 12 }, findings: one.findings.filter((x) => x.evidence[0].chapter < 8) });
    one.chapters[0].chapters = one.chapters[0].chapters.map((s, i) => (i < 7 ? 'read' : 'todo'));
    await route.fulfill({ response: got, json: said });
  });
  await page.evaluate((to) => { location.hash = to; }, '#errands/' + id);
  await page.locator('.ec.on').waitFor();
  if (kind === 'draft') { await page.locator('.ec-say').nth(1).click(); await shot('second'); await page.locator('.ec-say').nth(3).click(); await shot('nothing'); await page.locator('.ec-say').nth(0).click(); await page.locator('.wh-in', { hasText: 'places' }).last().click().catch(() => {}); }
};
