// A small novel with its notes, an app of its own, and an agent that is a stand-in in this process: for the suites about work
// asked of an agent. No program is called. Every check has its own archive.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient } from '../ui-harness.mjs';
import { setConversationRunner } from '../../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { startServer } from '../../server/index.mjs';

export const MS = 'ms-the-salt-assize', INES = '#human-memory/n/The%20Salt%20Assize/People/Ines.md';
export const ONE = 'Ines counted the baskets.\n\nNobody spoke of the assessor, and Ines did not ask.\n', TWO = 'The carts stood ready.\n\n“You are going,” said Tobit.\n\nInes could not have said why.\n\nThe horse ate a hat.\n', PAGE = 'Keeper of the tally.\n\nI do not know yet.\n';
export const within = async (what, name) => { for (let i = 0; i < 400; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 40)); } throw new Error('never: ' + name); };
/** An answer that waits until you let it go. */
export const held = () => { let let_; const gate = new Promise((r) => { let_ = r; }); return { wait: () => gate, go: let_ }; };
/** Which step of shared work a call is for. */
export const stepOf = ({ prompt }) => (prompt.includes(' share <') ? 'divides' : prompt.includes(' doubt <') ? 'questions' : prompt.includes(' keep <') ? 'answers' : 'works');
export const change = (where, words, instead, why = '') => [`change ${typeof where === 'number' ? `${MS}/0${where}` : 'note:' + where}`, 'words', words, 'instead', instead, 'why', why];

/** start(p, base): what is opened, and when it is there. */
export async function stage(name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), name)), browser = await launchBrowser(), runner = createRunner(), servers = [], errors = [], agents = new Map();
  setConversationRunner(async (call) => { const said = agents.get(path.resolve(call.archiveDir)); said.seen.push(call); await Promise.race([said.wait?.(call), new Promise((ok) => call.signal?.addEventListener('abort', ok))]); if (call.signal?.aborted) throw new Error('Stopped.'); const sign = /@@[0-9a-f]+/.exec(call.prompt)?.[0]; return (typeof said.answer === 'function' ? await said.answer(call) : said.answer).map((x) => (/^(?:change |propose |page |gone |share |doubt |from |keep |drop |anew |saw |against |words$|instead$|why$|story$|say$|end$)/.test(x) ? `${sign} ${x}` : x)).join('\n'); });
  async function open({ answer, at = '#studio/' + MS + '/02', ready, w = 1280, texts = [ONE, TWO], page = PAGE, more = {}, wait = null }) {
    const dir = fs.mkdtempSync(path.join(root, 'a-')), ms = path.join(dir, 'manuscripts', MS), notes = path.join(dir, 'memory', 'notes', 'The Salt Assize'); await ensureArchiveLayout(dir); for (const d of [ms, path.join(notes, 'People'), path.join(dir, 'memory', 'notes', 'Diary')]) fs.mkdirSync(d, { recursive: true });
    texts.forEach((t, i) => fs.writeFileSync(path.join(ms, `0${i + 1}-c.md`), t)); fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Assize', kind: 'novel', chapters: texts.map((_, i) => ({ id: `${MS}/0${i + 1}`, n: i + 1, title: ['The Tally', 'Tobit', 'Sleep'][i], file: `0${i + 1}-c.md` })) })); fs.writeFileSync(path.join(notes, 'People', 'Ines.md'), page); fs.writeFileSync(path.join(notes, '..', 'Diary', 'Today.md'), 'Rain.\n'); for (const [f, t] of Object.entries(more)) fs.writeFileSync(path.join(notes, f), t);
    const said = { answer, wait, seen: [] }; agents.set(path.resolve(dir), said); const srv = await startServer({ archiveDir: dir, port: 0 }); servers.push(srv); const base = `http://${srv.host}:${srv.port}`, c = await browser.newContext({ viewport: { width: w, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, { ...srv, baseUrl: base, headers: { 'X-Alexandria-Token': srv.token } });
    const p = await c.newPage(); p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message)); await p.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex'].map((id) => ({ id, installed: true })) }));
    const go = async (again) => { await (again ? p.reload() : p.goto(`${base}/ui/index.html?theme=mordant&nohint${at}`, { timeout: 45000 })); await ready(p); await p.evaluate(() => document.fonts.ready); }; await go();
    const a = { p, go, said, dir, text: (n) => { for (let i = 0; ; i++) try { return fs.readFileSync(path.join(ms, fs.readdirSync(ms).find((f) => f.startsWith('0' + n))), 'utf8'); } catch (e) { if (i > 4) throw e; } }, note: (f) => path.join(notes, f), ines: () => fs.readFileSync(path.join(notes, 'People', 'Ines.md'), 'utf8'), record: (n = 1) => JSON.parse(fs.readFileSync(path.join(ms, 'asked', `a-000${n}.json`), 'utf8')) };
    a.ask = async (words) => {
      await p.keyboard.press('Alt+k');
      await p.waitForSelector('.thr-with button');
      await p.fill('.thr-ask', words);
      const work = p.locator('.thr-asking .thr-go:not(.thr-answer)');
      if (await work.evaluate((b) => b.classList.contains('thr-primary'))) await p.press('.thr-ask', 'Enter');
      else await work.click();
    }; return a;
  }
  /** Two side by side; numbers after the name of the suite run only those. */
  async function run(checks) {
    const only = process.argv.slice(2).map(Number), some = only.length ? checks.filter((_, i) => only.includes(i)) : checks; await Promise.all([0, 1].map(async (k) => { for (const c of some.filter((_, i) => i % 2 === k)) await c(); }));
    if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | ')); await browser.close(); for (const s of servers) await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); process.exit(runner.finish() || errors.length ? 1 : 0);
  }
  return { open, run, check: runner.check };
}
