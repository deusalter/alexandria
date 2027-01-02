// An invented novel with two chapters, and an agent that is a stand-in, for the suites about having your pages read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deepStrictEqual as equal } from 'node:assert';
import { resetConversationRunner, setConversationRunner } from '../../server/agents.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { startServer } from '../../server/index.mjs';

export const MS = 'ms-the-salt-road';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-letters-')), servers = [];
let failed = 0;
export const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.message).replace(/\s+/g, ' ').slice(0, 600)); } finally { resetConversationRunner(); } };
export const until = async (fn, what) => { for (let i = 0; i < 400; i++) { const got = await fn(); if (got) return got; await new Promise((r) => setTimeout(r, 15)); } throw new Error('never: ' + what); };

export const ONE = `# The pour

My father used to say waiting. We all took it for patience, and it was not patience, it was the name of the thing between the core and the cope.

I counted seven. There are eight. <!-- the vent is Lorn's fault --> I counted them again with my lips moving.

The moon hung over the yard like a forgotten coin in the purse of eternity.

Put your face down here, Lorn said. It is only slow.`;
export const TWO = 'The cart came on Tuesday and nobody had swept the yard.\n\nLorn sat on the wheel and ate an onion, and would not say whose it was.';

export async function open({ texts = [ONE, TWO], book = false } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS);
  await ensureArchiveLayout(dir);
  fs.mkdirSync(at, { recursive: true });
  const chapters = texts.map((text, i) => { const file = `0${i + 1}-c${i + 1}.md`; fs.writeFileSync(path.join(at, file), text); return { id: `${MS}/0${i + 1}`, n: i + 1, title: ['The pour', 'The cart', 'The third'][i], file, ...(i === 0 && { summary: 'Lorn must be seen kneeling before anyone is afraid.' }) }; });
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Road', kind: 'novel', chapters }));
  if (book) {
    const its = path.join(dir, 'books', 'w-tide');
    fs.mkdirSync(path.join(its, 'text'), { recursive: true });
    fs.writeFileSync(path.join(its, 'meta.json'), JSON.stringify({ id: 'w-tide', title: 'The Tide', author: 'A. Writer', texts: ['t-tide-1'] }));
    fs.writeFileSync(path.join(its, 'text', '001.json'), JSON.stringify({ id: 't-tide-1', workId: 'w-tide', n: 1, title: 'One', blocks: [{ type: 'p', text: LOVED }, { type: 'p', text: 'Another paragraph.' }] }));
  }
  const srv = await startServer({ archiveDir: dir, port: 0 }), base = `http://127.0.0.1:${srv.port}`;
  servers.push(srv);
  const token = srv.token;
  const api = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }); const text = await r.text(); return { status: r.status, ...(/^\s*\{/.test(text) ? JSON.parse(text) : { text }) }; };
  const ms = (method, url, body) => api(method, `/api/manuscripts/${MS}${url}`, body);
  const done = (id) => until(async () => { const { letter } = await ms('GET', `/letters/${id}`); return letter.state !== 'running' && letter; }, 'the letter is finished');
  return { dir, at, base, token, api, ms, done, file: (n) => path.join(at, `0${n}-c${n}.md`), ask: (more = {}) => ms('POST', '/letters', { agent: 'claude', about: { chapters: [1] }, ...more }), read: async (more) => { const r = await ms('POST', '/letters', { agent: 'claude', about: { chapters: [1] }, ...more }); equal(r.status, 202, JSON.stringify(r)); return done(r.letter.id); } };
}
export const PLAIN = 'There is one thing only that I would look at again before anything else, and it is how these pages begin, because whoever comes to them has to cross a good deal of ground there before anybody speaks, and I am not sure that you want it to be crossed so slowly or so much alone.';
export const LOVED = 'The tide that night came in under the houses and lifted them, one after another, the way you lift a sleeping child to put a sheet under it, and not one of the people in the houses knew until morning that they had been carried, and by then they were somewhere else, and it looked the same.';

// ---------- the stand-in ----------

export const READING = {
  seen: [{ quote: 'I counted seven. There are eight.', what: 'The second sentence is in the present.' }],
  bet: 'They give up suspense for the grammar of a trade.', laws: [{ law: 'Every claim is measured in fingers.', quote: 'between the core and the cope' }], standing: 'The bet is won but for one sentence.',
  remarks: [
    { p: 4, quote: 'like a forgotten coin in the purse of eternity', kind: 'fails', says: 'A second voice, grander than the teller.', against: 'It may be put on.', rests_on: 'page' },
    { p: 3, quote: '“I counted seven. There are eight.”', kind: 'works', says: 'The shortfall comes without a cry.', rests_on: 'page' },
    { p: 2, quote: 'it was not patience', kind: 'less', says: 'This is too long.', rests_on: 'guess' },
    { p: 2, quote: 'words that stand nowhere in it', kind: 'less', says: 'This is about nothing.', rests_on: 'page' },
  ],
  chief: 'The moon is not the teller’s.', possibility: { says: 'Stay longer with the last vent.', cost: 'The pour loses its haste.' }, kin: null, question: 'Did you mean the moon?',
};
export const LETTER = 'You let the trade do the grieving, and it can. The one false thing is “a forgotten coin in the purse of eternity”, which nobody in that yard would say.\n\nThe eighth vent is the third thing here. Leave “It is only slow” alone. I would like to know what the hands are doing while the last vent cannot be settled, and how long you can bear to stay there.\n\nDid you mean the moon?';
// What you chose as a rule for the work stands before it, so the beginning is looked for in every line.
const stepOf = (prompt) => (/^You are reading something for the first time/m.test(prompt) ? 'cold' : /^You are .*reading unpublished pages/m.test(prompt) ? 'reading' : /^Somebody has read these pages/m.test(prompt) ? 'doubting' : /^These are somebody’s unpublished pages/m.test(prompt) ? 'trying' : /^You are .*You have read somebody/m.test(prompt) ? 'writing' : /^Here are some pages, and a letter/m.test(prompt) ? 'checking' : /^You are .*You wrote to somebody/m.test(prompt) ? 'talking' : 'other');
export function standIn(more = {}) {
  const calls = [];
  const says = {
    cold: () => ({ going_on: 'Somebody is pouring a bell.', who: 'A founder, I think.', moments: [{ p: 3, quote: 'There are eight', state: 'struck', says: 'I counted with the teller.' }], expect: 'The last vent.', stays: 'The face going down to the clay.', about: 'Waiting.' }),
    reading: () => READING,
    doubting: () => ({ remarks: [{ id: 1, rule: 'A teller keeps to one voice.', verdict: 'stands', why: 'The next sentence is plain.' }, { id: 2, verdict: 'sharper', why: 'More can be said.', says: 'The tense moves, and the missing one is missing now.' }, { id: 3, rule: 'Short is better.', verdict: 'dropped', why: 'It would spoil the other passages.' }], bet: null, possibility: { verdict: 'stands', why: 'It is theirs.' }, kin: null, standing: null, missed: null }),
    writing: () => LETTER,
    checking: () => ({ places: [{ words: 'The eighth vent is the third thing here.', why: 'Counted wrongly.', instead: 'The eighth vent comes last.' }, { words: 'Not in the letter at all.', why: 'x', instead: 'y' }] }),
    talking: () => ({ brought: 'insistence', new: null, words: '', stand: 'held', says: 'I still hear two voices there.', meant: null, remark: 'withdrawn' }),
    ...more,
  };
  setConversationRunner(async (o) => { const step = stepOf(o.prompt); calls.push({ step, ...o }); const got = await says[step](o, calls.filter((c) => c.step === step).length); return typeof got === 'string' ? got : JSON.stringify(got); });
  return calls;
}
export const steps = (calls) => calls.map((c) => c.step).join(' ');

export async function end() {
  for (const s of servers) await s.close?.();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
}
