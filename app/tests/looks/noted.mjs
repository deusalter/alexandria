// Work asked of an agent, in your notes: the note with its work back, asking about words in it, at work. The novel was made up for this.
//   'human-memory/n/The Salt Assize/Characters/Ines Quarrie.md' empty mordant do=tests/looks/noted.mjs
import fs from 'node:fs';
import path from 'node:path';
import * as studio from './team-asked.mjs';

const INES = 'Keeper of the tally at Marrow Sound. Thirty. Left-handed, taught to write with the right.\n\n## What she wants\n\nTo have the weight set down as it was. She found the short measure in her own hand, and she cannot swear to it.\n\n## What she does not say\n\nThat she was nineteen, and that nobody asked her. She has told [[Tobit Quarrie]] the half of it that did her credit.\n\n- counts under her breath\n- never sits with her back to a door\n';
export async function prepare(dir) {
  await studio.prepare(dir); const f = path.join(dir, 'manuscripts/ms-the-salt-assize/asked/a-0001.json'), r = JSON.parse(fs.readFileSync(f, 'utf8')), rel = 'The Salt Assize/Characters/Ines Quarrie.md'; fs.writeFileSync(path.join(dir, 'memory/notes', rel), INES);
  const put = 'She found the short measure in her own hand, and she cannot swear to it.', at = INES.indexOf(put); r.about = { path: rel }; r.changes.push({ id: 'c5', ref: 'note:' + rel, path: rel, where: 'Ines Quarrie', why: 'Her page said nothing of why.', before: INES.slice(at - 40, at), words: '', after: INES.slice(at + put.length, at + put.length + 40), at, instead: put, state: 'made' }); fs.writeFileSync(f, JSON.stringify(r, null, 2) + '\n');
}
export default async ({ page, shot }) => {
  await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: true })) })); let running = false; await page.route('**/asked', async (r) => { if (r.request().method() === 'POST') { running = true; return r.fulfill({ json: { asked: work() } }); } if (!running) return r.fallback(); return r.fulfill({ json: { asked: [work()] } }); });
  const thread = { hits: [.02, .04, .2, .24, .25, .33, .52, .55, .56, .57, .72, .9], from: .02, to: .9 }, work = () => ({ id: 'a-0002', agent: 'codex', ask: 'Is that enough to make her leave?', about: { path: 'The Salt Assize/Characters/Ines Quarrie.md' }, name: 'Ines Quarrie', reads: { chapters: [7], notes: [] }, state: 'running', calls: 1, changes: [], pages: [], gone: [], thread });
  await page.waitForSelector('.nc-work .thr-knot'); await page.waitForTimeout(700); await shot('back-short'); await page.click('.nc-work .thr-name'); await page.waitForTimeout(500); await shot('back');
  await page.click('.nc-work .thr-close', { force: true }); await page.waitForTimeout(200); await page.evaluate(() => { const p = [...document.querySelectorAll('.sheet p')].find((x) => x.textContent.includes('nobody asked')), t = p.firstChild, i = t.data.indexOf('nobody asked her'), r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 16); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await page.keyboard.press('Alt+k'); await page.waitForSelector('.thr-with button'); await page.keyboard.type('Is that enough to make her leave?'); await page.waitForTimeout(400); await shot('ask'); await page.keyboard.press('Enter'); await page.waitForSelector('.thr-shuttle'); await page.waitForTimeout(500); await shot('at-work');
};
