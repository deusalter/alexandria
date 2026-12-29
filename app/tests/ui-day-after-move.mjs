#!/usr/bin/env node
// UI test: the day after moving in from Obsidian, as a novelist meets it. A vault chosen as a folder of books is sent to
// Move in; a clipped note keeps its name; reading notes are not taken for drafts; a chapter's properties, notes to
// yourself and link brackets do not reach the book; and a link to a chapter opens the chapter.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null, browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-day-after-'));
const props = '---\ntype: chapter\npov: "[[Ilse]]"\ntags:\n  - novel\n---\n\n';
const files = {
  '.obsidian/app.json': '{}',
  '20 Writing/Draft/01 The wall.md': `${props}[[Ilse Varnham|Ilse]] stood at the wall. %% check the date %% It held. ^held-1\n\n* * *\n\nNight came.\n`,
  '20 Writing/Draft/02 Low water.md': '%% POV: Ilse %% The water went down.\n\nIt stayed low all week.\n\n%% check the tide tables %%\n',
  '20 Writing/Draft/03 The vote.md': '---\ntype: chapter\n---\nThey voted.\n',
  '20 Writing/Board.canvas': JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Begin at [[01 The wall]].', x: 0, y: 0, width: 320, height: 120 }], edges: [] }),
  '20 Writing/Outline.md': '# Outline\n\nStart with [[01 The wall]].\n',
  '20 Writing/Ilse Varnham.md': 'Keeps the sluice.\n',
  '40 Reading/Novels/A book about eels.md': '# Eels\n\nGood on eels.\n',
  '40 Reading/Novels/A book about peat.md': '# Peat\n\nDull.\n',
  'Clippings/A saved page.md': '---\nsource: https://example.com/saved-page\n---\n\nWords from a page with no heading.\n',
};
const api = async (method, url, body) => {
  const res = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  must(res.ok, `${method} ${url} ${res.status} ${text.slice(0, 200)}`);
  return res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
};

try {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true });
    fs.writeFileSync(path.join(vault, f), text);
  }
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));
  const at = (place) => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`);
  
  await runner.check('a vault chosen as a folder of books adds nothing and goes to Move in', async () => {
    await at('library');
    await page.getByRole('button', { name: 'Add from' }).click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.menu-list button', { hasText: 'A folder' }).click()]);
    await chooser.setFiles(vault);
    await page.waitForFunction(() => location.hash === '#human-memory/movein');
    must((await page.locator('#toast').innerText()).includes('Obsidian vault'), 'it is not said why');
    await page.waitForSelector('.mv-where');
    const queued = await api('GET', '/api/import');
    must(queued.items.length === 0, `something was queued: ${queued.items.length}`);
  });

  await runner.check('the Add from menu names an Obsidian vault', async () => {
    await at('library');
    await page.getByRole('button', { name: 'Add from' }).click();
    await page.locator('.menu-list button', { hasText: 'An Obsidian vault' }).click();
    await page.waitForSelector('.mv-where');
  });

  await runner.check('reading notes in a folder called Novels are not taken for a draft', async () => {
    const got = await api('POST', '/api/notes/import/obsidian/dry-run', { vaultPath: vault });
    const novels = got.folders.find((f) => f.path === '40 Reading/Novels');
    must(novels && novels.suggest === 'notes', `Novels: ${JSON.stringify(novels)}`);
  });

  let ms = '';
  await runner.check('a clipped note with no heading is a book named after its file', async () => {
    const offered = await api('POST', '/api/notes/import/obsidian/dry-run', { vaultPath: vault }); // as the screen sends them when you change nothing
    const { report } = await api('POST', '/api/notes/import/obsidian/run', { vaultPath: vault, folders: offered.folders.map((f) => ({ path: f.path, action: f.suggest })) });
    ms = report.manuscripts.find((m) => m.folder === '20 Writing/Draft')?.id;
    must(ms, `no draft: ${JSON.stringify(report.manuscripts)}`);
    const titles = report.sources.map((s) => s.title);
    must(titles.includes('A saved page') && !titles.includes('Untitled'), titles.join(', '));
    must(!report.manuscripts.some((m) => m.folder.startsWith('40 Reading')), 'reading notes became a draft');
  });

  await runner.check('the book has no properties, no notes to yourself and no link brackets, and the chapter file keeps them', async () => {
    const md = await api('POST', `/api/export/manuscript/${ms}`, { format: 'markdown' });
    must(md.includes('Ilse stood at the wall. It held.'), md.slice(0, 600));
    must(!/type: chapter|%%|check the date|tide tables|POV|\[\[|\^held/.test(md), md.slice(0, 600));
    must(md.includes('The water went down.') && md.includes('It stayed low all week.') && md.includes('They voted.'), 'words between two notes to yourself are gone: ' + md);
    const dir = path.join(srv.archiveDir, 'manuscripts', ms);
    const first = fs.readdirSync(dir).find((f) => f.startsWith('01'));
    must(fs.readFileSync(path.join(dir, first), 'utf8') === files['20 Writing/Draft/01 The wall.md'], 'the chapter file changed');
  });

  await runner.check('a link in a note to a chapter opens the chapter and makes no note', async () => {
    await at('human-memory/n/20%20Writing/Outline.md');
    await page.locator('#main a.wl', { hasText: '01 The wall' }).click();
    await page.waitForFunction((id) => location.hash.startsWith(`#studio/${id}/01`), ms);
    must(!fs.existsSync(path.join(srv.archiveDir, 'memory', 'notes', '20 Writing', '01 The wall.md')), 'an empty note was made');
  });

  await runner.check('the properties are one small line until you open them, no scene begins in them, and they are not read aloud', async () => {
    await at(`studio/${ms}/01`);
    await page.reload(); // the draft came by the route, not through this page
    await page.waitForSelector('.writing-page .ed-says');
    await page.locator('.writing-page .ed-says').click(); // open
    await page.waitForFunction(() => [...document.querySelectorAll('.writing-page .ed-props')].some((l) => !l.matches('.ed-hidden') && l.textContent === 'type: chapter'));
    const set = await page.evaluate(() => {
      const size = (sel) => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize);
      return { props: [...document.querySelectorAll('.writing-page .ed-props')].map((l) => l.textContent), small: size('.writing-page .ed-props') < size('.writing-page .ed-p') };
    });
    must(set.small && set.props[0] === '---' && set.props.includes('type: chapter'), JSON.stringify(set));
    const said = await page.evaluate(async () => {
      const { draftText } = await import('/ui/aloud/draft.js'), text = draftText({ id: 'said-here', title: '', lang: 'en', store: { get() {}, set() {} }, voice: {} }), out = [];
      text.open(AX.state.page.view);
      for (let p = { pos: 0 }; p && out.length < 40; p = await text.next(p, 1)) out.push(text.get(p)?.text);
      return out.join('\n');
    });
    must(said.includes('Night came') && !/type: chapter|^---$/m.test(said), said);
    await page.getByRole('button', { name: 'Contents' }).click();
    await page.waitForSelector('#desk-list [role=option]');
    await waitForCondition(async () => (await page.locator('#desk-list').innerText()).includes('Night came'), 'no scenes listed');
    const listed = await page.locator('#desk-list').innerText();
    must(!/type: chapter|---/.test(listed), listed);
  });

  await runner.check('a link on a canvas card to a chapter opens the chapter', async () => {
    await at('human-memory/n/20%20Writing/Board.canvas');
    await page.locator('a.wl', { hasText: '01 The wall' }).click();
    await page.waitForFunction((id) => location.hash.startsWith(`#studio/${id}/01`), ms);
  });

  await runner.check('a link from where it stands, and words straight under the properties, are read as they are meant', async () => {
    const got = await api('GET', '/api/notes/resolve?' + new URLSearchParams({ target: './Draft/01 The wall', from: '20 Writing/Outline.md' }));
    must(got.chapter?.id === `${ms}/01`, JSON.stringify(got));
    await at(`studio/${ms}/03`);
    await page.reload();
    const kind = await page.locator('.writing-page .cm-line', { hasText: 'They voted.' }).getAttribute('class');
    must(/\bed-p\b/.test(kind) && !/\bed-line\b|\bind\b/.test(kind), kind);
  });

  await runner.check('no errors on the page', async () => {
    must(errors.length === 0, errors.join('\n'));
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop().catch(() => {});
  fs.rmSync(vault, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
