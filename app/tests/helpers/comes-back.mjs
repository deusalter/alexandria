// Going from place to place all day does not make the app grow. All places are gone round again and again, and what the
// window then holds (elements, listeners, pages, memory) is counted after what nobody needs is thrown away. The first rounds may
// fill what is kept on purpose; after that a round leaves nothing behind. If it does, each place is tried by itself, to name it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchBrowser, createRunner, startRealServer, ALL_THEMES } from '../ui-harness.mjs';
import { makeArchive, openWatched } from './still.mjs';

const runner = createRunner(), WARM = 8, EACH = 3; // rounds before the first count, and between the counts: the browser itself goes on preparing scripts for some eight
const MAY = { nodes: 8, listeners: 0.9, documents: 0.3, kB: 100 }; // left behind by one round, both times it is measured
const drawn = { rest: 120, moving: true };
let srv = null, browser = null, dir = null;

/** Goes round again and again; what each round leaves behind, twice, and what of it is too much. */
async function leaves(app, name, round, warm = WARM, rounds = EACH, may = MAY) {
  const at = [], count = async () => { await app.quiet(name); at.push(await app.held()); }; // all is drawn that was to come, so that the same is counted each time
  for (let n = 0; n < warm + 2 * rounds; n++) {
    if (n >= warm && (n - warm) % rounds === 0) await count();
    await round(n);
    await app.go('#library'); await app.quiet('Library', drawn);
  }
  await count();
  const each = Object.fromEntries(Object.keys(may).map((k) => [k, [1, 2].map((r) => Math.round(((at[r][k] - at[r - 1][k]) / rounds) * 10) / 10)]));
  console.log(`  ${name}: a round leaves ${Object.entries(each).map(([k, v]) => `${v.join(' and ')} ${k}`).join(', ')} (of ${at[2].nodes} nodes, ${at[2].listeners} listeners, ${at[2].documents} documents, ${at[2].kB} kB)`);
  return Object.keys(may).filter((k) => Math.min(...each[k]) > may[k]).map((k) => `${each[k].join(' and ')} ${k}`).join(', ');
}

/** The places one after another, and then, if something is left behind, which of them it is. */
async function comesBack(app, name, places, warm, may) {
  const visit = async ([place, how], n) => { if (typeof how === 'string') await app.go(how); else await how(app, n); await app.quiet(place, drawn); };
  if (!(await leaves(app, name, async (n) => { for (const p of places) await visit(p, n); }, warm, EACH, may))) return;
  const by = [];
  for (const p of places) { const left = await leaves(app, p[0], (n) => visit(p, n), 2, EACH, may).catch((e) => `not tried: ${e.message.split('\n')[0]}`); if (left) by.push(`${p[0]} (${left})`); }
  assert.fail(`every round leaves something behind: ${by.join('; ') || 'no place by itself, only all together'}`);
}

/** Goes round the places of these lanes; 'Searches' is the one that only searches. */
export async function comesBackIn(...names) {
  try {
    dir = await makeArchive();
    srv = await startRealServer({ archiveDir: dir });
    browser = await launchBrowser();
    const all = (folder, start) => fs.readdirSync(`${dir}/${folder}`).filter((f) => f.startsWith(start)).sort();
    const works = all('books', 'w-'), ms = all('manuscripts', 'ms-')[0];

    const lanes = {
      'Books and Settings': [['A book’s details', `#library/${works[0]}/details`], ['The classics', '#library/classics'], ['Reader', (app, n) => app.go(`#reader/${works[n % 3]}`)], ['Settings', '#settings'], ['Settings, archive', '#settings/archive'], ['Settings, keys', '#settings/keys']],
      'Writing': [['Studio', `#studio/${ms}`], ['Export', `#export/${ms}`], ['Questions', `#questions/${ms}`], ['Sources', '#sources'], ['Your draft', '#bring-in'], ['Earlier days', '#days'], ['Discoveries', '#discovery']],
      'Notes, Ask and Search': [['Notes', '#human-memory'], ['A folder', '#human-memory/f/Harbours'], ['A note', '#human-memory/n/Harbours/Tides.md'], ['Templates', '#human-memory/templates'], ['The morning page', '#morning'],
        ['Ask', async ({ page }) => { await page.keyboard.press('@'); await page.locator('.dlg').first().waitFor(); await page.keyboard.press('Escape'); }],
        ['Search', async (app) => { await app.page.keyboard.press('/'); await app.page.waitForFunction(() => document.activeElement?.matches('input')); await app.page.keyboard.type('sea'); await app.quiet('Search', drawn); await app.page.keyboard.press('Escape'); await app.page.keyboard.press('Escape'); }]],
      'The Graph and every theme': [
        ['Graph', async ({ go, page }) => { await go('#graph'); await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 60000 }); }],
        ['Themes', async (app) => { await app.go('#library'); for (const id of [...ALL_THEMES.slice(1), 'mordant']) { await app.page.evaluate(async (t) => { const { setTheme } = await import('/ui/js/themes.js'); setTheme(t); }, id); await app.quiet(id, { ...drawn, rest: 60 }); } }]],
    };
    const searched = names.includes('Searches') && runner.check('what you searched for all day does not pile up', async () => {
      const get = async (url) => (await fetch(srv.baseUrl + url, { headers: srv.headers })).json();
      let first; // a new archive is still being read at the start: its first book is there before its chapters are
      for (const end = Date.now() + 30000; !(first = (await get('/api/corpus.json')).works[0]?.anchorTexts?.[0]) && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
      assert.ok(first, 'the first book never had a chapter');
      const words = [], ROUNDS = 5; // before the first count: until then the browser itself goes on preparing scripts
      for (const work of works) if (words.length < (ROUNDS + 2) * 40) for (const w of JSON.stringify((await get('/api/works/' + work + '/texts?include=blocks')).texts).toLowerCase().match(/[a-z]{4,}/g)) if (!words.includes(w) && words.length < (ROUNDS + 2) * 40) words.push(w);
      assert.equal(words.length, (ROUNDS + 2) * 40, `${words.length} words to search for`);
      const app = await openWatched(browser, srv, { named: false });
      // Each is waited for: the page asks a moment after you type, and one typed over before that is never asked.
      const search = async (word) => {
        await app.page.evaluate((w) => { const f = document.activeElement; f.value = w; f.dispatchEvent(new Event('input', { bubbles: true })); }, word);
        await app.page.waitForFunction(() => document.getElementById('hits').getAttribute('aria-busy') === 'false');
        await app.quiet('Search', { rest: 40, moving: true });
      };
      const left = await leaves(app, 'Forty searches', async (n) => {
        await app.page.keyboard.press('/');
        await app.page.waitForFunction(() => document.activeElement?.matches('input'));
        for (const word of words.slice(n * 40, n * 40 + 40)) await search(word);
        // What the last forty found is kept on purpose, a few hundred kB, and some words find twice as much as others. So
        // before each count the same forty are searched for, and what is kept is the same each time.
        if (n > 1) for (const word of [...words.slice(0, 39), 'the']) await search(word);
        await app.quiet('Search');
        await app.page.keyboard.press('Escape'); await app.page.keyboard.press('Escape');
      }, ROUNDS, 1);
      assert.equal(left, '', 'forty more searches leave');
      await app.context.close();
    });
    await Promise.all(Object.entries(lanes).filter(([name]) => names.includes(name)).map(async ([name, places]) => {
      const app = await openWatched(browser, srv, { named: false });
      await runner.check(`${name}: nothing is left behind`, () => comesBack(app, name, places, ...(name.startsWith('The Graph') ? [3, { ...MAY, kB: 200 }] : [WARM]))); // its rounds are long, eleven themes and a graph: fewer of them, and more memory that wavers
      await runner.check(`${name}: no errors`, async () => assert.deepEqual(app.errors, []));
      await app.context.close();
    }));
    await searched;
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop(false);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }

  process.exit(runner.finish() ? 1 : 0);
}
