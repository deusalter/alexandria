#!/usr/bin/env node
// UI test: Front-matter properties are edited one value at a time inline in their row,
// preserving all other lines and comments, and never dumping the raw YAML block unless asked for.
import fs from 'node:fs';
import path from 'node:path';
import { readFrontProp, writeFrontProp } from '../ui/js/mind/front-edit.js';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  await runner.check('complex properties stay intact and list punctuation survives an edit', async () => {
    for (const raw of [' |\n  one\n  two', ' one\n  two', ' [a,\n  b]', '\n  - name: Ada\n    role: lead', '\n  - a\n  # keep\n  - b', ' draft # keep']) {
      const front = '---\nkey:' + raw + '\n---';
      must(!readFrontProp(front, 'key') && writeFrontProp(front, 'key', 'new') === front, raw);
    }
    const names = "---\nnames:\n  - O'Neil\n  - D'Arcy\n  - \"Smith, John\"\n  - Jo\n---";
    const value = readFrontProp(names, 'names').value;
    must(readFrontProp(writeFrontProp(names, 'names', value + 'e'), 'names').value === "O'Neil, D'Arcy, \"Smith, John\", Joe", value);
    // The items of a list need not be set in: they belong to the name above them.
    const people = '---\npeople:\n- name: Ada\n  role: lead\nstatus: draft\n---';
    must(!readFrontProp(people, 'people') && writeFrontProp(people, 'people', 'Bo') === people, 'a list of people is opened as text');
    must(writeFrontProp(people, 'status', 'done') === people.replace('draft', 'done'), 'the name below the list');
    const flat = '---\nplaces:\n- Quay\n- Mill\nstatus: draft\n---';
    must(writeFrontProp(flat, 'places', 'Quay, Mill, Weir') === flat.replace('- Mill', '- Mill\n- Weir'), 'a plain list that is not set in');
    // What YAML would read as a remark or a sign is written in quotes, and can be changed again.
    for (const said of ['#urgent', '? why', '#']) {
      const front = writeFrontProp('---\nstatus: draft\n---', 'status', said);
      must(front === `---\nstatus: "${said}"\n---` && readFrontProp(front, 'status').value === said, front);
    }
  });
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const notePath = path.join(root, 'Characters', 'Clara.md');
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  const INITIAL = [
    '---',
    '# character card',
    'role: Lens Grinder',
    'status: draft',
    'age: 34',
    'tags: [character, principal]',
    'first_appearance: "[[Chapter 01]]"',
    '---',
    '',
    '# Clara',
    '',
    'Grinds crown-glass prisms.',
    '',
  ].join('\n');
  fs.writeFileSync(notePath, INITIAL);
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  const readNote = () => fs.readFileSync(notePath, 'utf8');

  await runner.check('clicking a property edits only that value inline without opening raw YAML', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Characters/Clara.md`);
    await page.waitForSelector('.md-prop[data-prop-key="status"]');

    // Clicking the status property opens inline input in that row — never .md-edit.is-front
    await page.locator('.md-prop[data-prop-key="status"] .md-prop-val').click();
    await page.waitForSelector('.md-prop[data-prop-key="status"] input.md-prop-edit:focus');
    must((await page.locator('.md-edit.is-front').count()) === 0, 'opened raw YAML textarea on property click');
    // Other properties stay rendered
    must((await page.locator('.md-prop[data-prop-key="role"] .md-prop-val').textContent()).trim() === 'Lens Grinder', 'other properties disappeared');

    // Escape cancels without modifying the file
    await page.keyboard.type('cancelled');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('input.md-prop-edit'));
    must((await page.locator('.md-prop[data-prop-key="status"] .md-prop-val').textContent()).trim() === 'draft', 'Escape did not revert value');
    must(readNote() === INITIAL, 'Escape modified file');

    // Edit status to active and commit with Enter
    await page.locator('.md-prop[data-prop-key="status"] .md-prop-val').click();
    await page.waitForSelector('input.md-prop-edit:focus');
    await page.keyboard.type('active');
    await waitForCondition(() => readNote().includes('status: active'), 'autosave while the field is focused');
    await page.keyboard.press('Enter');
    await waitForCondition(() => readNote().includes('status: active'), 'status update was not saved');

    const saved = readNote();
    must(saved.includes('# character card'), 'YAML comment was lost');
    must(saved.includes('role: Lens Grinder'), 'other scalar changed');
    must(saved.includes('first_appearance: "[[Chapter 01]]"'), 'link quoting changed');
    must(saved.includes('Grinds crown-glass prisms.'), 'body changed');
  });

  await runner.check('Ctrl+A and Delete in a property take only its own words', async () => {
    const before = readNote();
    await page.locator('.md-prop[data-prop-key="role"] .md-prop-val').click();
    await page.waitForSelector('.md-prop[data-prop-key="role"] input.md-prop-edit:focus');
    await page.keyboard.press('Control+a');
    must(await page.locator('.md-prop[data-prop-key="role"] input.md-prop-edit:focus').count(), 'Ctrl+A left the field');
    await page.keyboard.press('Delete');
    must(await page.locator('input.md-prop-edit').inputValue() === '', 'the field is not empty');
    await page.keyboard.type('Glazier');
    await page.keyboard.press('Enter');
    await waitForCondition(() => readNote() === before.replace('role: Lens Grinder', 'role: Glazier'), 'more than the property changed: ' + readNote());
    await page.locator('.md-prop[data-prop-key="role"] .md-prop-val').click();
    await page.waitForSelector('input.md-prop-edit:focus');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Lens Grinder');
    await page.keyboard.press('Enter');
    await waitForCondition(() => readNote() === before, 'the property did not come back: ' + readNote());
  });

  await runner.check('Tab advances to the next property and editing tags keeps inline list syntax', async () => {
    await page.locator('.md-prop[data-prop-key="age"] .md-prop-val').click();
    await page.waitForSelector('input.md-prop-edit:focus');
    await page.keyboard.type('35');
    await page.keyboard.press('Tab');
    await page.waitForSelector('.md-prop[data-prop-key="tags"] input.md-prop-edit:focus');
    await page.keyboard.type('character, principal, guild');
    await page.keyboard.press('Enter');

    await waitForCondition(() => readNote().includes('age: 35') && readNote().includes('tags: [character, principal, guild]'), 'Tab + tags update not saved: ' + readNote());
  });

  await runner.check('raw YAML block opens only when explicitly asked via Source', async () => {
    // Clicking blank area of .md-front does NOT open raw YAML
    await page.locator('.md-front').click({ position: { x: 2, y: 2 } });
    await page.waitForTimeout(100);
    must((await page.locator('.md-edit.is-front').count()) === 0, 'clicking empty area of .md-front opened raw YAML');

    // Clicking Source opens raw YAML explicitly
    await page.locator('.md-props-raw').click({ force: true });
    await page.waitForSelector('.md-edit.is-front:focus');
    await page.keyboard.press('Escape');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
