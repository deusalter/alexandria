// Three agents who answered one question about a draft together, for scripts/look-on-github.mjs. All of it invented, and no agent is called.
//   node scripts/look-on-github.mjs together together?second together?whole together?thinking together?agreed mordant night 1920x1080 do=tests/looks/together.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { resetConversationRunner, setConversationRunner } from '../../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { atomicWriteJson } from '../../server/fs-atomic.mjs';
import { startServer } from '../../server/index.mjs';

export const ASKED = 'Is it clear why Mara lets the light go out?', ABOUT = 'I wanted it dark', AGREED = 'Does her uncle know?';
const SCENE = ['The wick was where she had left it. Mara put her hand on the brass, which was *still* warm, and turned it down slowly, a hair at a time, until the room went out of the window and the window stayed.',
  'Then there was the harbour. She had lived above it for sixteen years and had never seen it.', 'Her uncle came up without his hat. He looked at the wick, and at the glass, and at everything in the room except her.',
  '“You fell asleep,” he said. He said it kindly, as one holds a door.', '“I wanted it dark,” said Mara. “Only once. I wanted to see what it was that we were keeping them from.”',
  'He sat down on the oil chest. Below them somebody was calling a name, and somebody else was answering to the wrong one.', '“And what was it?” he asked.',
  'She did not tell him. She took the matches from the shelf, and her hands were quite steady, and she lit the lamp.', '“We shall say that you slept,” said her uncle.'];
const all = (why, quote) => ({ agree: [why, quote] });
/** What each of them claims, and what the two others say of it. */
const CLAIMS = {
  [ASKED]: [
    ['claude', 'It is clear, and she says it herself: she wants to see what the light has kept from the ships.', 'I wanted to see what it was that we were keeping them from', { codex: all('Nothing in the chapter offers another reason, and her uncle has no answer to this one.', 'We shall say that you slept'), antigravity: { disagree: ['It says what she wants to see, not why on this night. Sixteen years go by in one sentence, and nothing leads up to the wish.', 'She had lived above it for sixteen years'] } }],
    ['claude', 'Her uncle does not believe her, or will not.', 'We shall say that you slept', { codex: all('He offers her the other story before she has spoken, and again at the end.', 'You fell asleep'), antigravity: all('He looks at everything except her.', 'everything in the room except her') }],
    ['codex', 'That she does it on purpose is shown before it is said, by her hand on the warm brass.', 'turned it down slowly, a hair at a time', { claude: all('The slowness is a decision, not an accident.', 'turned it down slowly'), antigravity: all('Her hands are as steady when she lights it again.', 'her hands were quite steady') }],
    ['codex', 'What she saw stays untold, and that takes something from her reason.', 'She did not tell him', { claude: { disagree: ['The silence makes the reason stronger. He has to ask, and she keeps it.', 'And what was it?'] }, antigravity: { disagree: ['The harbour is told to the reader, only not to him.', 'Then there was the harbour'] } }],
    ['antigravity', 'The easier story comes first, so a reader may take her words for an excuse.', 'You fell asleep', { claude: { 'cannot say': ['The chapter gives both and does not weigh them.', 'He said it kindly'] }, codex: all('He says it before she can give a reason of her own.', 'He said it kindly, as one holds a door') }],
  ],
  [AGREED]: [['claude', 'He knows. He looks at everything in the room except her.', 'everything in the room except her', { codex: all('Whoever believed her asleep would look at her.', 'He looked at the wick'), antigravity: all('And he has the other story ready.', 'You fell asleep') }],
    ['codex', 'He knows, and decides what is to be said of it.', 'We shall say that you slept', { claude: all('It is an agreement, not a mistake.', 'We shall say that you slept'), antigravity: all('He says “we”.', 'We shall say') }],
    ['antigravity', 'His question gives it away: he asks what it was, not whether it is true.', 'And what was it?', { claude: all('Only somebody who believes her asks that.', 'And what was it?'), codex: all('He sits down before he asks it.', 'He sat down on the oil chest') }]],
};
export const runner = async ({ agent, prompt }) => {
  const its = CLAIMS[Object.keys(CLAIMS).find((q) => prompt.includes(q))], ref = `ms-room/02:`, cite = (quote) => [{ ref: ref + (SCENE.findIndex((p) => p.replaceAll('*', '').includes(quote)) + 1), quote }];
  if (!prompt.includes('"say":"agree"')) return JSON.stringify({ claims: its.filter(([by]) => by === agent).map(([, text, quote]) => ({ text, evidence: cite(quote) })) });
  return JSON.stringify({ claims: [...prompt.matchAll(/\[(c\d+)\] (.+)/g)].map(([, id, text]) => { const [say, [why, quote]] = Object.entries(its.find((one) => one[1] === text)[3][agent])[0]; return { id, say, why, evidence: cite(quote) }; }) });
};

let before = Promise.resolve(); // one after the other: there is one stand-in for all of them
export const prepare = (dir) => (before = before.catch(() => {}).then(() => made(dir)));
async function made(dir) {
  await ensureArchiveLayout(dir);
  const at = path.join(dir, 'manuscripts', 'ms-room'); await fs.mkdir(at, { recursive: true });
  await atomicWriteJson(path.join(at, 'manuscript.json'), { id: 'ms-room', title: 'The Lamp Room', chapters: ['Dusk', 'The Glass'].map((title, i) => ({ n: i + 1, title, file: `0${i + 1}.md` })) });
  await fs.writeFile(path.join(at, '01.md'), 'The boats came in late.\n'); await fs.writeFile(path.join(at, '02.md'), SCENE.join('\n\n') + '\n');
  const srv = await startServer({ archiveDir: dir, port: 0 }), headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
  const call = async (method, url, body) => { const r = await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }), got = await r.json(); if (!r.ok) throw new Error(got.error); return got.conversation; };
  setConversationRunner(runner);
  try {
    for (const prompt of [AGREED, ASKED]) {
      let c = await call('POST', '/api/two', { agents: ['claude', 'codex', 'antigravity'], prompt, anchor: { ref: 'ms-room/02', quote: ABOUT } });
      for (let i = 0; i < 400 && c.running; i += 1) { await new Promise((next) => setTimeout(next, 50)); c = await call('GET', '/api/two/' + c.id); }
      if (c.callsLeft) throw new Error(JSON.stringify(c.turns.map((t) => [t.by, t.status, t.error])));
    }
  } finally { resetConversationRunner(); await srv.close(); }
}

export default async ({ page, shot, place, base, headers }) => {
  const kind = place.split('?')[1] || 'first', { conversations } = await (await fetch(base + '/api/conversations', { headers })).json();
  const { id } = conversations.find((one) => one.prompt === (kind === 'agreed' ? AGREED : ASKED));
  if (kind === 'thinking') await page.route('**/api/two/' + id, async (route) => {
    const got = await route.fetch(), said = await got.json(), c = said.conversation;
    c.running = true;
    c.turns.filter((t) => t.by !== 'you').forEach((t, i) => { if (i === 2) Object.assign(t, { status: 'streaming', claims: [], read: undefined, text: '' }); else Object.assign(t, { read: { status: 'streaming' }, claims: t.claims.map(({ said: _, also, ...one }) => one) }); });
    await route.fulfill({ response: got, json: said });
  });
  await page.evaluate((to) => { location.hash = to; }, '#two/' + id);
  await page.locator('.du-point.on').waitFor();
  if (kind === 'first') { await page.locator('.du-point').nth(1).locator('.du-say').first().click(); await shot('second'); await page.locator('.du-point').nth(0).locator('.du-say').first().click(); }
  if (kind === 'whole') await page.getByRole('button', { name: 'Whole answers' }).click();
};
