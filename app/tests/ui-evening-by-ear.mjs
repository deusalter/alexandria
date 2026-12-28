// A whole evening by keyboard and by ear: open the app, find a book, read, mark and remark, look up a word, write with a
// quotation, ask an agent (a stand-in) and take or refuse it, step back, make a note, search, change the theme and export
// to Word. Nothing is clicked and nothing is looked at. It fails when something loses its name, says nothing for a key
// that did something, or says it twice.
//
//   node tests/ui-evening-by-ear.mjs          checks
//   node tests/ui-evening-by-ear.mjs --say    also prints every press and all that is heard
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOCK_AGENTS, authenticateContext, createRunner, launchBrowser, makeSse, patient, startRealServer } from './ui-harness.mjs';
import { EAR, listen, twice } from './ear.mjs';
import { ownTime, pass } from './helpers/time.mjs';

const BOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');
const { check, finish } = createRunner(), heard = [], wrong = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-evening-'));
for (const b of ['w-phaedrus', 'w-moby-dick', 'w-frankenstein']) fs.cpSync(path.join(BOOKS, b), path.join(dir, 'books', b), { recursive: true });
fs.mkdirSync(path.join(dir, 'memory', 'notes'), { recursive: true });
fs.writeFileSync(path.join(dir, 'memory', 'notes', 'Writing and memory.md'), 'What is written is not remembered.\n');
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser({ args: EAR });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', acceptDownloads: true });
await authenticateContext(context, srv); await ownTime(context);
const page = await context.newPage(), errors = [], downloads = [];
page.setDefaultTimeout(patient(15000));
page.on('pageerror', (e) => errors.push(e.message));
page.on('download', (d) => downloads.push(d.suggestedFilename()));

// The stand-ins: what an agent would answer. No program on this computer is run.
const sse = (events) => ({ contentType: 'text/event-stream', body: makeSse(events.map(([event, data]) => ({ event, data }))) });
await page.route('**/api/agents', (r) => r.fulfill({ json: MOCK_AGENTS }));
await page.route('**/api/summon', (r) => r.fulfill(sse([['delta', { text: 'Writing only reminds you of what you already knew.' }],
  ['done', { summon: { id: 'sm-evening', agent: 'claude', question: 'What does this mean?', answer: 'Writing only reminds you of what you already knew.', date: '2026-12-22T21:00:00.000Z' } }]])));
await page.route('**/suggestions/ask', (r) => r.fulfill(sse([['started', { pieces: 1 }],
  ['suggestion', { suggestion: { id: 's-0001', agent: 'claude', date: '2026-12-22T21:00:00.000Z', asked: 'tighten this', chapter: 1, kind: 'wordy', why: 'Fewer words.', state: 'open', before: 'Writing ', words: 'is said to weaken', after: ' memory.', at: 8, instead: 'weakens' }, gone: [] }],
  ['done', { added: 1, dropped: 0 }]])));

const ear = await listen(page);
// How long nothing more must come before a step is over. patient() is for waiting on something that must come; this is not.
const QUIET = { quiet: 600, most: 8000 };

// One thing done. `says` must be among what is then heard; with nothing to say, `says` is left out.
function note(what, lines, says) {
  heard.push(what, ...lines.map((l) => '    ' + l));
  for (const l of lines) if (/\(no name\)|, generic$/.test(l)) wrong.push(`${what}: something without a name: ${l}`);
  for (const d of twice(lines.filter((l) => l.startsWith('¶') && !l.startsWith('¶ (unheard)')))) wrong.push(`${what}: said twice: ${d}`);
  if (lines.some((l, i) => i > 0 && l === lines[i - 1])) wrong.push(`${what}: the same line again and again: ${lines.find((l, i) => i > 0 && l === lines[i - 1])}`);
  for (const s of [says].flat().filter(Boolean)) if (!lines.some((l) => s.test(l))) throw new Error(`${what}: never heard ${s}. Heard: ${lines.join(' | ') || 'nothing'}`);
  return lines;
}
async function press(key, says, more, real = false) {
  const kept = ear.kept.length, lines = await ear.press(key, { ...QUIET, real });
  if (more && !lines.some((l) => more.test(l))) lines.push(...await said(more, real));
  return note(`You press ${key}.${ear.kept.length > kept ? ' (Your screen reader keeps this key until you are in focus mode.)' : ''}`, lines, says);
}
// Waits for something that comes from the server, and then for quiet.
async function said(until, real = false) {
  const lines = [];
  for (const end = Date.now() + patient(10000); ;) {
    lines.push(...await ear.said({ ...QUIET, real }));
    if (!until || lines.some((l) => until.test(l)) || Date.now() > end) return lines;
  }
}
async function type(words, says, more) {
  await page.keyboard.type(words);
  return note(`You type “${words}”.`, await said(more), says);
}
// Tab until it says so, as one does who is looking for a button.
async function tabTo(says, most = 30, key = 'Tab') {
  for (let i = 0; i < most; i++) if ((await press(key)).some((l) => says.test(l))) return;
  throw new Error(`${key} never reached ${says}`);
}
const arrive = async (what, says, until) => note(what, await said(until), says);
const rest = () => pass(page, 900);

await check('the library and a book: found, opened and read by ear', async () => {
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint`);
  await page.waitForSelector('#main :is(button, a, [role="listbox"])');
  await arrive(`The app opens. The window is called “${await page.title()}”.`);
  await press('Tab', /Skip to the page, button/);
  await press('Control+k', /Search, dialog › Search, combobox/);
  await type('phaedrus', /Phaedrus Plato/, /Phaedrus Plato/);
  await rest();
  await press('Enter', /Reader · Phaedrus/, /Reader · Phaedrus/);
  // With motion on the page slides, and where you are is said once it has come to rest: that takes its own time.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Letters that come meanwhile set the page anew where it was, so first none have come for a while.
  await page.evaluate(() => new Promise((done) => { let last = Date.now(); document.fonts.addEventListener('loadingdone', () => { last = Date.now(); }); const look = () => { if (document.fonts.status === 'loaded' && Date.now() - last > 1500) done(); else setTimeout(look, 50); }; look(); }));
  const from = await page.locator('.read-n').textContent(), turned = await press('Space', /Page \d+ of \d+/, /Page \d+ of/, true);
  await page.waitForTimeout(900);
  const now = await page.locator('.read-n').textContent();
  if (now === from || !turned.some((l) => new RegExp(`Page ${now}(\\D|$)`).test(l))) throw new Error(`turned from ${from} to ${now}, and heard ${turned.join(' | ')}`);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await press('Alt+c', /Contents, complementary › .*combobox/);
  await press('ArrowDown', /PHAEDRUS \d+, option/);
  await press('Enter', /PHAEDRUS, heading/);
  await press('Space', /Page \d+ of \d+/);
  await press('Alt+[', /INTRODUCTION, heading/i);
});

await check('a sentence marked, remarked on and asked about, and a word looked up', async () => {
  await press('Alt+j', /¶ .{20,}/);
  await press('Alt+m', /Marked\./);
  await press('Alt+n', /Your note, textbox, on “/);
  await type('Memory and writing.');
  await rest();
  await press('Escape', /, paragraph/);
  await press('Alt+b', /Bookmarked\./);
  await press('Alt+a', /Ask, dialog › Your question, textbox/);
  await type('What does this mean?');
  await press('Enter', /Claude Code: Writing only reminds you/, /Claude Code: /);
  await press('Escape');
  await press('Alt+w', /Look up, complementary › Word to look up, textbox/);
  await type('invention');
  await press('Enter', /invention, noun, .+ meanings\./, /invention, /);
  await press('Escape');
});

await check('a page written with a quotation, and an agent’s edit heard, taken, stepped back and left', async () => {
  await press('Alt+3', /Studio/, /Text, textbox/);
  await press('ArrowUp', /Title, textbox/);
  await type('On forgetting');
  await press('Tab', /Text, textbox/);
  await press('Tab', /Kind, radiogroup › Novel, radio/);
  await press('ArrowRight', /Essay, radio, chosen/);
  await tabTo(/Title, textbox/, 2, 'Shift+Tab');
  if ((await press('Enter', /The manuscript, textbox/, /The manuscript, textbox/)).concat(await said()).some((l) => /Its name/.test(l))) wrong.push('the name was said, and the caret is in the text');
  await press('Control+Home', /Its name/);
  await type('Forgetting');
  await press('Enter');
  await type('Writing is said to weaken memory. ');
  await rest();
  await press('Alt+b', /Title or words, combobox/);
  await type('phaed', /Phaedrus Plato, option/);
  await press('Enter', /Phaedrus, INTRODUCTION, article/, /Phaedrus, .+, article/);
  await rest();
  await press('Alt+q', [/The manuscript, textbox/, /Quoted from Phaedrus: “/], /Quoted from/);
  await rest();
  await press('Alt+g', /Edits, group › What to look for, textbox/);
  await tabTo(/Ask, button/, 3);
  await press('Enter', /Claude Code made 1 suggestion/, /made 1 suggestion/);
  await rest();
  // From the name, which says itself too: the suggestion is what stands.
  await press('Control+Home');
  await press('Alt+n', /Claude Code, 1 of 1: “is said to weaken” would become “weakens”\. Fewer words\. .+ takes it, .+ leaves it\./);
  const stands = await page.locator('#say').textContent();
  if (!/1 of 1/.test(stands)) throw new Error(`the suggestion was spoken over by “${stands}”`);
  await press('Alt+t', /Taken\. No more suggestions\./);
  await press('Control+z', /Undone\. Claude Code, 1 of 1/);
  await press('Alt+l', /Left as it was\./);
});

await check('a note that links to the page, a search, another theme, and the draft as Word', async () => {
  await press('Alt+4', /Today, textbox/); // you can write in today at once
  await rest();
  await press('Escape'); // out of it, and the letters are keys again
  if ((await press('n', /Name of the note, textbox/)).includes('¶ Notes')) wrong.push('the place you are in was said again');
  await type('Forgetting and writing');
  await press('Enter', /Your words, textbox/);
  await type('See [[On forgetting]] and [[Writing', /Writing and memory\. 1 of 1\./, /1 of 1/);
  await press('Enter', /Linked to Writing and memory\./);
  await rest();
  await press('Escape', /Forgetting and writing, group/);
  await press('Control+k', /Search, dialog › Search, combobox/);
  await type('forgetting', /option/, /option/);
  await press('ArrowDown', /option, chosen/);
  await press('Escape');
  await press('Alt+t', /¶ Theme: /, /¶ Theme: /);
  await press('Alt+3', /Studio · On forgetting/, /The manuscript, textbox/);
  await rest();
  await press('Control+e', /Export/, /Export/);
  await rest();
  await tabTo(/Page, slider, .*page .* of /, 3);
  await tabTo(/Save as, radiogroup › .*radio/);
  await press('ArrowRight', /E-book, radio, chosen/);
  await press('ArrowRight', /Word, radio, chosen/);
  await rest();
  await tabTo(/Save, button/);
  await press('Enter', /Saved .*\.docx/, /Saved /);
  if (!downloads.some((f) => f.endsWith('.docx'))) throw new Error('no Word file came: ' + downloads.join(', '));
});

await check('nothing was without a name, nothing was announced twice, and the page raised no error', async () => {
  if (wrong.length || errors.length) throw new Error([...wrong, ...errors].join('\n'));
});

// Printed when something failed as well, so that a run elsewhere shows what was heard.
await browser.close();
await srv.stop(false);
fs.rmSync(dir, { recursive: true, force: true });
const failed = finish();
if (failed || process.argv.includes('--say')) console.log(heard.slice(failed ? -60 : 0).join('\n'));
process.exit(failed ? 1 : 0);
