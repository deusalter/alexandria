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
      lines: ['Nobody weighs the fog.', '"Keep straight quotes intact."'],
      questions: ['Who owns the third lorry?', 'Does the watchman leave early?'],
    };
    const formatted = planToText(sample);
    equal(textToPlan(formatted), sample, 'exact round-trip of plan, scenes, lines, questions');
    ok(planSnippet(sample).startsWith('First paragraph.'), 'snippet uses first line');
    // A bare word inside a paragraph without a preceding blank line does not split prose
    const midProse = textToPlan('They waited.\nOpen the gate slowly.');
    equal(midProse.plan, 'They waited.\nOpen the gate slowly.', 'prose line kept whole');
    equal(midProse.questions, [], 'no spurious questions');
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
      '> "Keep straight quotes intact."',
      '- Where is the ledger?',
      '## Research Notes',
      'Keep this custom section untouched.',
    ]) {
      ok(disk.includes(mustKeep), `disk plan preserved "${mustKeep}":\n${disk}`);
    }

    // Only the page (Alt+P) hides the Plan slip cleanly
    await p.keyboard.press('Alt+p');
    await p.waitForSelector('.desk-host.only');
    ok(await p.locator('.ch-plan-slot[data-chapter="1"]').isHidden(), 'Plan slip hidden in Only the page');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.desk-host:not(.only)');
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
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text');

    // Change the file on disk behind the open slip, then type and blur -> 409 conflict bar
    fs.writeFileSync(file, '---\nstatus: planned\ncustom: yes\n---\nChanged on disk.\n', 'utf8');
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', 'My local edit.');
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-text').blur();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict:not([hidden])');

    // Use other adopts the disk version
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict button', { hasText: 'Use other' }).click();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict', { state: 'hidden' });
    equal(await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'), 'Changed on disk.', 'Use other adopted disk text');

    // Trigger another conflict and resolve with Keep mine
    fs.writeFileSync(file, '---\nstatus: planned\ncustom: yes\n---\nChanged again on disk.\n', 'utf8');
    await p.fill('.ch-plan-slot[data-chapter="1"] .ch-plan-text', 'Keep my version.');
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-text').blur();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict:not([hidden])');
    await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict button', { hasText: 'Keep mine' }).click();
    await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-conflict', { state: 'hidden' });
    await within(() => fs.readFileSync(file, 'utf8').includes('Keep my version.'), 'Keep mine saved local text');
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
    await p.close();
  }),
]);
