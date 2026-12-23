#!/usr/bin/env node
// Your archive in your own agents, from end to end: allowed in Settings, connected with one press, asked from the
// agent's own window, and taken back with one press. The three programs are stand-ins (tests/fixtures/agent-programs.mjs);
// the server, the launcher and the archive's own MCP server are the real ones.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setExclusion } from '../server/memory/privacy.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { entriesOf, installAgentPrograms, openArchive } from './fixtures/agent-programs.mjs';
import { authenticateContext, createSampleEpub, importEpubApi, launchBrowser, createRunner, startRealServer, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [], ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alex-walk-'))), home = path.join(root, 'home'), dir = path.join(root, 'archive');
const thesis = path.join(root, 'work', 'Thesis'), stranger = path.join(root, 'work', 'stranger');
for (const at of [home, dir, thesis, stranger]) fs.mkdirSync(at, { recursive: true });
const env = installAgentPrograms(home), launchers = env.ALEXANDRIA_MCP_LAUNCHER_DIR;
const NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
const srv = await startRealServer({ archiveDir: dir, env }), browser = await launchBrowser();
const open = []; // the agents' windows
try {
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
  const { work: shut } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Sealed Ledger', author: 'Nobody', chapters: [{ title: 'One', body: ['The surveyors hid the brass key under the benchmark.'] }] }), 'sealed.epub');
  const note = (name, words) => { const at = path.join(dir, 'memory', 'notes', name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, words); };
  note('Coast/Soundings.md', 'The surveyors measured in calm weather, I think, because the lead line drifts.\n');
  note('Diary/March.md', 'The surveyors remind me of my father.\n');
  await setFoldersAgentAccess(dir, [{ folder: 'Diary', allowAgents: false }]); await setExclusion(dir, shut.id, true, { label: shut.title });

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
  await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#settings/agents'); await page.locator('.own-agent [aria-checked=true]').first().waitFor();
  const own = id => page.locator(`.own-agent[data-agent=${id}]`), press = (id, name) => own(id).getByRole('radio', { name, exact: true }).click();
  const stands = (id, want) => waitForCondition(async () => await own(id).locator('[aria-checked=true]').textContent() === want && !await own(id).locator('.is-busy').count(), `${id} does not stand at ${want}`, 30000);

  await check('one line says what an agent could read, and all three stand at Off', async () => {
    equal(await page.locator('.own-reads').textContent(), 'When you ask them in their own windows, may they read your archive? 1 book, 1 note (1 private folder, 1 private book kept back)', 'What it could read');
    equal(await page.locator('.own-agent').evaluateAll(all => all.map(x => [x.dataset.agent, x.querySelector('[aria-checked=true]').textContent])), Object.keys(NAMES).map(id => [id, 'Off']), 'Rows');
    ok(!fs.existsSync(launchers), 'something was put on this computer before you chose');
  });

  await check('one press connects each of the three, Claude Code for one folder', async () => {
    await press('claude', 'In these projects'); await page.getByRole('textbox', { name: 'Folder for Claude Code' }).fill(thesis); await page.keyboard.press('Enter');
    await press('codex', 'Everywhere'); await press('antigravity', 'Everywhere');
    await stands('claude', 'In these projects'); await stands('codex', 'Everywhere'); await stands('antigravity', 'Everywhere');
    equal(Object.keys(entriesOf(home, 'claude').folders), [thesis], 'Where Claude Code has it'); equal(Object.keys(entriesOf(home, 'claude').user), [], 'For all folders');
    for (const id of ['codex', 'antigravity']) equal(Object.keys(entriesOf(home, id).user), ['alexandria'], `What ${id} has`);
  });

  await check('each finds the passage and your note, reads on, and is told nothing of what is private', async () => {
    for (const id of Object.keys(NAMES)) {
      const window = openArchive(home, id, thesis, env); open.push(window); await window.start();
      const found = await window.call('search_archive', { query: 'What did the surveyors do in calm weather?' });
      ok(/measuring twice across the grey channel/.test(found.text) && /the lead line drifts/.test(found.text), `${id} did not find them: ${found.text}`);
      const ref = /ref="(t-[^"]+)"/.exec(found.text)[1], read = await window.call('read_passage', { ref });
      ok(/measuring twice/.test(read.text) && /The Northern Soundings/.test(read.text), `${id} did not read it: ${read.text}`);
      const all = [found.text, read.text]; for (const [tool, args] of [['search_archive', { query: 'brass key benchmark father' }], ['list_notes', {}], ['read_passage', { ref: shut.id }], ['read_passage', { ref: 'note:Diary/March.md' }], ['list_notes', { folder: 'Diary' }]]) all.push((await window.call(tool, args)).text);
      ok(!/brass key|my father|Sealed Ledger|March/.test(all.join('\n').replace(/Search results for .*/g, '')), `${id} was told something private: ${all.join('\n')}`);
    }
  });

  await check('in another folder Claude Code has nothing of yours', async () => ok(!openArchive(home, 'claude', stranger, env), 'it has an entry there'));

  await check('one press takes it back: the entry goes, and a window that is still open is refused', async () => {
    for (const id of Object.keys(NAMES)) { await press(id, 'Off'); await stands(id, 'Off'); equal([Object.keys(entriesOf(home, id).user), Object.keys(entriesOf(home, id).folders)], [[], []], `What ${id} still has`); }
    for (const window of open) { const { text, refused } = await window.call('search_archive', { query: 'surveyors' }); ok(refused && !/calm weather/.test(text), `it still answers: ${text}`); }
    await waitForCondition(() => !fs.existsSync(launchers), 'the small program is still there');
  });

  await check('no script failed', () => equal(errors, [], 'Errors'));
} finally { for (const window of open) await window.close().catch(() => {}); await browser.close(); await srv.stop(false); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
process.exit(finish() ? 1 : 0);
