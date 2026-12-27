import fs from 'node:fs';
import path from 'node:path';
import { equal, openReader } from './helpers/reader.mjs';
import visit, { prepare, project } from './looks/file-a-note.mjs';

const t = await openReader();
await t.runner.check('a project note follows its first words and a correction follows the note', async () => {
  await prepare(t.dir);
  await t.restart();
  const page = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080 });
  await visit({ page });
  equal(await page.locator('.ns-body .sheet').evaluate(el => getComputedStyle(el).outlineStyle), 'none', 'no frame after Escape');
  await page.locator('.sheet .md-block').first().click();
  equal(await page.locator('.md-edit:focus').evaluate(el => getComputedStyle(el).outlineStyle), 'none', 'no frame while writing');
  await page.keyboard.press('Escape');
  const home = path.join(t.dir, 'memory/notes', project), read = f => fs.readFileSync(path.join(home, f, 'Iris Venn.md'), 'utf8');
  const original = read('People');
  await page.locator('.ns-folder').click();
  await page.getByRole('menuitemradio', { name: 'History', exact: true }).click();
  await page.waitForFunction(() => decodeURIComponent(location.hash).includes('/History/Iris Venn.md'));
  equal(read('History'), original, 'every word');
  equal(fs.existsSync(path.join(home, 'People/Iris Venn.md')), false, 'one file');
  const next = await page.evaluate(async folder => {
    const { api } = await import('/ui/js/archive.js');
    const r = await api('POST', '/api/notes/file', { folder, title: 'Kit', sortInto: true, content: '#character' });
    return r.note.path;
  }, project);
  equal(next, project + '/History/Kit.md', 'the next note');
});
await t.runner.check('an early autosave does not take the last word on filing', async () => {
  const page = await t.page('#human-memory/new/' + encodeURIComponent(project), { ready: 'textarea.ns-title:focus' });
  await page.keyboard.insertText('Elin');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.md-edit:focus');
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/notes/file'));
  await page.keyboard.insertText('A river in the west.');
  await saved;
  await page.keyboard.insertText(' #place');
  await page.waitForFunction(() => decodeURIComponent(location.hash).includes('/Places/Elin.md'));
  const plain = await t.page('#human-memory/new', { ready: 'textarea.ns-title:focus' });
  equal(await plain.locator('.ns-head .ns-folder').evaluate(el => getComputedStyle(el).display), 'none');
});
await t.finish();
