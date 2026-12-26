// The index of a novel, from what agents noted when they read it: by name, by chapter, and the words under a line. The novel
// was made up for the tests, and what is said of it with it.
//   studio/ms-the-salt-assize/02 empty mordant do=tests/looks/team-index.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { prepare as novel } from './team-against.mjs';

const AT = new URL('../fixtures/salt-assize/', import.meta.url), MS = 'ms-the-salt-assize', json = (f) => JSON.parse(fs.readFileSync(new URL(f, AT), 'utf8')), files = fs.readdirSync(new URL('draft/', AT)).sort(), texts = files.map((f) => fs.readFileSync(new URL('draft/' + f, AT), 'utf8').replace(/\r\n?/g, '\n')), refOf = (n) => `${MS}/${String(n).padStart(2, '0')}`;
const anchor = (n, words) => { const t = texts[n - 1], at = t.indexOf(words); return { before: t.slice(Math.max(0, at - 90), at), words, after: t.slice(at + words.length, at + words.length + 90), at }; };
export async function prepare(dir) {
  await novel(dir); const ms = path.join(dir, 'manuscripts', MS), read = {}; for (const [i, t] of texts.entries()) read[crypto.createHash('sha256').update(`1\n${refOf(i + 1)}\n${t}`).digest('hex').slice(0, 20)] = { ref: refOf(i + 1), agent: i % 3 ? 'claude' : 'codex', date: '2026-12-23T20:00:00Z', notes: json('says.json').filter((x) => x.n === i + 1).map(({ n, words, ...x }) => ({ ...x, ...anchor(n, words) })) }; fs.writeFileSync(path.join(ms, 'says.json'), JSON.stringify({ read }));
  const side = ([n, words]) => ({ ref: refOf(n), ...anchor(n, words) }), found = json('faults.json').faults.map((f, i) => ({ id: 'f' + (i + 1), by: 'claude', kind: { thread: 'open', motive: 'reason' }[f.kind] || 'contradiction', who: f.of, why: f.why, first: side(f.at.at(f.kind === 'thread' ? 1 : 0)), ...(f.kind !== 'thread' && { second: side(f.at[1]) }), state: 'open' })); fs.mkdirSync(path.join(ms, 'asked'), { recursive: true });
  fs.writeFileSync(path.join(ms, 'asked', 'a-0001.json'), JSON.stringify({ id: 'a-0001', agent: 'claude', agents: ['claude', 'codex'], most: 4, against: true, asked: '2026-12-23T20:00:00Z', at: '2026-12-23T20:00:00Z', ask: 'What does not hold together?', about: { novel: true }, reads: { chapters: [], notes: [] }, state: 'done', seen: true, calls: 3, changes: [], pages: [], gone: [], found }));
}
export default async ({ page, shot }) => {
  await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: true })) })); await page.waitForFunction(() => window.AX?.state.page?.view); await page.waitForTimeout(400);
  await page.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Ines had believed it'); v.dispatch({ selection: { anchor: i }, scrollIntoView: true }); v.focus(); }); await page.mouse.move(420, 300); await page.mouse.move(430, 320); await page.keyboard.press('Alt+k'); await page.waitForSelector('.thr-with .thr-index'); await page.waitForTimeout(400); await shot('ask'); await page.click('.thr-index'); await page.waitForSelector('.ix-it:focus'); await page.waitForTimeout(500); await shot('at-a-name');
  await page.click('.ix-ways [data-way=chapters]'); await page.waitForTimeout(300); await shot('by-chapter'); await page.click('.ix-ways [data-way=names]'); await page.waitForTimeout(300); await page.hover('.ix-it:has-text("has never been married")'); await page.waitForTimeout(300);
};
