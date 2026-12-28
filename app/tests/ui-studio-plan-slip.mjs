// Chapter Plan slip above each chapter title: lossless preservation of every existing plan field
// (status, numbering, custom frontmatter, plan, scenes, lines, questions, extra sections, filename),
// keyboard folding, conflict recovery, and ax:save settling.
import fs from 'node:fs';
import path from 'node:path';
import { planToText, textToPlan, planSnippet } from '../ui/studio/plan-card.js';
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';

const FULL_OLD_PLAN = `---
status: revised
numbering: chapter-a
pov: Tomas
draft_note: keep me
---
The weighbridge holds its breath before dawn.

A second paragraph of notes stays together.

## Scenes
- Lorries line up along the quay
- The gate opens late

## Lines
> Nobody weighs the fog.
> “Stay.”
> "Keep straight quotes intact."

## Open
- Who owns the third lorry?
- Does the watchman leave early?

## Research Notes
Keep this custom section untouched.
`;

await studioSuite(({ t, check, open, here, within }) => [
  () => check('planToText and textToPlan preserve every structured field cleanly', () => {
    const sample = {
      plan: 'First paragraph.\n\nSecond paragraph.',
      scenes: ['Lorries line up along the quay', 'The gate opens late'],
      lines: ['Nobody weighs the fog.', '“Stay.”', '"Keep straight quotes intact."'],
      questions: ['Who owns the third lorry?', 'Does the watchman leave early?'],
    };
    const formatted = planToText(sample);
    equal(textToPlan(formatted), sample, 'exact round-trip of plan, scenes, lines, questions');
    ok(planSnippet(sample).startsWith('First paragraph.'), 'snippet uses first line');
    // A bare word inside a paragraph without a preceding blank line does not split prose
    const midProse = textToPlan('They waited.\nOpen the gate slowly.');
    equal(midProse.plan, 'They waited.\nOpen the gate slowly.', 'prose line kept whole');
    // Literal Markdown heading inside plan prose stays prose and is not absorbed into scenes
    const withHeading = {
      plan: 'First\n\n## Scenes\nWait for dawn.',
      scenes: ['Arrival'],
      lines: [],
      questions: [],
    };
    equal(textToPlan(planToText(withHeading)), withHeading, 'literal heading in plan prose round-trips losslessly');
  }),

  () => check('existing plan with every old field comes through whole and keeps its file on disk', async () => {
    const a = await t.archive({
      title: 'The Salt Road',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'The Weighbridge', text: 'The lorries came down before light.' },
        { n: 2, title: 'Toll', text: 'Nobody spoke at the gate.' },
      ],
    });
    const plansDir = path.join(a.dir, 'manuscripts', t.MS, 'plans');
    const origFile = path.join(plansDir, '01-old-title.md');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(origFile, FULL_OLD_PLAN, 'utf8');

    const p = await open(a, `/${t.MS}/01`);
    await here(p);
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].has-plan .ch-plan-snippet');
    ok((await p.textContent('.ch-plan-slot[data-chapter="1"] .ch-plan-snippet')).includes('weighbridge holds its breath'), 'folded snippet shown above chapter title');

    // Open with Alt+I, verify all visible sections appear, edit and fold with Escape
    await p.keyboard.press('Alt+i');
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text:focus');
    const loaded = await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text');
    ok(
      loaded.includes('The weighbridge holds its breath before dawn.') &&
      loaded.includes('Lorries line up along the quay') &&
      loaded.includes('Nobody weighs the fog.') &&
      loaded.includes('“Stay.”') &&
      loaded.includes('"Keep straight quotes intact."') &&
      loaded.includes('Who owns the third lorry?'),
      'all existing sections appear in the Plan slip: ' + loaded
    );

    // Edit prose and add a scene and an open question, then fold with Escape
    const edited = loaded
      .replace('before dawn.', 'before first light.')
      .replace('- The gate opens late', '- The gate opens late\n- Steam rises from the scales')
      .replace('- Does the watchman leave early?', '- Does the watchman leave early?\n- Where is the ledger?');
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', edited);
    await p.keyboard.press('Escape');
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"]:not(.is-open)');
    ok(await p.evaluate(() => !!document.activeElement?.closest('.cm-content')), 'Escape returns focus to draft');

    // Wait for save and verify the original file on disk kept EVERY old field + new edits
    await within(() => fs.readFileSync(origFile, 'utf8').includes('before first light.'), 'saved to original plan file');
    const files = fs.readdirSync(plansDir).filter((f) => f.endsWith('.md'));
    equal(files, ['01-old-title.md'], 'existing plan filename kept without creating a second file');
    const disk = fs.readFileSync(origFile, 'utf8');
    for (const mustKeep of [
      'status: revised',
      'numbering: chapter-a',
      'pov: Tomas',
      'draft_note: keep me',
      'before first light.',
      'A second paragraph of notes stays together.',
      '- Steam rises from the scales',
      '> Nobody weighs the fog.',
      '> “Stay.”',
      '> "Keep straight quotes intact."',
      '- Where is the ledger?',
      '## Research Notes',
      'Keep this custom section untouched.',
    ]) {
      ok(disk.includes(mustKeep), `disk plan preserved "${mustKeep}":\n${disk}`);
    }

    // Only the page (Alt+P) hides folded Plan slip, but Alt+I reveals & focuses it cleanly without typing into draft
    await p.keyboard.press('Alt+p');
    await p.waitForSelector('.desk-host.only');
    ok(await p.locator('.ch-plan-slot[data-chapter="1"]').isHidden(), 'folded Plan slip hidden in Only the page');
    const docBeforeOnly = await p.evaluate(() => AX.state.page.view.state.doc.toString());
    await p.keyboard.press('Alt+i');
    await p.waitForFunction(() => document.activeElement?.matches('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text'));
    ok(await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-text').isVisible(), 'Alt+I reveals Plan slip inside Only the page');
    await p.keyboard.type('\n- Only-page note');
    equal(await p.evaluate(() => AX.state.page.view.state.doc.toString()), docBeforeOnly, 'typing after Alt+I in Only the page leaves manuscript untouched');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"]:not(.is-open)', { state: 'attached' });
    ok(await p.locator('.ch-plan-slot[data-chapter="1"]').isHidden(), 'Escape hides folded Plan slip again inside Only the page');
    ok(await p.locator('.desk-host.only').count() === 1, 'Escape folds Plan slip while keeping Only the page active');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-host:not(.only)');
    await p.close();
  }),

  () => check('editing prose next to a literal Markdown heading in plan text keeps the heading in prose on disk', async () => {
    const a = await t.archive({
      title: 'Literal Heading',
      kind: 'novel',
      chapters: [{ n: 1, title: 'Harbour', text: 'Waves against stone.' }],
    });
    const plansDir = path.join(a.dir, 'manuscripts', t.MS, 'plans');
    const file = path.join(plansDir, '01-harbour.md');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(file, 'First\n\n\\## Scenes\nWait for dawn.\n\n## Scenes\n- Arrival\n', 'utf8');

    const p = await open(a, `/${t.MS}/01`);
    await here(p);
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].has-plan');
    await p.keyboard.press('Alt+i');
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text:focus');
    const before = await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text');
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', before.replace('First', 'Next'));
    await p.keyboard.press('Escape');
    await within(() => fs.readFileSync(file, 'utf8').includes('Next'), 'edited prose saved');
    const res = await a.api('GET', `/api/manuscripts/${t.MS}/plans`);
    equal(res.plans['01'].plan, 'Next\n\n## Scenes\nWait for dawn.', 'literal heading stayed inside plan prose');
    equal(res.plans['01'].scenes, ['Arrival'], 'scenes list stayed untouched');
    await p.close();
  }),

  () => check('external edit surfaces conflict bar with Use other and Keep mine, and ax:save settles unsaved edits', async () => {
    const a = await t.archive({
      title: 'The Salt Road',
      kind: 'novel',
      chapters: [{ n: 1, title: 'The Weighbridge', text: 'First words.' }],
    });
    const plansDir = path.join(a.dir, 'manuscripts', t.MS, 'plans');
    const file = path.join(plansDir, '01-the-weighbridge.md');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(file, '---\nstatus: planned\ncustom: yes\n---\nInitial plan.\n', 'utf8');

    const p = await open(a, `/${t.MS}/01`);
    await here(p);
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].has-plan');
    await p.click('.ch-plan-slot[data-chapter="1"] .ch-plan-tab');
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text:focus');

    // Change the file on disk behind the open slip, then type and blur -> 409 conflict bar
    fs.writeFileSync(file, '---\nstatus: planned\ncustom: yes\n---\nChanged on disk.\n', 'utf8');
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', 'My local edit.');
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-text').blur();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict:not([hidden])');

    // Use other adopts the disk version and keeps focus in the Plan slip
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict button', { hasText: 'Use other' }).click();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict', { state: 'hidden' });
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text:focus');
    equal(await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'), 'Changed on disk.', 'Use other adopted disk text');

    // Trigger another conflict, leave to Library and return -> local draft is preserved in the newly mounted textarea
    fs.writeFileSync(file, '---\nstatus: planned\ncustom: yes\n---\nChanged again on disk.\n', 'utf8');
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', 'Keep my version.');
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-text').blur();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict:not([hidden])');
    await p.evaluate(() => { location.hash = '#library'; });
    await p.waitForSelector('.page.library');
    await p.evaluate((id) => { location.hash = `#studio/${id}/01`; }, t.MS);
    await here(p);
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-conflict:not([hidden])');
    equal(await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'), 'Keep my version.', 'returning to unresolved conflict preserves local draft');
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', 'Keep my version. Plus return edit.');
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict button', { hasText: 'Keep mine' }).click();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict', { state: 'hidden' });
    await within(() => fs.readFileSync(file, 'utf8').includes('Keep my version. Plus return edit.'), 'Keep mine saved local text after return');
    ok(fs.readFileSync(file, 'utf8').includes('status: planned') && fs.readFileSync(file, 'utf8').includes('custom: yes'), 'Keep mine kept frontmatter');

    // ax:save settles a freshly typed debounced plan edit
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', 'Settled before close.');
    const saved = await p.evaluate(async () => {
      document.documentElement.dataset.saved = '';
      dispatchEvent(new Event('ax:save'));
      for (let i = 0; i < 100; i++) {
        if (document.documentElement.dataset.saved === 'yes' || document.documentElement.dataset.saved === 'error') {
          return document.documentElement.dataset.saved;
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      return document.documentElement.dataset.saved;
    });
    equal(saved, 'yes', 'ax:save settled unsaved plan edit');
    ok(fs.readFileSync(file, 'utf8').includes('Settled before close.'), 'settled plan written to disk');

    // Splitting a new chapter with Ctrl+Enter after load saves its plan cleanly on ax:save
    await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); });
    await p.keyboard.press('Control+Enter');
    await p.waitForSelector('.ch-plan-slot[data-chapter="2"]');
    await p.click('.ch-plan-slot[data-chapter="2"] .ch-plan-tab');
    await p.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-text');
    await p.fill('.ch-plan-slot[data-chapter="2"] .ch-plan-text', 'Plan for the freshly split chapter.');
    await p.keyboard.press('Escape');
    const savedNew = await p.evaluate(async () => {
      document.documentElement.dataset.saved = '';
      dispatchEvent(new Event('ax:save'));
      for (let i = 0; i < 100; i++) {
        if (document.documentElement.dataset.saved === 'yes' || document.documentElement.dataset.saved === 'error') {
          return document.documentElement.dataset.saved;
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      return document.documentElement.dataset.saved;
    });
    equal(savedNew, 'yes', 'ax:save succeeds for newly split chapter plan');
    ok(fs.readdirSync(plansDir).some((f) => f.startsWith('02-') && fs.readFileSync(path.join(plansDir, f), 'utf8').includes('freshly split chapter')), 'new chapter plan written to disk');
    await p.close();
  }),

  () => check('Alt+I from deep in a long chapter scrolls the Plan slip into view and focuses it instead of typing into the draft', async () => {
    const body = Array.from({ length: 90 }, (_, i) => `Paragraph ${i + 1} continues across the cold causeway until the ferry lamps appear.`).join('\n\n');
    const a = await t.archive({ title: 'Long Chapter', kind: 'novel', chapters: [{ n: 1, title: 'Causeway', text: body }] });
    const p = await open(a, `/${t.MS}/01`);
    await here(p);
    await p.evaluate(() => {
      const v = AX.state.page.view;
      v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true });
      v.focus();
    });
    await p.waitForFunction(() => AX.state.page.view.scrollDOM.scrollTop > 1000);
    const docBefore = await p.evaluate(() => AX.state.page.view.state.doc.toString());
    await p.keyboard.press('Alt+i');
    await p.waitForFunction(() => document.activeElement?.matches('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text'));
    await p.keyboard.type('From the bottom of a long chapter.');
    equal(await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'), 'From the bottom of a long chapter.', 'typed text went into Plan slip');
    equal(await p.evaluate(() => AX.state.page.view.state.doc.toString()), docBefore, 'manuscript prose untouched');
    await p.close();
  }),
]);
