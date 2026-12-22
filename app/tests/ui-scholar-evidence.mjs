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
    await p.waitForSelector('.selbar:not([hidden]) button:has-text("Evidence")');
    await p.click('.selbar button:has-text("Evidence")');

    await p.waitForSelector('.ev-pick');
    equal(await p.getAttribute('.ev-side[data-side="supports"]', 'aria-checked'), 'true', 'defaults to For');
    await p.fill('.ev-note', 'Thamus warns Theuth');
    await p.click('.ev-row.ev-c:has-text("Writing weakens memory.")');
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
    // Open via keyboard shortcut 'e'
    await p.keyboard.press('e');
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
    await p.click('.selbar button:has-text("Evidence")');
    await p.waitForSelector('.ev-pick');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.ev-pick', { state: 'detached' });

    await selectInReader(p, SECOND_BLOCK, SECOND_WORDS);
    await p.click('.selbar button:has-text("Evidence")');
    await p.waitForSelector('.ev-pick');
    await p.fill('.ev-new', 'Can writing preserve memory?');
    await p.press('.ev-new', 'Enter');
    await p.waitForSelector('.ev-pick', { state: 'detached' });
    await p.click('.read-status button:has-text("Questions")');
    await p.waitForSelector('.ask-supports .ask-one blockquote');
    ok((await p.textContent('.ask-side .on')).includes('Can writing preserve memory?'), 'new question opened directly');
  });

  await check('no page errors', () => equal(errors, [], 'page errors'));
} finally {
  await browser.close();
  await server.stop(false);
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(finish() ? 1 : 0);
