// Questions, claims and evidence of a piece: written where they are read, both sides alike, and nothing typed is lost.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { tree } from '../ui/desk/questions.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ask-')), { check, finish } = createRunner(), browser = await launchBrowser(), errors = [];
const piece = (id, title) => { const at = path.join(root, 'manuscripts', id); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, '01.md'), 'It began.'); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title, kind: 'essay', parts: [], chapters: [{ id: id + '/01', n: 1, title: '', file: '01.md' }] })); };
piece('ms-a', 'The Shelf'); piece('ms-b', 'The River'); const server = await startRealServer({ archiveDir: root, keepArchive: true });
const notes = () => { const at = path.join(root, 'scholar', 'projects'); if (!fs.existsSync(at)) return []; return fs.readdirSync(at).flatMap((p) => { const n = path.join(at, p, 'notes'); return fs.existsSync(n) ? fs.readdirSync(n).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(n, f), 'utf8')) : []; }); };
const until = async (what, say) => { for (let i = 0; i < 100; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(say); };
try {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, server); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
  const open = async (id = 'ms-a') => { await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#questions/${id}`, { timeout: 45000 }); await p.waitForSelector('.ask-new'); }, write = async (words) => { await p.keyboard.type(words); await p.keyboard.press('Enter'); }, focused = (cls) => p.waitForFunction((x) => document.activeElement.matches(x) && !document.activeElement.value, cls);
  const values = (sel) => p.locator(sel).evaluateAll((all) => all.map((t) => t.value));
  await check('nothing is left out of the tree', () => { const n = (id, kind, parentId, relation) => ({ id, kind, parentId, title: id, links: relation ? [{ ref: parentId, relation }] : [] }); const t = tree([n('q', 'question'), n('c', 'claim', 'q'), n('e', 'evidence', 'c', 'contradicts'), n('f', 'evidence', 'c'), n('d', 'claim', 'gone'), n('g', 'evidence', 'gone')]); equal(t.map((q) => [q.id, q.claims.map((x) => [x.id, x.supports.map((y) => y.id), x.contradicts.map((y) => y.id)])]), [['q', [['c', ['f'], ['e']]]], ['', [['d', [], []], ['', ['g'], []]]]], 'tree'); equal(tree([]), [], 'empty'); });
  await check('a question, its claim, and both sides, written one after another by keyboard', async () => {
    await open(); equal(notes().length, 0, 'nothing kept yet'); await p.focus('.new-question'); await write('Did they fear writing?'); await focused('.new-claim'); await write('They did, in writing.'); await focused('.new-supports'); await write('The king says so.'); await focused('.new-supports'); await write('So does the letter.'); await p.waitForFunction(() => document.querySelectorAll('.ask-supports li').length === 2);
    await p.focus('.new-contradicts'); await write('The library grew.'); await p.waitForFunction(() => document.querySelectorAll('.ask-contradicts li').length === 1); const files = notes(); equal(files.length, 5, 'a file each'); ok(files.some((f) => /relation: "?contradicts/.test(f) && f.includes('The library grew.')), 'said to be against, in the file');
    const w = await p.evaluate(() => ['.ask-supports', '.ask-contradicts'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().width))); ok(Math.abs(w[0] - w[1]) <= 1, 'as wide as each other: ' + w); await open(); equal([await values('.ask-supports li textarea'), await values('.ask-contradicts li textarea')], [['The king says so.', 'So does the letter.'], ['The library grew.']], 'still there');
  });
  await check('what is changed in one place is kept, and what is being written in another is not lost', async () => {
    await p.route('**/notes', async (r) => { if (r.request().method() === 'POST') await new Promise((x) => setTimeout(x, 500)); await r.continue(); }); await p.click('.new-supports'); await p.keyboard.type('A third.'); await p.click('.new-contradicts'); await p.keyboard.type('Half a thou'); await p.waitForFunction(() => document.querySelectorAll('.ask-supports li').length === 3); await p.keyboard.type('ght'); equal(await p.inputValue('.new-contradicts'), 'Half a thought', 'both'); await p.unrouteAll({ behavior: 'wait' }); await p.keyboard.press('Escape');
    const claim = p.locator('.ask-claim textarea'); await claim.fill('They did.\nIn writing'); await claim.press('Enter'); await until(() => notes().some((f) => f.includes('They did. In writing')), 'the claim was not kept'); equal(await p.textContent('.ask-side .on span'), 'They did. In writing', 'and in the list'); await claim.fill(''); await claim.press('Enter'); equal(await claim.inputValue(), 'They did. In writing', 'not emptied by accident'); await claim.fill('No'); await claim.press('Escape'); equal(await claim.inputValue(), 'They did. In writing', 'Esc');
  });
  await check('a question taken away takes what is under it, and Undo brings it all back', async () => {
    await p.click('.ask-up'); await p.waitForSelector('.ask-claims'); await p.click('.ask-claim .ask-off'); await p.waitForSelector('.asking.empty'); equal(notes().length, 0, 'gone'); await p.click('.ask-say button'); await p.waitForFunction(() => document.querySelectorAll('.ask-side .ask-c').length === 1); equal(notes().length, 6, 'back'); await p.click('.ask-side .ask-c'); equal((await values('.ask-supports li textarea')).length, 3, 'on their side'); equal(await values('.ask-contradicts li textarea'), ['The library grew.'], 'and on the other');
  });
  await check('what cannot be kept is said and stays written; another piece has its own', async () => {
    await p.route('**/notes', (r) => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' }) : r.continue()); await p.fill('.new-supports', 'Not lost'); await p.press('.new-supports', 'Enter'); await p.waitForFunction(() => /could not be kept\. The disk is full/.test(document.querySelector('.ask-say').textContent)); equal(await p.inputValue('.new-supports'), 'Not lost', 'still there'); await p.unrouteAll({ behavior: 'wait' }); await p.fill('.new-supports', ''); await open('ms-b'); equal(await p.locator('.asking.empty').count(), 1, 'its own');
  });
  await check('it is found from the page you write on', async () => {
    await p.evaluate(() => { location.hash = '#studio'; }); await p.click('.studio-foot >> text=Questions'); await p.waitForSelector('.asking'); equal(await p.evaluate(() => location.hash.split('/')[0]), '#questions', 'from the foot'); await p.keyboard.press('Escape'); await p.waitForSelector('.studio-foot'); await p.keyboard.press('Control+k'); await p.keyboard.type('questions'); await p.locator('[role=option]:has-text("Questions")').first().click(); await p.waitForSelector('.asking');
  });
  await check('no errors on the page', () => equal(errors, [], 'errors'));
} finally { await browser.close(); await server.stop(false); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
