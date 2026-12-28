#!/usr/bin/env node
// Settings, Agents: the archive in an agent's own window. The outside is stood in for here: no agent's settings are touched.
import { authenticateContext, launchBrowser, createRunner, startRealServer, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [], ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const srv = await startRealServer(), browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(10000); page.on('pageerror', e => errors.push(e.message));

  // The other side: one entry for each agent, changed only by /connect and /disconnect.
  let agents, asked, hold, fail, available, warnings, installed;
  const fresh = () => { agents = ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: id !== 'antigravity', version: '2.1.4', connected: false, leftBehind: false, problem: null, scope: null, projects: [] })); asked = []; hold = fail = null; available = true; warnings = []; installed = ['claude', 'codex']; };
  const status = () => ({ enabled: agents.some(a => a.connected), available, launcher: '', readable: { summary: '3 books, 2 notes (1 private folder kept back)' }, agents: agents.map(a => ({ ...a, installed: installed.includes(a.id) })), warnings });
  await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: installed.includes(id), version: '2.1.4', ...(id === 'claude' ? { today: { label: '10 questions, 1 of them large' } } : {}) })) }));
  await page.route('**/api/mcp/external**', async r => {
    const way = r.request().url().split('/external')[1].slice(1), said = r.request().postDataJSON();
    if (r.request().method() !== 'GET') {
      asked.push([r.request().method(), way, said]); if (hold) await hold.wait;
      const a = agents.find(x => x.id === said.agent);
      if (fail) { if (fail.off) Object.assign(a, { connected: false, scope: null, projects: [] }); return r.fulfill({ status: fail.status, json: { error: fail.error } }); }
      Object.assign(a, way === 'connect' ? { connected: true, scope: said.scope, projects: said.projects } : { connected: false, scope: null, projects: [] });
    }
    return r.fulfill({ json: status() });
  });
  const start = async (more = '') => { await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint' + more + '#settings/agents'); await page.waitForFunction(() => document.querySelector('.own-reads span')?.textContent && document.querySelector('.own-agent [aria-checked=true]')); };
  const own = id => page.locator(`.own-agent[data-agent=${id}]`), radio = (id, name) => own(id).getByRole('radio', { name, exact: true });
  const at = (id, want) => waitForCondition(async () => await own(id).locator('[aria-checked=true]').textContent() === want && !await own(id).locator('.is-busy').count(), `${id} does not stand at ${want}`);
  const folders = id => own(id).locator('.own-under .see-name').allTextContents();
  const holding = () => { hold = {}; hold.wait = new Promise(done => { hold.go = () => { hold = null; done(); }; }); };

  await check('it is off until you say so, it says what would be read, and only agents that are here can be chosen', async () => {
    fresh(); await start();
    equal(await page.locator('.set-agent').evaluateAll(all => all.map(x => [x.querySelector('.set-name').textContent, x.querySelector('.set-soft').textContent, x.querySelector('[aria-checked=true]')?.textContent ?? null])), [['Claude Code', '10 questions today, 1 of them large · 2.1.4', 'Off'], ['Codex', '2.1.4', 'Off'], ['Antigravity', 'Not installed', null]], 'Rows');
    equal(await page.locator('.own-line').evaluate(x => [...x.children].map(y => y.textContent)), ['Your archive', 'May they read it in their own windows? 3 books, 2 notes (1 private folder kept back)'], 'What would be read'); equal(asked, [], 'Asked for by itself');
  });

  await check('in these projects asks for a folder first, and Escape asks for nothing', async () => {
    await radio('claude', 'In these projects').click(); const field = page.getByRole('textbox', { name: 'Folder for Claude Code' });
    await waitForCondition(() => field.evaluate(x => x === document.activeElement), 'the field does not have the keyboard');
    await page.keyboard.press('Escape'); await field.waitFor({ state: 'detached' }); equal(new URL(page.url()).hash, '#settings/agents', 'Where you are');
    ok(await radio('claude', 'Off').evaluate(x => x === document.activeElement), 'the keyboard is lost'); equal(asked, [], 'Asked for');
  });

  await check('a folder that cannot be used says why and stays in the field as you wrote it', async () => {
    fail = { status: 400, error: 'There is no folder at D:\\Thesi.' };
    await radio('claude', 'In these projects').click(); await page.keyboard.type('D:\\Thesi'); await page.keyboard.press('Enter');
    await own('claude').getByRole('alert').getByText('There is no folder at').waitFor(); await at('claude', 'Off');
    const field = page.getByRole('textbox', { name: 'Folder for Claude Code' }); equal(await field.inputValue(), 'D:\\Thesi', 'In the field');
    fail = null; asked = []; await field.fill('D:\\Work\\Thesis'); await page.keyboard.press('Enter'); await at('claude', 'In these projects');
    equal(asked, [['POST', 'connect', { agent: 'claude', scope: 'projects', projects: ['D:\\Work\\Thesis'] }]], 'Asked for'); equal(await folders('claude'), ['Thesis'], 'Folders');
    ok(!await own('claude').getByRole('alert').count(), 'the old reason still stands there'); await at('codex', 'Off');
    // A window that is open already does not see the archive: said once, when it was connected, and not when you come back.
    equal(await page.locator('.own-said').allTextContents(), ['From the next window you open', ''], 'Said of the new connection');
    const saidBox = await own('claude').evaluate(el => {
      const said = el.querySelector('.own-said'), choice = el.querySelector('.choice'), soft = el.querySelector('.set-soft');
      const r = said.getBoundingClientRect(), c = choice.getBoundingClientRect(), s = soft.getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(said);
      return {
        lines: range.getClientRects().length,
        height: Math.round(r.height),
        width: Math.round(r.width),
        belowChoice: r.top >= c.bottom - 1,
        clearsSoft: r.top >= s.bottom - 1,
      };
    });
    ok(saidBox.lines === 1 && saidBox.height <= 36 && saidBox.belowChoice && saidBox.clearsSoft, 'From the next window you open sits on one line clear of the row: ' + JSON.stringify(saidBox));
  });

  await check('folders are added and removed one by one, and with the last one it is off', async () => {
    asked = []; await own('claude').getByRole('button', { name: 'Add a folder' }).click(); await page.keyboard.type('/Users/you/Letters/'); await page.keyboard.press('Enter');
    await waitForCondition(async () => (await folders('claude')).length === 2 && !await own('claude').locator('.is-busy').count(), 'the second folder is not there'); equal(await folders('claude'), ['Thesis', 'Letters'], 'Folders');
    equal(await own('claude').locator('.own-under .see-under').allTextContents(), ['D:\\Work', '/Users/you'], 'Where they are');
    await own('claude').getByRole('button', { name: 'Remove Thesis' }).click(); await waitForCondition(async () => (await folders('claude')).length === 1 && !await own('claude').locator('.is-busy').count(), 'it is still there');
    await own('claude').getByRole('button', { name: 'Remove Letters' }).click(); await at('claude', 'Off');
    equal(asked.map(([, way, x]) => [way, x.projects?.length ?? null]), [['connect', 2], ['connect', 1], ['disconnect', null]], 'Asked for'); equal(await folders('claude'), [], 'Folders');
    ok(await radio('claude', 'Off').evaluate(x => x === document.activeElement), 'the keyboard is lost');
  });

  await check('switched off, an agent finds its folders again when you switch it on', async () => {
    await radio('claude', 'In these projects').click(); await page.keyboard.type('D:\\Thesis'); await page.keyboard.press('Enter'); await at('claude', 'In these projects');
    await radio('claude', 'Off').click(); await at('claude', 'Off'); equal(await folders('claude'), [], 'Folders while it is off');
    await radio('claude', 'In these projects').click(); await at('claude', 'In these projects'); equal(await folders('claude'), ['Thesis'], 'Folders');
  });

  await check('a folder you removed stays away, and one that could not be added takes no other with it', async () => {
    const add = async path => { await own('claude').getByRole('button', { name: 'Add a folder' }).click(); await page.keyboard.type(path); await page.keyboard.press('Enter'); };
    const stand = async (word, want) => { await at('claude', word); equal(await folders('claude'), want, 'Folders'); };
    await add('D:\\Letters'); await waitForCondition(async () => (await folders('claude')).length === 2, 'the second folder is not there');
    await radio('claude', 'Off').click(); await at('claude', 'Off'); await radio('claude', 'In these projects').click(); await stand('In these projects', ['Thesis', 'Letters']);
    await own('claude').getByRole('button', { name: 'Remove Letters' }).click(); await waitForCondition(async () => (await folders('claude')).length === 1, 'it is still there');
    await radio('claude', 'Everywhere').click(); await at('claude', 'Everywhere'); await radio('claude', 'In these projects').click(); await stand('In these projects', ['Thesis']);
    // Its program refuses the second folder, and what it had went with it.
    fail = { status: 502, error: 'Claude Code did not take the archive.', off: true }; await add('D:\\Letters');
    await own('claude').getByRole('alert').waitFor(); fail = null; asked = [];
    await page.getByRole('textbox', { name: 'Folder for Claude Code' }).press('Enter'); await stand('In these projects', ['Thesis', 'Letters']);
    await own('claude').getByRole('button', { name: 'Remove Letters' }).click(); await waitForCondition(async () => (await folders('claude')).length === 1, 'it is still there');
    await own('claude').getByRole('button', { name: 'Remove Thesis' }).click(); await at('claude', 'Off');
    await radio('claude', 'In these projects').click(); await page.keyboard.type('D:\\Thesis'); await page.keyboard.press('Enter'); await stand('In these projects', ['Thesis']);
  });

  await check('the arrows only look, a press chooses, and one agent changes nothing for another', async () => {
    asked = []; await radio('codex', 'Off').focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    ok(await radio('codex', 'Everywhere').evaluate(x => x === document.activeElement), 'the arrows do not move'); equal(asked, [], 'Asked for by the arrows');
    await page.keyboard.press('Enter'); await at('codex', 'Everywhere'); equal(asked, [['POST', 'connect', { agent: 'codex', scope: 'all', projects: [] }]], 'Asked for'); await at('claude', 'In these projects');
  });

  await check('it says that it is connecting, takes no second press, and goes on when you leave the page', async () => {
    fresh(); await start(); holding(); await radio('codex', 'Everywhere').click(); await own('codex').getByText('Connecting…').waitFor();
    await radio('codex', 'Off').click({ force: true }); equal(asked.length, 1, 'Asked for');
    await page.evaluate(() => { location.hash = '#settings/keys'; }); await page.locator('.own-agent').first().waitFor({ state: 'detached' });
    await page.evaluate(() => { location.hash = '#settings/agents'; }); await own('codex').getByText('Connecting…').waitFor();
    hold.go(); await at('codex', 'Everywhere'); ok(!await own('codex').getByText('Connecting…').count(), 'it still says so');
  });

  await check('what fails while you are somewhere else is said when you come back, once', async () => {
    fresh(); await start(); holding(); await radio('codex', 'Everywhere').click(); await own('codex').getByText('Connecting…').waitFor();
    const leave = async () => { await page.evaluate(() => { location.hash = '#settings/keys'; }); await page.locator('.own-agent').first().waitFor({ state: 'detached' }); };
    // Also when you looked in once while it was still under way.
    await leave(); await page.evaluate(() => { location.hash = '#settings/agents'; }); await own('codex').getByText('Connecting…').waitFor(); await leave();
    fail = { status: 502, error: 'Codex did not take the archive.' }; const over = page.waitForResponse('**/external/connect'); hold.go(); await over; fail = null;
    const back = async () => { await page.evaluate(() => { location.hash = '#settings/agents'; }); await at('codex', 'Off'); };
    await back(); await own('codex').getByRole('alert').getByText('did not take the archive').waitFor(); await own('codex').getByRole('button', { name: 'Connect it yourself' }).waitFor();
    await page.evaluate(() => { location.hash = '#settings/keys'; }); await page.locator('.own-agent').first().waitFor({ state: 'detached' });
    await back(); ok(!await own('codex').getByRole('alert').count(), 'it is said again');
  });

  await check('a folder you gave up on is not asked for again when something else fails', async () => {
    fresh(); await start(); await radio('claude', 'In these projects').click(); fail = { status: 400, error: 'Project folder does not exist: D:\\Nowhere' }; await page.keyboard.type('D:\\Nowhere'); await page.keyboard.press('Enter');
    await own('claude').getByRole('alert').getByText('does not exist').waitFor(); await page.getByRole('textbox', { name: 'Folder for Claude Code' }).press('Escape');
    fail = { status: 502, error: 'Claude Code did not take the archive.' }; await radio('claude', 'Everywhere').click(); await own('claude').getByRole('alert').getByText('did not take').waitFor(); fail = null;
    ok(!await page.getByRole('textbox', { name: 'Folder for Claude Code' }).count(), 'it is asked for again');
  });

  await check('a folder that was added in another window stays when you add one here', async () => {
    fresh(); Object.assign(agents[0], { connected: true, scope: 'projects', projects: ['D:\\Thesis'] }); await start(); await at('claude', 'In these projects'); agents[0].projects = ['D:\\Thesis', 'D:\\Letters'];
    await own('claude').getByRole('button', { name: 'Add a folder' }).click(); await page.keyboard.type('D:\\Maps'); await page.keyboard.press('Enter');
    await waitForCondition(async () => (await folders('claude')).length === 3, 'one of them is gone'); equal(await folders('claude'), ['Thesis', 'Letters', 'Maps'], 'Folders');
  });

  await check('loaded again while an agent is being connected, the page shows that and what comes of it', async () => {
    fresh(); agents[1].busy = { to: 'all', projects: [] }; await start(); await own('codex').getByText('Connecting…').waitFor(); equal(await own('codex').locator('[aria-checked=true]').textContent(), 'Everywhere', 'Where it stands');
    await radio('codex', 'Off').click({ force: true }); equal(asked, [], 'Asked for meanwhile'); Object.assign(agents[1], { busy: null, connected: true, scope: 'all' }); await at('codex', 'Everywhere');
  });

  await check('connected in another window, it is switched off here with one press all the same', async () => {
    fresh(); await start(); await at('codex', 'Off'); Object.assign(agents[1], { connected: true, scope: 'all' });
    await radio('codex', 'Off').click(); await waitForCondition(() => !agents[1].connected, 'it still reads'); equal(asked, [['POST', 'disconnect', { agent: 'codex' }]], 'Asked for'); await at('codex', 'Off');
  });

  await check('an agent whose program is gone can still be switched off', async () => {
    fresh(); installed = ['claude']; Object.assign(agents[1], { connected: true, scope: 'all' }); await start(); await own('codex').getByText('Not installed').waitFor(); await at('codex', 'Everywhere');
    await radio('codex', 'Off').click(); await at('codex', 'Off'); ok(!agents[1].connected, 'it still reads');
  });

  await check('an entry that stayed behind is said, and can be tried again', async () => {
    fresh(); Object.assign(agents[1], { leftBehind: true, problem: 'Its entry is still in Codex.' }); await start(); await at('codex', 'Off');
    await own('codex').getByRole('alert').getByText('Its entry is still in Codex.').waitFor(); Object.assign(agents[1], { leftBehind: false, problem: null });
    warnings = [{ agent: 'codex', text: 'Codex may still list Alexandria for a folder that is gone.' }];
    await own('codex').getByRole('button', { name: 'Try again' }).click(); await own('codex').getByText('for a folder that is gone').waitFor(); equal(asked, [['POST', 'disconnect', { agent: 'codex' }]], 'Asked for');
    ok(!await own('codex').getByRole('alert').count(), 'the reason still stands there'); ok(!await own('claude').locator('.own-why').count(), 'the other agent says it too');
  });

  await check('in the desktop app you choose the folder from your folders', async () => {
    fresh(); await page.addInitScript(() => { if (location.search.includes('chooser')) window.alexandriaDesktop = { chooseFolder: async from => { window.__from = from; return window.__none ? null : 'D:\\Chosen'; } }; });
    await start('&chooser'); await page.evaluate(() => { window.__none = true; }); await radio('claude', 'In these projects').click(); await waitForCondition(() => page.evaluate(() => window.__from === ''), 'nobody was asked'); equal(asked, [], 'Asked for without a folder');
    await page.evaluate(() => { window.__none = false; }); await radio('claude', 'In these projects').click(); await at('claude', 'In these projects'); equal(await folders('claude'), ['Chosen'], 'Folders');
  });

  await check('where nothing can be reached from outside, or no agent is here, nothing is asked', async () => {
    for (const how of ['portable', 'none']) {
      fresh(); if (how === 'portable') available = false; else installed = [];
      await page.evaluate(() => { window.AX?.store?.set('agents.yours', null); window.AX?.store?.set('agents.seen', null); });
      const got = how === 'portable' ? page.waitForResponse('**/api/mcp/external') : page.waitForResponse('**/api/agents');
      await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#settings/agents'); await got; await page.locator('.see-none').first().waitFor();
      await page.locator('.own-line').waitFor({ state: 'hidden' });
      const shown = await page.locator('.set-agent:not([hidden])').allTextContents();
      equal(shown, how === 'portable' ? ['Claude CodeUsingAlexandria chooses10 questions today, 1 of them large · 2.1.4', 'CodexUsingAlexandria chooses2.1.4'] : ['Claude CodeNot installedGet it', 'CodexNot installedGet it', 'AntigravityNot installedGet it'], 'Agents');
    }
  });

  await check('no script failed', () => equal(errors, [], 'Errors'));
} finally { await browser.close(); await srv.stop(); }
process.exit(finish() ? 1 : 0);
