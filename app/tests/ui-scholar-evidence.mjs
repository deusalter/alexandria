// Laying passages straight from a book in the Reader as evidence for or against a question or claim,
// keeping the exact place in plain files, and opening back to that exact passage from Questions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books', 'w-phaedrus');
const BLOCK = 't-phaedrus-2:358';
const WORDS = 'this discovery of yours will create forgetfulness';
const SECOND_BLOCK = 't-phaedrus-1:58';
const SECOND_WORDS = 'a preservative against the forgetfulness of old age';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ev-'));
const { check, finish } = createRunner();
const browser = await launchBrowser();
const errors = [];

fs.cpSync(SEED, path.join(root, 'books', 'w-phaedrus'), { recursive: true });
const msDir = path.join(root, 'manuscripts', 'ms-essay');
fs.mkdirSync(msDir, { recursive: true });
fs.writeFileSync(path.join(msDir, '01.md'), '# On Memory\n\nNotes on writing.\n');
fs.writeFileSync(
  path.join(msDir, 'manuscript.json'),
  JSON.stringify({ id: 'ms-essay', title: 'On Memory', kind: 'essay', parts: [], chapters: [{ id: 'ms-essay/01', n: 1, title: 'On Memory', file: '01.md' }] })
);
const ms2Dir = path.join(root, 'manuscripts', 'ms-second');
fs.mkdirSync(ms2Dir, { recursive: true });
fs.writeFileSync(path.join(ms2Dir, '01.md'), '# The Harbor\n\nSecond draft.\n');
fs.writeFileSync(
  path.join(ms2Dir, 'manuscript.json'),
  JSON.stringify({ id: 'ms-second', title: 'The Harbor', kind: 'essay', parts: [], chapters: [{ id: 'ms-second/01', n: 1, title: 'The Harbor', file: '01.md' }] })
);

const server = await startRealServer({ archiveDir: root, keepArchive: true });
const notesOnDisk = () => {
  const base = path.join(root, 'scholar', 'projects');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).flatMap((proj) => {
    const dir = path.join(base, proj, 'notes');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  });
};

async function selectInReader(page, blockId, phrase) {
  await page.waitForSelector(`[data-block="${blockId}"]`);
  await page.evaluate(async ([bId, text]) => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const b = document.querySelector(`[data-block="${bId}"]`);
    b.scrollIntoView({ block: 'center' });
    const start = b._text.indexOf(text);
    if (start < 0) throw new Error('phrase not found: ' + text);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(rangeOf(b, start, start + text.length));
  }, [blockId, phrase]);
  await page.waitForSelector('.reading-host .selbar:not([hidden])');
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, server);
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => errors.push(e.message));

  // Seed one project with a question and claim via the authenticated page API
  await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#questions/ms-essay`, { timeout: 45000 });
  await p.waitForSelector('.ask-new');
  await p.focus('.new-question');
  await p.keyboard.type('Did they fear writing?');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.new-claim');
  await p.keyboard.type('Writing weakens memory.');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.new-supports');

  await check('marked passage in Reader can be laid as evidence For a claim and opens back to its exact place from Questions', async () => {
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#reader/t-phaedrus-2?at=${encodeURIComponent(BLOCK)}`, { timeout: 45000 });
    await selectInReader(p, BLOCK, WORDS);
    // Mark the passage first, then click the mark to use the mark menu
    await p.click('.selbar button:has-text("Mark")');
    await p.waitForSelector(`[data-block="${BLOCK}"] mark.hl`);
    await p.click(`[data-block="${BLOCK}"] mark.hl`);
    await p.click('.selbar .sel-more'); await p.click('.selbar button:has-text("Evidence")');

    await p.waitForSelector('.ev-pick');
    equal(await p.getAttribute('.ev-side[data-side="supports"]', 'aria-checked'), 'true', 'defaults to For');
    // Real keyboard typing, Backspace, Tab, Space on side radio, and Enter on a row
    await p.click('.ev-note');
    await p.keyboard.type('Thamus warns Theuthx');
    await p.keyboard.press('Backspace');
    equal(await p.inputValue('.ev-note'), 'Thamus warns Theuth', 'real typing and Backspace work in picker');
    await p.focus('.ev-side[data-side="contradicts"]');
    await p.keyboard.press('Space');
    equal(await p.getAttribute('.ev-side[data-side="contradicts"]', 'aria-checked'), 'true', 'Space toggles Against');
    await p.focus('.ev-side[data-side="supports"]');
    await p.keyboard.press('Space');
    equal(await p.getAttribute('.ev-side[data-side="supports"]', 'aria-checked'), 'true', 'Space toggles For');
    await p.focus('.ev-row.ev-c:has-text("Writing weakens memory.")');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.ev-pick', { state: 'detached' });
    await p.waitForFunction(() => /Laid for\./.test(document.querySelector('.read-status')?.textContent || ''));

    // Plain file carries exact provenance
    const files = notesOnDisk();
    const evFile = files.find((f) => f.includes('Thamus warns Theuth'));
    ok(Boolean(evFile), 'evidence saved to plain .md file');
    ok(evFile.includes('relation: supports') || evFile.includes('relation: "supports"'), 'relation is supports');
    ok(evFile.includes('workId: w-phaedrus') || evFile.includes('workId: "w-phaedrus"'), 'has workId');
    ok(evFile.includes('textId: t-phaedrus-2') || evFile.includes('textId: "t-phaedrus-2"'), 'has textId');
    ok(evFile.includes(`blockId: "${BLOCK}"`) || evFile.includes(`blockId: ${BLOCK}`), 'has blockId');
    ok(/start:\s*\d+/.test(evFile) && /end:\s*\d+/.test(evFile), 'has start/end offsets');
    ok(evFile.includes(WORDS), 'has verbatim quote');

    // Follow the status link to Questions and verify it appears under For with book link
    await p.click('.read-status button:has-text("Questions")');
    await p.waitForSelector('.ask-supports .ask-one');
    equal(await p.inputValue('.ask-supports .ask-one textarea'), 'Thamus warns Theuth', 'note title shown');
    ok((await p.textContent('.ask-supports .ask-one blockquote')).includes(WORDS), 'quote shown');
    const href = await p.getAttribute('.ask-supports .ask-one .ask-foot a', 'href');
    ok(href && href.startsWith(`#reader/t-phaedrus-2?at=${encodeURIComponent(BLOCK)}&start=`), 'exact href: ' + href);

    // Click book link from Questions -> opens back in Reader at the exact block and flashes it
    await p.click('.ask-supports .ask-one .ask-foot a');
    await p.waitForSelector(`[data-block="${BLOCK}"]`);
    await waitForCondition(async () => {
      const box = await p.locator(`[data-block="${BLOCK}"]`).boundingBox();
      return box && box.y + box.height > 40 && box.y < 800;
    }, 'exact block scrolled into view', 10000);
  });

  await check('a selected passage can be laid Against a question directly (without custom note) and via a new question from Reader', async () => {
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#reader/t-phaedrus-1?at=${encodeURIComponent(SECOND_BLOCK)}`, { timeout: 45000 });
    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    // Open via keyboard shortcut 'Shift+E'
    await p.keyboard.press('Shift+E');
    await p.waitForSelector('.ev-pick');

    // Switch to Against and lay directly with the question
    await p.click('.ev-side[data-side="contradicts"]');
    equal(await p.getAttribute('.ev-side[data-side="contradicts"]', 'aria-checked'), 'true', 'switched to Against');
    await p.click('.ev-row.ev-q:has-text("Did they fear writing?")');
    await p.waitForSelector('.ev-pick', { state: 'detached' });

    // Open Questions -> lands directly on the question showing its Against evidence without duplicating the quote
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#questions/ms-essay`, { timeout: 45000 });
    await p.waitForSelector('.ask-contradicts .ask-one blockquote');
    equal(await p.locator('.ask-contradicts .ask-one textarea').count(), 0, 'no duplicate textarea when note was left blank');
    ok((await p.textContent('.ask-contradicts .ask-one blockquote')).includes(SECOND_WORDS), 'direct question evidence shown under Against');

    // Click link back to chapter 1 exact place
    await p.click('.ask-contradicts .ask-one .ask-foot a');
    await p.waitForSelector(`[data-block="${SECOND_BLOCK}"]`);

    // Create a brand-new question straight from the Reader and test Escape closes cleanly
    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    await p.click('.selbar .sel-more'); await p.click('.selbar button:has-text("Evidence")');
    await p.waitForSelector('.ev-pick');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.ev-pick', { state: 'detached' });

    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    await p.click('.selbar .sel-more'); await p.click('.selbar button:has-text("Evidence")');
    await p.waitForSelector('.ev-pick');
    await p.fill('.ev-new', 'Can writing preserve memory?');
    await p.press('.ev-new', 'Enter');
    await p.waitForSelector('.ev-pick', { state: 'detached' });
    await p.click('.read-status button:has-text("Questions")');
    await p.waitForSelector('.ask-supports .ask-one blockquote');
    ok((await p.textContent('.ask-side .on')).includes('Can writing preserve memory?'), 'new question opened directly');
  });

  await check('after writing in Studio (last.studio = draft/chapter), new question targets that draft and slow list / retry / double-click / keys behave cleanly', async () => {
    // Open second draft (no questions yet) in Studio so last.studio becomes "ms-second/01"
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#studio/ms-second`, { timeout: 45000 });
    await p.waitForSelector('.writing-page .cm-content');
    await p.click('.writing-page .cm-content');
    await p.waitForFunction(() => /^#studio\/ms-second\//.test(location.hash));
    // Navigate in-app (same as clicking Library/Reader) so store state stays live
    await p.evaluate((bId) => { location.hash = `#reader/t-phaedrus-1?at=${encodeURIComponent(bId)}`; }, SECOND_BLOCK);
    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    await p.keyboard.press('Shift+E');
    await p.waitForSelector('.ev-pick');
    // Reader shortcut 'm' must not fire behind an open picker
    const marksBefore = await p.locator(`[data-block="${SECOND_BLOCK}"] mark.hl`).count();
    await p.focus('.ev-row');
    await p.keyboard.press('m');
    equal(await p.locator(`[data-block="${SECOND_BLOCK}"] mark.hl`).count(), marksBefore, 'm key blocked while picker is open');

    await p.fill('.ev-new', 'Why build harbors?');
    await p.press('.ev-new', 'Enter');
    await p.waitForSelector('.ev-pick', { state: 'detached' });
    await p.click('.read-status button:has-text("Questions")');
    await p.waitForSelector('.ask-supports .ask-one blockquote');
    equal(await p.evaluate(() => location.hash), '#questions/ms-second', 'filed under active Studio draft ms-second');
    ok((await p.textContent('.ask-side .on')).includes('Why build harbors?'), 'new question shown under ms-second');

    // Slow GET /api/scholar/projects must not create a second duplicate project for ms-second
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#reader/t-phaedrus-1?at=${encodeURIComponent(SECOND_BLOCK)}`, { timeout: 45000 });
    await p.route('**/api/scholar/projects', async (r) => {
      if (r.request().method() === 'GET') await new Promise((x) => setTimeout(x, 500));
      await r.continue();
    });
    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    await p.keyboard.press('Shift+E');
    await p.waitForSelector('.ev-pick');
    await p.fill('.ev-new', 'Before list arrives?');
    await p.press('.ev-new', 'Enter');
    await p.waitForSelector('.ev-pick', { state: 'detached' });
    await p.unrouteAll({ behavior: 'wait' });
    const projDirs = fs.readdirSync(path.join(root, 'scholar', 'projects'));
    const secondProjs = projDirs.filter((d) => {
      const pj = JSON.parse(fs.readFileSync(path.join(root, 'scholar', 'projects', d, 'project.json'), 'utf8'));
      return pj.manuscriptId === 'ms-second';
    });
    equal(secondProjs.length, 1, 'no duplicate project created while list is loading: ' + secondProjs.join(','));

    // Retrying after a failed evidence POST reuses the created question without duplicating it
    let postCount = 0;
    await p.route('**/api/scholar/projects/*/notes', async (r) => {
      if (r.request().method() === 'POST' && ++postCount === 2) {
        return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Temporary failure"}' });
      }
      await r.continue();
    });
    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    await p.keyboard.press('Shift+E');
    await p.waitForSelector('.ev-pick');
    await p.fill('.ev-new', 'Once only?');
    await p.press('.ev-new', 'Enter');
    await p.waitForFunction(() => /Temporary failure/.test(document.querySelector('.ev-say')?.textContent || ''));
    await p.unrouteAll({ behavior: 'wait' });
    await p.press('.ev-new', 'Enter');
    await p.waitForSelector('.ev-pick', { state: 'detached' });
    const onceFiles = notesOnDisk().filter((f) => f.includes('Once only?'));
    equal(onceFiles.length, 1, 'retrying failed evidence does not duplicate question');

    // Double-clicking a question still confirms "Laid for."
    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    await p.keyboard.press('Shift+E');
    await p.waitForSelector('.ev-row.ev-q');
    await p.dblclick('.ev-row.ev-q:has-text("Why build harbors?")');
    await p.waitForSelector('.ev-pick', { state: 'detached' });
    await p.waitForFunction(() => /Laid for\./.test(document.querySelector('.read-status')?.textContent || ''));
  });

  await check('what you wrote beside a passage and did not lay is there again, also after a reload; laid, it is gone', async () => {
    const at = `${server.baseUrl}/ui/index.html?theme=mordant&nohint#reader/t-phaedrus-1?at=${encodeURIComponent(SECOND_BLOCK)}`, pick = async (words = SECOND_WORDS) => { await selectInReader(p, SECOND_BLOCK, words); await p.keyboard.press('Shift+E'); await p.waitForSelector('.ev-row.ev-q'); }, shut = () => p.waitForSelector('.ev-pick', { state: 'detached' }), holds = async () => [await p.inputValue('.ev-note'), await p.inputValue('.ev-new'), await p.getAttribute('.ev-side[data-side="contradicts"]', 'aria-checked')];
    await p.goto(at, { timeout: 45000 }); await pick(); equal(await holds(), ['', '', 'false'], 'nothing to begin with');
    await p.click('.ev-note'); await p.keyboard.type('Half a thought'); await p.click('.ev-side[data-side="contradicts"]'); await p.click('.ev-new'); await p.keyboard.type('And a ques'); await p.mouse.click(5, 400); await shut();
    await pick(); equal(await holds(), ['Half a thought', 'And a ques', 'true'], 'after a click beside it'); await p.keyboard.press('Escape'); await shut();
    await pick(SECOND_WORDS.slice(2, -3)); equal(await holds(), ['Half a thought', 'And a ques', 'true'], 'chosen anew, a little shorter'); await p.keyboard.press('Escape'); await shut();
    await pick(SECOND_WORDS.slice(0, 14)); equal(await holds(), ['', '', 'false'], 'another passage has its own'); await p.keyboard.press('Escape'); await shut();
    await waitForCondition(() => { try { return fs.readFileSync(path.join(root, 'state.json'), 'utf8').includes('And a ques'); } catch { return false; } }, 'kept on disk', 10000); await p.reload(); await pick(); equal(await holds(), ['Half a thought', 'And a ques', 'true'], 'after a reload');
    await p.fill('.ev-new', ''); await p.click('.ev-row.ev-q:has-text("Why build harbors?")'); await shut(); ok(notesOnDisk().some((f) => f.includes('Half a thought') && f.includes('contradicts')), 'laid as it was written');
    await pick(); equal(await holds(), ['', '', 'false'], 'laid, it is gone'); await p.keyboard.press('Escape'); await shut();
  });

  await check('a passage laid without a note can have one later in Questions, and lose it again', async () => {
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#questions/ms-essay`, { timeout: 45000 }); await p.waitForSelector('.ask-q:has-text("Did they fear writing?")'); await p.click('.ask-q:has-text("Did they fear writing?")');
    const one = '.ask-contradicts .ask-one', field = one + ' textarea', onDisk = (x) => waitForCondition(() => notesOnDisk().some((f) => f.includes('title: ' + x)), x, 10000), press = async () => { await p.hover(one); await p.click(one + ' .ask-off:text-is("Note")'); await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'A note'); };
    await p.waitForSelector(one); equal(await p.locator(field).count(), 0); await press(); await p.keyboard.press('Escape'); await p.waitForFunction((s) => !document.querySelector(s), field); ok(await p.evaluate(() => document.activeElement.textContent === 'Note'), 'left empty it goes, and the keyboard is where it was');
    await p.keyboard.press('Enter'); await p.keyboard.type('Old age forgets'); await p.keyboard.press('Enter'); await onDisk('Old age forgets'); await p.reload(); await p.click('.ask-q:has-text("Did they fear writing?")'); await p.waitForSelector(field); equal(await p.inputValue(field), 'Old age forgets'); ok((await p.textContent(one + ' blockquote')).includes(SECOND_WORDS), 'the passage stands under it');
    await p.fill(field, ''); await p.keyboard.press('Enter'); await onDisk(SECOND_WORDS); await p.waitForFunction((s) => !document.querySelector(s), field); ok(await p.isVisible(one + ' .ask-off:text-is("Note")'), 'and there can be one again');
    // Emptied, it can be had back, by the key you emptied it with
    await p.waitForFunction(() => document.activeElement.textContent === 'Undo' && document.activeElement.closest('.ask-say')); await p.keyboard.press('Enter'); await p.waitForSelector(field); equal(await p.inputValue(field), 'Old age forgets'); await onDisk('Old age forgets'); equal(await p.locator('.ask-say button').count(), 0, 'once'); ok(await p.evaluate((s) => document.activeElement === document.querySelector(s), field), 'and you are in it');
    // Pressed on the way out of another line, whose words are kept as well; also when the pointer is slower than the disk
    const claim = '.ask-claim textarea', claimed = await p.inputValue(claim); await p.fill(field, ''); await p.focus(claim); await onDisk(SECOND_WORDS); await p.waitForSelector('.ask-say button:text-is("Undo")'); await p.fill(claim, claimed + ' indeed');
    await p.hover('.ask-say button'); await p.mouse.down(); const indeed = (yes) => waitForCondition(() => notesOnDisk().some((f) => f.includes(claimed + ' indeed')) === yes, 'indeed: ' + yes, 10000); await indeed(true); await p.waitForTimeout(200); await p.mouse.up(); await p.waitForSelector(field); equal(await p.inputValue(field), 'Old age forgets'); await onDisk('Old age forgets'); await p.fill(claim, claimed); await p.keyboard.press('Enter'); await indeed(false);
    // A new note in its place is not written over
    await p.fill(field, ''); await p.keyboard.press('Enter'); await onDisk(SECOND_WORDS); await p.waitForFunction((s) => !document.querySelector(s), field); await press(); await p.keyboard.type('A new one'); await p.click('.ask-say button:text-is("Undo")'); await p.waitForSelector('.ask-say:has-text("There is a new note in its place.")'); equal(await p.inputValue(field), 'A new one'); await onDisk('A new one');
    // One emptied, then another, and Undo pressed straight from there: first the one it stands for, then the other
    const id = (await p.getAttribute(field, 'data-key')).split(':')[1]; await p.evaluate(async () => { for (const { id: project } of (await (await fetch('/api/scholar/projects')).json()).projects) { const url = '/api/scholar/projects/' + project + '/notes', n = (await (await fetch(url)).json()).notes.find((x) => x.title === 'A new one'); if (n) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: n.kind, title: 'The other one', links: n.links, parentId: n.parentId }) }); } }); await onDisk('The other one'); equal(notesOnDisk().filter((f) => f.includes('title: The other one')).length, 1, 'one more');
    await p.reload(); await p.click('.ask-q:has-text("Did they fear writing?")'); await p.waitForFunction((s) => document.querySelectorAll(s).length === 2, field); const both = () => p.$$eval(field, (l) => l.map((x) => x.value).sort().join()), kept = (x, yes) => waitForCondition(() => notesOnDisk().some((f) => f.includes('title: ' + x)) === yes, x + ': ' + yes, 10000), item = (x) => p.locator(`${one}:has(textarea[data-key="evidence:${x}"])`), line = (x) => item(x).locator('textarea'), other = (await p.$$eval(field, (l) => l.map((x) => x.dataset.key.split(':')[1]))).find((x) => x !== id);
    await line(id).fill(''); await p.keyboard.press('Enter'); await kept('A new one', false); await p.waitForFunction(() => document.activeElement.textContent === 'Undo'); await line(other).fill(''); await p.hover('.ask-say button'); await p.mouse.down(); await kept('The other one', false); await p.waitForTimeout(200); await p.mouse.up(); await kept('A new one', true); await p.waitForSelector('.ask-say button:text-is("Undo")'); await p.waitForFunction((s) => document.querySelector(s)?.value === 'A new one', field);
    await p.click('.ask-say button:text-is("Undo")'); await kept('The other one', true); await p.waitForFunction((s) => document.querySelectorAll(s).length === 2, field); equal(await both(), 'A new one,The other one'); await item(other).hover(); await item(other).locator('.ask-off:text-is("Remove")').click(); await kept('The other one', false); await p.waitForFunction((s) => document.querySelectorAll(s).length === 1, one);
    await p.fill(field, ''); await p.keyboard.press('Enter'); await onDisk(SECOND_WORDS); await p.waitForFunction((s) => !document.querySelector(s), field);
    // Written, and taken away at once: Undo brings back what you had just written, in a note and in a claim's words
    for (const words of ['Written on the way', 'And anew']) { if (words === 'Written on the way') await press(); else await p.fill(field, ''); await p.keyboard.type(words); await p.hover(one); await p.click(one + ' .ask-off:text-is("Remove")'); await p.waitForFunction((s) => !document.querySelector(s), one); await p.click('.ask-say button:text-is("Undo")'); await p.waitForSelector(field); equal(await p.inputValue(field), words); await onDisk(words); }
    await p.fill(field, ''); await p.keyboard.press('Enter'); await p.waitForFunction((s) => !document.querySelector(s), field); await p.hover(one); await p.click(one + ' .ask-off:text-is("Remove")'); await p.click('.ask-say button:text-is("Undo")'); await p.waitForSelector(one); equal([await p.locator(field).count(), await p.isVisible(one + ' .ask-off:text-is("Note")')], [0, true], 'no empty field stands open');
  });

  await check('a passage over two paragraphs keeps where it ends, and coming back lights those words and no others', async () => {
    await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&nohint#reader/t-phaedrus-2?at=${encodeURIComponent(BLOCK)}`, { timeout: 45000 });
    await p.waitForSelector(`[data-block="${BLOCK}"]`);
    const said = await p.evaluate(async (id) => {
      const { rangeOf } = await import('/ui/reader/offsets.js'), all = [...document.querySelectorAll('.column [data-block]')].filter((x) => x._text), a = all.find((x) => x.dataset.block === id), b = all[all.indexOf(a) + 1];
      const from = a._text.lastIndexOf(' ', a._text.length - 30) + 1, to = b._text.indexOf(' ', 25), r = document.createRange(), x = rangeOf(a, from, a._text.length), y = rangeOf(b, 0, to);
      a.scrollIntoView({ block: 'center' }); r.setStart(x.startContainer, x.startOffset); r.setEnd(y.endContainer, y.endOffset); getSelection().removeAllRanges(); getSelection().addRange(r);
      return { words: [a._text.slice(from), b._text.slice(0, to)], from, to, last: b.dataset.block };
    }, BLOCK);
    await p.waitForSelector('.reading-host .selbar:not([hidden])'); await p.click('.selbar .sel-more'); await p.click('.selbar button:has-text("Evidence")'); await p.fill('.ev-new', 'What goes on past the paragraph?'); await p.press('.ev-new', 'Enter'); await p.waitForSelector('.ev-pick', { state: 'detached' });
    const file = notesOnDisk().find((f) => f.includes(said.last)); ok(file, 'the paragraph it ends in is in the file'); ok(new RegExp(`start: ${said.from}\\b`).test(file) && new RegExp(`end: ${said.to}\\b`).test(file), file);
    const lit = () => p.waitForFunction(() => { const all = [...(CSS.highlights.get('page-came') || [])].map((r) => r.toString().replaceAll('\u00ad', '')); return all.length && all; }).then((x) => x.jsonValue()), back = async () => { await p.waitForFunction(() => location.hash.startsWith('#questions')); await p.waitForSelector('.ask-supports .ask-foot a'); await p.click('.ask-supports .ask-foot a'); };
    await p.click('.read-status button:has-text("Questions")'); await back(); equal(await lit(), said.words, 'the words you laid'); equal(await p.locator('.flash').count(), 0, 'and not the whole paragraph'); await p.waitForFunction(() => !CSS.highlights.get('page-came').size && !document.querySelector('.came'));
    await p.evaluate(() => { location.hash = '#questions/ms-essay'; }); await p.waitForSelector('.ask-q:has-text("Did they fear writing?")'); await p.click('.ask-q:has-text("Did they fear writing?")'); await p.click('.ask-side :text("Writing weakens memory.")'); await back(); equal(await lit(), [WORDS], 'one that stands within a paragraph too');
  });

  await check('with no draft in the archive, laid evidence opens in Questions from the confirmation and Ctrl+K, and links back to the Reader', async () => {
    const noDraftRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ev-nodraft-'));
    fs.cpSync(SEED, path.join(noDraftRoot, 'books', 'w-phaedrus'), { recursive: true });
    const s2 = await startRealServer({ archiveDir: noDraftRoot, keepArchive: true });
    try {
      const c2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(c2, s2);
      const p2 = await c2.newPage();
      p2.setDefaultTimeout(15000);
      p2.on('pageerror', (e) => errors.push(e.message));

      await p2.goto(`${s2.baseUrl}/ui/index.html?theme=mordant&nohint#reader/t-phaedrus-1?at=${encodeURIComponent(SECOND_BLOCK)}`, { timeout: 45000 });
      await selectInReader(p2, SECOND_BLOCK, SECOND_WORDS);
      await p2.keyboard.press('Shift+E');
      await p2.waitForSelector('.ev-pick');
      await p2.click('.ev-new');
      await p2.keyboard.type('Standalone question?');
      await p2.keyboard.press('Enter');
      await p2.waitForSelector('.ev-pick', { state: 'detached' });
      await p2.waitForSelector('.read-status button:has-text("Questions")');
      await p2.click('.read-status button:has-text("Questions")');
      await p2.waitForSelector('.ask-supports .ask-one blockquote');
      ok((await p2.textContent('.ask-side .on')).includes('Standalone question?'), 'standalone question opened');
      ok(!(await p2.textContent('.ask-side')).includes('null'), 'no stray null in sidebar');
      ok(!(await p2.textContent('.ask-main')).includes('null'), 'no stray null in main');
      ok((await p2.textContent('.ask-supports .ask-one blockquote')).includes(SECOND_WORDS), 'standalone evidence shown');

      // Book link opens back in Reader at the exact block
      await p2.click('.ask-supports .ask-one .ask-foot a');
      await p2.waitForSelector(`[data-block="${SECOND_BLOCK}"]`);

      // Later reachable from Reader via Ctrl+K -> Questions
      await p2.keyboard.press('Control+k');
      await p2.keyboard.type('questions');
      await p2.locator('[role=option]:has-text("Questions")').first().click();
      await p2.waitForSelector('.ask-supports .ask-one blockquote');
      ok((await p2.textContent('.ask-side .on')).includes('Standalone question?'), 'reachable later via Ctrl+K');

      // Now begin a draft ("Zeta essay"): Research stays reachable from the new draft's Questions screen
      await p2.evaluate(async () => {
        const { api, refresh } = await import('/ui/js/archive.js');
        await api('POST', '/api/manuscripts', { title: 'Zeta essay', kind: 'essay' });
        await refresh();
      });
      await p2.goto(`${s2.baseUrl}/ui/index.html?theme=mordant&nohint#questions/ms-zeta-essay`, { timeout: 45000 });
      await p2.waitForSelector('.ask-others a:has-text("Research")');
      await p2.click('.ask-others a:has-text("Research")');
      await p2.waitForSelector('.ask-supports .ask-one blockquote');
      ok((await p2.textContent('.ask-side .on')).includes('Standalone question?'), 'Research still reachable once a draft exists');
      await c2.close();
    } finally {
      await s2.stop(false);
      fs.rmSync(noDraftRoot, { recursive: true, force: true });
    }
  });

  await check('no page errors', () => equal(errors, [], 'page errors'));
} finally {
  await browser.close();
  await server.stop(false);
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(finish() ? 1 : 0);
