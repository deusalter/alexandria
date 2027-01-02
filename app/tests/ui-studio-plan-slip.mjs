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
    const trashDir = path.join(a.dir, '.trash');
    const trashPlanFiles = fs.existsSync(trashDir)
      ? fs.readdirSync(trashDir).filter((f) => f.includes('01-the-weighbridge.md'))
      : [];
    ok(
      trashPlanFiles.some((f) => fs.readFileSync(path.join(trashDir, f), 'utf8').includes('Changed again on disk.')),
      'Keep mine kept the replaced plan version from before in .trash/'
    );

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

  () => check('typing immediately after pressing Plan or other Studio fields never leaks into the manuscript file on disk (Mordant and Legenda)', async () => {
    for (const [theme, light] of [['mordant', 'day'], ['legenda', 'night']]) {
      const ch1Original = 'The winter harbour kept its own quiet clock. Ishmael watched the fog roll across the pier.';
      const ch2Original = 'Morning bells rang along the seawall.';
      const a = await t.archive({
        title: `Immediate Focus ${theme}`,
        kind: 'novel',
        chapters: [
          { n: 1, title: 'Harbour', text: ch1Original },
          { n: 2, title: 'Seawall', text: ch2Original },
        ],
      });
      const msDir = path.join(a.dir, 'manuscripts', t.MS);
      const c = await t.context();
      const p = t.watch(await c.newPage());
      await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${t.MS}/01`, { timeout: 45000 });
      await p.waitForSelector('.writing-page .cm-content');
      await p.evaluate(() => document.fonts.ready);
      await here(p);
      await p.waitForSelector('.ch-plan-slot[data-chapter="1"] .ch-plan-tab');

      const focusEditor = async () => {
        await p.evaluate(() => {
          const v = AX.state.page.view;
          const idx = v.state.doc.toString().indexOf('quiet clock.');
          v.dispatch({ selection: { anchor: idx + 12 } });
          v.focus();
        });
        await p.waitForFunction(() => document.activeElement?.closest('.cm-content'));
      };
      const getDoc = () => p.evaluate(() => AX.state.page.view.state.doc.toString());

      // 1. Press Plan on Chapter 1 and type AT ONCE without waiting
      await focusEditor();
      const docBeforePlan = await getDoc();
      await p.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-tab').click();
      await p.keyboard.type('Opening by the winter quay.');
      equal(await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'), 'Opening by the winter quay.', `${theme}: ch1 Plan took every immediate key`);
      equal(await getDoc(), docBeforePlan, `${theme}: ch1 Plan click+type left manuscript untouched`);
      // Stay focused across the 650ms auto-save and keep typing
      await p.waitForTimeout(800);
      await p.keyboard.type(' High tide.');
      equal(await p.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'), 'Opening by the winter quay. High tide.', `${theme}: Plan stayed focused across auto-save`);
      await p.keyboard.press('Escape');

      // 2. Press Plan on Chapter 2 while caret is in Chapter 1 and type AT ONCE
      await focusEditor();
      await p.locator('.ch-plan-slot[data-chapter="2"] .ch-plan-tab').click();
      await p.keyboard.type('Low tide at six.');
      equal(await p.inputValue('.ch-plan-slot[data-chapter="2"] .ch-plan-text'), 'Low tide at six.', `${theme}: ch2 Plan took every immediate key`);
      equal(await getDoc(), docBeforePlan, `${theme}: ch2 Plan click+type left manuscript untouched`);
      await p.keyboard.press('Escape');

      // 3. Alt+I while editor holds caret and type AT ONCE
      await focusEditor();
      await p.keyboard.press('Alt+i');
      await p.keyboard.type(' Fog on the water.');
      equal(await p.inputValue('.ch-plan-slot.is-open .ch-plan-text'), 'Opening by the winter quay. High tide. Fog on the water.', `${theme}: Alt+I took every immediate key`);
      equal(await getDoc(), docBeforePlan, `${theme}: Alt+I left manuscript untouched`);
      await p.keyboard.press('Escape');

      // 4. Contents -> Notes -> New note and type AT ONCE (async Beside note mount)
      await focusEditor();
      await p.click('.desk-host .read-foot button:text-is("Contents")');
      await p.waitForSelector('.desk-panel:not([hidden])');
      await p.click('.desk-panel [role="tab"]:has-text("Notes")');
      await p.waitForSelector('.pp-notes-pane:not([hidden]) button:text-is("New note")');
      await p.click('.pp-notes-pane button:text-is("New note")');
      await p.keyboard.type('Tide Notes');
      await p.waitForSelector('.desk-beside .ns-title');
      await within(async () => (await p.inputValue('.desk-beside .ns-title')) === 'Tide Notes', `${theme}: Beside New note received immediate typed title`);
      equal(await getDoc(), docBeforePlan, `${theme}: Beside New note left manuscript untouched`);
      await p.locator('.beside-shut').click();

      // 5. Contents -> New chapter and type AT ONCE
      await focusEditor();
      await p.click('.desk-host .read-foot button:text-is("Contents")');
      await p.waitForSelector('.desk-panel:not([hidden])');
      await p.click('.desk-panel button:text-is("New chapter")');
      await p.keyboard.type('Harbour Bell');
      equal(await p.inputValue('.desk-panel .pp-name'), 'Harbour Bell', `${theme}: New chapter name took every immediate key`);
      await p.keyboard.press('Enter');
      // The page goes to the new chapter and its address with it. A menu opened while the address changes is closed again
      await p.waitForFunction(() => location.hash.endsWith('/03') && document.activeElement?.closest('.cm-content'));
      await focusEditor();
      await p.waitForFunction(() => location.hash.endsWith('/01'));

      // 6. Insert -> Margin note (comment) and type AT ONCE
      await p.click('.desk-host .read-foot button:text-is("Insert")');
      await p.waitForSelector('.menu-list button:text-is("Margin note")');
      await p.click('.menu-list button:text-is("Margin note")');
      await p.keyboard.type('Check tide tables.');
      equal(await p.locator('.margin.right .note .nt').last().textContent(), 'Check tide tables.', `${theme}: Margin note took every immediate key`);
      await p.keyboard.press('Escape');

      // 7. People -> Another thread / Name and type AT ONCE
      await focusEditor();
      await p.keyboard.press('Alt+o');
      await p.waitForSelector('.people-page:not([hidden]) .pl-new');
      const docBeforePeople = await getDoc();
      await p.locator('.people-page:not([hidden]) .pl-new').first().click();
      await p.keyboard.type('Sea fog');
      equal(await p.locator('.people-page:not([hidden]) .pl-new').first().inputValue(), 'Sea fog', `${theme}: People input took every immediate key`);
      equal(await getDoc(), docBeforePeople, `${theme}: People typing left manuscript untouched`);
      await p.keyboard.press('Escape');

      // Flush saves and inspect the actual manuscript and plan files on disk
      const settled = await p.evaluate(async () => {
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
      equal(settled, 'yes', `${theme}: ax:save settled`);

      const ch1File = fs.readdirSync(msDir).find((f) => f.startsWith('01-') && f.endsWith('.md'));
      const ch2File = fs.readdirSync(msDir).find((f) => f.startsWith('02-') && f.endsWith('.md'));
      const ch1Disk = fs.readFileSync(path.join(msDir, ch1File), 'utf8');
      const ch2Disk = fs.readFileSync(path.join(msDir, ch2File), 'utf8');
      for (const stray of ['Opening', 'winter quay', 'High tide', 'Fog on the water', 'Low tide at six', 'Tide Notes', 'Harbour Bell', 'Sea fog']) {
        ok(!ch1Disk.includes(stray), `${theme}: ch1 file on disk must not contain "${stray}":\n${ch1Disk}`);
        ok(!ch2Disk.includes(stray), `${theme}: ch2 file on disk must not contain "${stray}":\n${ch2Disk}`);
      }
      ok(ch1Disk.includes(ch1Original) || ch1Disk.includes('The winter harbour kept its own quiet clock.'), `${theme}: ch1 file preserved original prose`);
      ok(ch1Disk.includes('<!-- Check tide tables. -->'), `${theme}: margin note saved as HTML comment, not prose`);
      ok(ch2Disk.includes(ch2Original), `${theme}: ch2 file preserved original prose untouched`);

      const plansDir = path.join(msDir, 'plans');
      const p1File = fs.readdirSync(plansDir).find((f) => f.startsWith('01-') && f.endsWith('.md'));
      const p2File = fs.readdirSync(plansDir).find((f) => f.startsWith('02-') && f.endsWith('.md'));
      ok(fs.readFileSync(path.join(plansDir, p1File), 'utf8').includes('Opening by the winter quay. High tide. Fog on the water.'), `${theme}: ch1 plan file on disk has complete text`);
      ok(fs.readFileSync(path.join(plansDir, p2File), 'utf8').includes('Low tide at six.'), `${theme}: ch2 plan file on disk has complete text`);
      await p.close();
      await c.close();
    }
  }),

  () => check('Alt+O, Alt+J, Alt+V before lazy load blur editor at once, keep manuscript untouched, and still open; off-screen Alt+I keeps immediate typing', async () => {
    const longBody = Array.from({ length: 42 }, (_, i) =>
      `Paragraph ${i + 1}: Ines watched the winter gauge beside the outer lock while Hale logged the sounding.`
    ).join('\n\n');
    const a = await t.archive({
      title: 'The Salt Assize',
      chapters: [
        { n: 1, title: 'Low Water', text: longBody },
        { n: 2, title: 'The Sluice', text: 'Hale checked the brass latch.' },
      ],
    });
    const ctx = await t.context({ viewport: { width: 1280, height: 800 } });
    const p = t.watch(await ctx.newPage());
    // Hold back idle preload and delay lazy panel modules so the press arrives before they load.
    await p.addInitScript(() => {
      window.requestIdleCallback = () => 0;
    });
    for (const mod of ['people.js', 'days.js', 'versions.js']) {
      await p.route(`**/ui/studio/${mod}`, async (route) => {
        await new Promise((r) => setTimeout(r, 180));
        await route.continue();
      });
    }
    await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await here(p);

    const focusAtEnd = async () => {
      await p.evaluate(() => {
        const v = AX.state.page.view;
        const idx = v.state.doc.toString().indexOf('Paragraph 42:');
        v.dispatch({ selection: { anchor: idx + 15 }, scrollIntoView: true });
        v.focus();
      });
      await p.waitForFunction(() => AX.state.page.view.hasFocus);
    };
    const getDoc = () => p.evaluate(() => AX.state.page.view.state.doc.toString());
    const originalDoc = await getDoc();

    // 1. Lazy Alt+O (People), Alt+J (Days), Alt+V (Versions) with immediate typing
    for (const [chord, sel, typed, label] of [
      ['Alt+o', '.people-page:not([hidden])', 'Hale', 'People'],
      ['Alt+j', '.desk-panel[aria-label="History"]:not([hidden])', 'Winter', 'Days'],
      ['Alt+v', '.desk-panel[aria-label="History"]:not([hidden])', 'Draft', 'Versions'],
    ]) {
      await focusAtEnd();
      await p.keyboard.press(chord);
      const blurredAtOnce = await p.evaluate(() => !AX.state.page.view.hasFocus);
      equal(blurredAtOnce, true, `${label}: editor loses focus synchronously on ${chord}`);
      await p.keyboard.type(typed);
      await p.waitForSelector(sel, { timeout: 10000 });
      equal(await getDoc(), originalDoc, `${label}: typing "${typed}" during lazy load never touches manuscript`);
      await p.keyboard.press('Escape');
      await p.waitForSelector(sel, { state: 'hidden', timeout: 10000 });
    }

    // 2. Escape while a lazy module is still loading cancels opening and returns focus to the manuscript
    const pEsc = t.watch(await ctx.newPage());
    let releasePeople;
    const holdPeople = new Promise((r) => { releasePeople = r; });
    await pEsc.route('**/ui/studio/people.js', async (route) => {
      await holdPeople;
      await route.continue();
    });
    await pEsc.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`, { timeout: 45000 });
    await here(pEsc);
    await pEsc.evaluate(() => AX.state.page.view.focus());
    await pEsc.keyboard.press('Alt+o');
    equal(await pEsc.evaluate(() => !AX.state.page.view.hasFocus), true, 'Escape cancel: editor blurred while People loads');
    await pEsc.keyboard.press('Escape');
    equal(await pEsc.evaluate(() => AX.state.page.view.hasFocus), true, 'Escape while loading returns focus to editor');
    releasePeople();
    await pEsc.waitForTimeout(200);
    equal(await pEsc.evaluate(() => !document.querySelector('.people-page:not([hidden])')), true, 'Escape cancelled lazy People open');
    await pEsc.close();

    // 3. Off-screen Alt+I from paragraph 42 with zero-delay immediate typing lands every char in Plan, none in manuscript
    await focusAtEnd();
    await p.keyboard.press('Alt+i');
    await p.keyboard.type('Check the outer lock at ebb tide.');
    await p.waitForFunction(() => document.activeElement?.matches('.ch-plan-slot.is-open .ch-plan-text'));
    equal(await p.inputValue('.ch-plan-slot.is-open .ch-plan-text'), 'Check the outer lock at ebb tide.', 'off-screen Alt+I receives every immediate character');
    equal(await getDoc(), originalDoc, 'off-screen Alt+I leaves manuscript untouched');
    await p.keyboard.press('Escape');

    await p.close();
    await ctx.close();
  }),

  () => check('?panel=plan from strip, reload, slow server with immediate typing, and failed read never open an empty editable box', async () => {
    const a = await t.archive({
      title: 'The Salt Sluice',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'High Water', text: 'The gates held until noon.' },
        { n: 2, title: 'The Weir', text: '' },
      ],
    });
    const plansDir = path.join(a.dir, 'manuscripts', t.MS, 'plans');
    const planFile = path.join(plansDir, '02-the-weir.md');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(planFile, '---\nstatus: planned\n---\nHold the sluice until slack tide.\n', 'utf8');

    const ctx = await t.context({ viewport: { width: 1440, height: 900 } });

    // 1. Front-page strip -> ?panel=plan and reload: box value matches disk, file on disk intact
    const p1 = t.watch(await ctx.newPage());
    await p1.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/home`, { timeout: 45000 });
    await p1.waitForSelector('.page.studio-front .sf-gait-options [role="option"]', { state: 'attached' });
    await p1.locator('.sf-gait-stage').focus();
    await p1.keyboard.press('ArrowRight');
    await p1.waitForFunction(() => document.querySelector('.sf-gait-echo')?.textContent?.includes('The Weir'));
    await p1.keyboard.press('Enter');
    await p1.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-text:not([hidden]):not([disabled]):focus');
    ok(p1.url().includes(`#studio/${t.MS}/02?panel=plan`), 'strip opened ?panel=plan');
    equal(await p1.inputValue('.ch-plan-slot[data-chapter="2"] .ch-plan-text'), 'Hold the sluice until slack tide.', 'strip opened box with real plan value');
    ok(fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide.'), 'disk file intact after strip open');

    await p1.reload({ timeout: 45000 });
    await p1.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-text:not([hidden]):not([disabled]):focus');
    ok(p1.url().includes(`#studio/${t.MS}/02?panel=plan`), 'reload kept ?panel=plan');
    equal(await p1.inputValue('.ch-plan-slot[data-chapter="2"] .ch-plan-text'), 'Hold the sluice until slack tide.', 'reload kept real plan value (never empty)');
    ok(fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide.'), 'disk file intact after reload');
    await p1.close();

    // 2. Slow GET /plans held back in route + typing letters at once -> box stays closed while waiting, letters follow loaded plan and save together
    const pSlow = t.watch(await ctx.newPage());
    let releasePlans;
    let plansSeen;
    const plansRequested = new Promise((r) => { plansSeen = r; });
    const holdPlans = new Promise((r) => { releasePlans = r; });
    await pSlow.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET') {
        plansSeen();
        await holdPlans;
      }
      await route.continue();
    });
    await pSlow.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/02?panel=plan`, { timeout: 45000 });
    await plansRequested;
    await pSlow.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open.is-loading .ch-plan-wait:not([hidden])');
    equal(await pSlow.locator('.ch-plan-slot[data-chapter="2"] .ch-plan-text').isHidden(), true, 'box stays hidden while plan is loading');
    equal(await pSlow.locator('.ch-plan-slot[data-chapter="2"] .ch-plan-text').isDisabled(), true, 'box stays disabled while plan is loading');
    const docBeforeSlow = await pSlow.evaluate(() => AX.state.page.view.state.doc.toString());
    await pSlow.keyboard.type(' Watch the lanterns.');
    equal(await pSlow.evaluate(() => AX.state.page.view.state.doc.toString()), docBeforeSlow, 'typing while plan loads never leaks into manuscript');

    releasePlans();
    await pSlow.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-text:not([hidden]):not([disabled]):focus');
    equal(
      await pSlow.inputValue('.ch-plan-slot[data-chapter="2"] .ch-plan-text'),
      'Hold the sluice until slack tide. Watch the lanterns.',
      'letters typed while waiting follow the loaded plan in the box'
    );
    equal(await pSlow.locator('.ch-plan-slot[data-chapter="2"] .ch-plan-conflict:not([hidden])').count(), 0, 'no false conflict after slow load + immediate typing');
    const settledSlow = await pSlow.evaluate(async () => {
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
    equal(settledSlow, 'yes', 'ax:save settles combined loaded + typed plan');
    const diskAfterSlow = fs.readFileSync(planFile, 'utf8');
    ok(diskAfterSlow.includes('Hold the sluice until slack tide. Watch the lanterns.'), 'disk file holds both original plan and typed letters: ' + diskAfterSlow);
    await pSlow.close();

    // 3. Failed GET /plans -> card says so and stays closed to writing; Try again loads the real plan
    const pFail = t.watch(await ctx.newPage());
    let shouldFail = true;
    await pFail.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET' && shouldFail) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Disk unreadable' }) });
        return;
      }
      await route.continue();
    });
    await pFail.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/02?panel=plan`, { timeout: 45000 });
    await pFail.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open.is-error .ch-plan-error:not([hidden])');
    ok((await pFail.textContent('.ch-plan-slot[data-chapter="2"] .ch-plan-error')).includes('Could not read this plan.'), 'failed read explains itself instead of showing an empty box');
    equal(await pFail.locator('.ch-plan-slot[data-chapter="2"] .ch-plan-text').isHidden(), true, 'box stays hidden when reading failed');
    equal(await pFail.locator('.ch-plan-slot[data-chapter="2"] .ch-plan-text').isDisabled(), true, 'box stays disabled when reading failed');
    await pFail.keyboard.type('Must not overwrite');
    equal(await pFail.inputValue('.ch-plan-slot[data-chapter="2"] .ch-plan-text'), '', 'closed box took no letters on failed read');
    ok(fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide. Watch the lanterns.'), 'disk file untouched after failed read');

    shouldFail = false;
    await pFail.locator('.ch-plan-slot[data-chapter="2"] .ch-plan-error button', { hasText: 'Try again' }).click();
    await pFail.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-text:not([hidden]):not([disabled]):focus');
    equal(
      await pFail.inputValue('.ch-plan-slot[data-chapter="2"] .ch-plan-text'),
      'Hold the sluice until slack tide. Watch the lanterns.',
      'Try again loads the real plan value into the box'
    );
    ok(fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide. Watch the lanterns.'), 'disk file stays intact after retry');
    await pFail.close();

    await ctx.close();
  }),

  () => check('slow plan read never steals focus from manuscript and letters typed while waiting survive leaving Studio', async () => {
    const a = await t.archive({
      title: 'The Outer Sluice',
      kind: 'novel',
      chapters: [
        { n: 1, title: 'High Water', text: 'The gates held until noon.' },
        { n: 2, title: 'The Weir', text: 'First words in the weir.' },
      ],
    });
    const plansDir = path.join(a.dir, 'manuscripts', t.MS, 'plans');
    const planFile = path.join(plansDir, '02-the-weir.md');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(planFile, '---\nstatus: planned\n---\nHold the sluice until slack tide.\n', 'utf8');

    const ctx = await t.context({ viewport: { width: 1440, height: 900 } });

    // 1. Caret stays in the manuscript when a slow plan read answers after you clicked into the draft
    const pStay = t.watch(await ctx.newPage());
    let releaseStay;
    let staySeen;
    const stayRequested = new Promise((r) => { staySeen = r; });
    const holdStay = new Promise((r) => { releaseStay = r; });
    await pStay.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET') {
        staySeen();
        await holdStay;
      }
      await route.continue();
    });
    await pStay.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/02?panel=plan`, { timeout: 45000 });
    await stayRequested;
    await pStay.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open.is-loading .ch-plan-wait:not([hidden])');
    // Type a brief note for the plan while waiting, then click into the manuscript and write prose there
    await pStay.keyboard.type(' Check the chain.');
    await pStay.locator('.writing-page .cm-line', { hasText: 'First words in the weir.' }).click();
    await pStay.waitForFunction(() => Boolean(document.activeElement?.closest('.cm-content')));
    await pStay.keyboard.type(' Before answer.');

    releaseStay();
    await pStay.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open .ch-plan-text:not([hidden]):not([disabled])');
    await pStay.waitForTimeout(150);
    // Focus MUST still be in the manuscript, never stolen by the plan box
    ok(await pStay.evaluate(() => Boolean(document.activeElement?.closest('.cm-content'))), 'answering plan read kept focus in manuscript');
    await pStay.keyboard.type(' After answer.');
    const docNow = await pStay.evaluate(() => AX.state.page.view.state.doc.toString());
    ok(docNow.includes('Before answer. After answer.'), 'typing after slow read landed in manuscript: ' + docNow);
    const planBoxNow = await pStay.inputValue('.ch-plan-slot[data-chapter="2"] .ch-plan-text');
    equal(planBoxNow, 'Hold the sluice until slack tide. Check the chain.', 'plan box holds loaded plan plus earlier typed note, without manuscript words');
    ok(!planBoxNow.includes('After answer.'), 'manuscript typing did not leak into plan box');
    await within(() => fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide. Check the chain.'), 'earlier plan note saved to disk while writing in manuscript');
    await pStay.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-plans ')));
    await pStay.close();

    // 2. Letters typed while waiting survive leaving Studio to Library before GET /plans answers
    const pLeave = t.watch(await ctx.newPage());
    let releaseLeave;
    let leaveSeen;
    const leaveRequested = new Promise((r) => { leaveSeen = r; });
    const holdLeave = new Promise((r) => { releaseLeave = r; });
    let holdFirstLeaveGet = true;
    await pLeave.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET' && holdFirstLeaveGet) {
        holdFirstLeaveGet = false;
        leaveSeen();
        await holdLeave;
      }
      await route.continue();
    });
    await pLeave.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/02?panel=plan`, { timeout: 45000 });
    await leaveRequested;
    await pLeave.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open.is-loading .ch-plan-wait:not([hidden])');
    await pLeave.keyboard.type(' Left for library.');
    // Leave the Studio before GET /plans answers
    await pLeave.evaluate(() => { location.hash = '#library'; });
    await pLeave.waitForSelector('.page.library');
    // Release GET /plans while on Library: typed letters must land behind the loaded plan on disk
    releaseLeave();
    await within(
      () => fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide. Check the chain. Left for library.'),
      'letters typed before leaving to Library were put behind loaded plan on disk'
    );
    const settledLeave = await pLeave.evaluate(async () => {
      document.documentElement.dataset.saved = '';
      dispatchEvent(new Event('ax:save'));
      for (let i = 0; i < 60; i++) {
        if (document.documentElement.dataset.saved === 'yes' || document.documentElement.dataset.saved === 'error') {
          return document.documentElement.dataset.saved;
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      return document.documentElement.dataset.saved || 'idle';
    });
    ok(settledLeave === 'yes' || settledLeave === 'idle', 'ax:save clean after leaving to Library: ' + settledLeave);

    // 3. Letters typed while waiting also survive leaving Studio to its front page (parked) before GET /plans answers
    await pLeave.unroute(`**/api/manuscripts/${t.MS}/plans`);
    let releaseHome;
    let homeSeen;
    const homeRequested = new Promise((r) => { homeSeen = r; });
    const holdHome = new Promise((r) => { releaseHome = r; });
    let holdHomeGet = true;
    await pLeave.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET' && holdHomeGet) {
        holdHomeGet = false;
        homeSeen();
        await holdHome;
      }
      await route.continue();
    });
    await pLeave.evaluate((id) => { location.hash = `#studio/${id}/02?panel=plan`; }, t.MS);
    await homeRequested;
    await pLeave.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open.is-loading .ch-plan-wait:not([hidden])');
    await pLeave.keyboard.type(' Left for home.');
    await pLeave.evaluate((id) => { location.hash = `#studio/${id}/home`; }, t.MS);
    await pLeave.waitForSelector('.page.studio-front');
    releaseHome();
    await within(
      () => fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide. Check the chain. Left for library. Left for home.'),
      'letters typed before leaving to Studio front page were put behind loaded plan on disk'
    );
    await pLeave.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-plans ')));
    await pLeave.close();

    // 4. Letters typed while waiting survive a full page reload to Library before GET /plans answers
    const pReload = t.watch(await ctx.newPage());
    let reloadSeen;
    let releaseReload;
    const reloadRequested = new Promise((r) => { reloadSeen = r; });
    const holdReload = new Promise((r) => { releaseReload = r; });
    let blockReloadGet = true;
    await pReload.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET' && blockReloadGet) {
        reloadSeen();
        await holdReload;
        await route.abort().catch(() => {});
        return;
      }
      await route.continue();
    });
    await pReload.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/02?panel=plan`, { timeout: 45000 });
    await reloadRequested;
    await pReload.waitForSelector('.ch-plan-slot[data-chapter="2"].is-open.is-loading .ch-plan-wait:not([hidden])');
    await pReload.keyboard.type(' Survived reload.');
    blockReloadGet = false;
    await pReload.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#library`, { timeout: 45000 });
    releaseReload();
    await pReload.waitForSelector('.page.library');
    await within(
      () => fs.readFileSync(planFile, 'utf8').includes('Hold the sluice until slack tide. Check the chain. Left for library. Left for home. Survived reload.'),
      'letters typed before full reload to Library were recovered and put behind loaded plan on disk'
    );
    await pReload.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-plans ')));
    await pReload.close();

    // 5. Scrolling away by the wheel alone while the plan is being read keeps scroll and focus where you went
    const longText = Array.from({ length: 65 }, (_, i) =>
      `Paragraph ${i + 1}: The outer weir kept its slow current along the wet granite.`
    ).join('\n\n');
    const aLong = await t.archive({
      title: 'The Long Weir',
      kind: 'novel',
      chapters: [{ n: 1, title: 'The Weir', text: longText }],
    });
    const longPlansDir = path.join(aLong.dir, 'manuscripts', t.MS, 'plans');
    fs.mkdirSync(longPlansDir, { recursive: true });
    fs.writeFileSync(path.join(longPlansDir, '01-the-weir.md'), '---\nstatus: planned\n---\nKeep the lamps lit.\n', 'utf8');

    const ctxWheel = await t.context({ viewport: { width: 1440, height: 900 } });
    const pWheel = t.watch(await ctxWheel.newPage());
    let releaseWheel;
    let wheelSeen;
    const wheelRequested = new Promise((r) => { wheelSeen = r; });
    const holdWheel = new Promise((r) => { releaseWheel = r; });
    await pWheel.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET') {
        wheelSeen();
        await holdWheel;
      }
      await route.continue();
    });
    await pWheel.goto(`${aLong.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/01?panel=plan`, { timeout: 45000 });
    await wheelRequested;
    await pWheel.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open.is-loading .ch-plan-wait:not([hidden])');
    // Wheel-scroll down without clicking anywhere
    const box = await pWheel.locator('.writing-page .cm-scroller').boundingBox();
    await pWheel.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await pWheel.mouse.wheel(0, 1200);
    await pWheel.waitForFunction(() => AX.state.page.view.scrollDOM.scrollTop > 400);
    const scrolledY = await pWheel.evaluate(() => AX.state.page.view.scrollDOM.scrollTop);

    const plansDone = pWheel.waitForResponse(
      (res) => res.url().endsWith(`/api/manuscripts/${t.MS}/plans`) && res.request().method() === 'GET'
    );
    releaseWheel();
    await plansDone;
    await pWheel.waitForTimeout(250);
    const afterY = await pWheel.evaluate(() => AX.state.page.view.scrollDOM.scrollTop);
    ok(afterY > 400 && Math.abs(afterY - scrolledY) < 200, `wheel scroll stayed down after slow plan read (was ${scrolledY}, now ${afterY})`);
    equal(await pWheel.evaluate(() => Boolean(document.activeElement?.matches('.ch-plan-text'))), false, 'answering plan read did not focus plan box after wheel scroll');
    await pWheel.close();

    // 6. A small wheel notch over the waiting plan card gives up auto-focus/scroll but still catches typing while caret stays on card
    const pWheelType = t.watch(await ctxWheel.newPage());
    let releaseWT;
    let wtSeen;
    const wtRequested = new Promise((r) => { wtSeen = r; });
    const holdWT = new Promise((r) => { releaseWT = r; });
    await pWheelType.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET') {
        wtSeen();
        await holdWT;
      }
      await route.continue();
    });
    await pWheelType.goto(`${aLong.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/01?panel=plan`, { timeout: 45000 });
    await wtRequested;
    await pWheelType.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open.is-loading .ch-plan-wait:not([hidden])');
    await pWheelType.keyboard.type(' One.');
    const cardBox = await pWheelType.locator('.ch-plan-slot[data-chapter="1"] .ch-plan-sheet').boundingBox();
    await pWheelType.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await pWheelType.mouse.wheel(0, 60);
    await pWheelType.keyboard.type(' Two three four.');
    releaseWT();
    await pWheelType.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text:not([hidden]):not([disabled])');
    equal(
      await pWheelType.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'),
      'Keep the lamps lit. One. Two three four.',
      'typing after a wheel notch over the waiting plan card is kept in the box'
    );
    await within(
      () => fs.readFileSync(path.join(longPlansDir, '01-the-weir.md'), 'utf8').includes('Keep the lamps lit. One. Two three four.'),
      'typing after a wheel notch over the waiting plan card is saved on disk'
    );
    await pWheelType.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-plans ')));
    await pWheelType.close();

    // 7. Type before read, let read answer, type more, reload immediately -> no duplicated pre-read words on disk
    const pDup = t.watch(await ctxWheel.newPage());
    let releaseDup;
    let dupSeen;
    const dupRequested = new Promise((r) => { dupSeen = r; });
    const holdDup = new Promise((r) => { releaseDup = r; });
    let holdFirstDupGet = true;
    await pDup.route(`**/api/manuscripts/${t.MS}/plans`, async (route) => {
      if (route.request().method() === 'GET' && holdFirstDupGet) {
        holdFirstDupGet = false;
        dupSeen();
        await holdDup;
      }
      await route.continue();
    });
    await pDup.goto(`${aLong.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/01?panel=plan`, { timeout: 45000 });
    await dupRequested;
    await pDup.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open.is-loading .ch-plan-wait:not([hidden])');
    await pDup.keyboard.type(' Oars');
    releaseDup();
    await pDup.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text:not([hidden]):not([disabled]):focus');
    await pDup.keyboard.type(' and rope');
    await pDup.reload({ timeout: 45000 });
    await pDup.waitForSelector('.ch-plan-slot[data-chapter="1"].is-open .ch-plan-text:not([hidden]):not([disabled]):focus');
    await pDup.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-plans ')));
    const dupWant = 'Keep the lamps lit. One. Two three four. Oars and rope';
    equal(await pDup.inputValue('.ch-plan-slot[data-chapter="1"] .ch-plan-text'), dupWant, 'reload after pre-read + post-read typing does not duplicate pre-read text in box');
    const dupDisk = fs.readFileSync(path.join(longPlansDir, '01-the-weir.md'), 'utf8');
    ok(dupDisk.includes(dupWant) && !dupDisk.includes('and rope Oars'), 'reload after pre-read + post-read typing does not duplicate on disk: ' + dupDisk);
    await pDup.close();
    await ctxWheel.close();

    await ctx.close();
  }),
]);
