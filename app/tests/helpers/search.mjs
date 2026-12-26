// What the suites of Search share (ui-search, -passages and -places): four books, a note in a margin, an entry, a piece of yours, and a window over them.
import { authenticateContext, dressAll, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi } from '../ui-harness.mjs';

export const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

/** checks(t) does the checks, one after another: they are about one window. */
export async function searchSuite(checks) {
  const runner = createRunner();
  const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
  const post = (path, body) => fetch(srv.baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }).then((r) => r.json());
  const book = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Café Émigré', author: 'Zoë Müller', chapters: [{ title: 'One', body: ['The word anchorage is here once.', ...Array.from({ length: 150 }, (_, i) => `Paragraph ${i} speaks of a lantern on the quay, and says nothing more than that.`)] }, { title: 'Two', body: ['“Don’t,” she said, “touch the naïve heart.”'] }, { title: 'Four', body: ['The brigantine came in.', `${'Snow lay on the wall and nobody swept it. '.repeat(60)}There the brigantine lay. ${'Wind came over the wall, and nobody minded it. '.repeat(60)}`, 'It was the same brigantine.'] }, { title: 'Three', body: [`${'Grass grew along the wall and nobody cut it. '.repeat(60)}Then the peregrination began at noon. ${'Rain fell on the wall, and nobody minded it. '.repeat(60)}`, 'It is the same peregrination as before.'] }] }), 'cafe.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Lamps', author: 'Ada Wick', chapters: Array.from({ length: 230 }, (_, i) => ({ title: i === 220 ? 'The Lamps Go Out' : `Light ${i + 1}`, body: [`Lamp ${i + 1} is a lantern above the quay.`] })) }), 'lamps.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'World Scripts', author: 'N. Polyglot', chapters: [{ title: 'Four Scripts', body: ['Мой край родной и майский ветер.', '한국어 도서관과 바다.', '日本語の図書館とがっこうの本。', 'Ο λόγος και ἀλήθεια.'] }, { title: 'No Spaces', body: [`天体観測のはなし。${'お'.repeat(420)}`, `2. ${'う'.repeat(90)}天体観測${'え'.repeat(300)}`, `3. ${'か'.repeat(90)}天体観測${'き'.repeat(300)}`] }] }), 'scripts.epub');
  await post('/api/annotations', { textId: book.texts[0], block: `${book.texts[0]}:1`, start: 22, end: 41, quote: 'mark cut into stone', kind: 'note', note: 'A datum for the whole coast.' });
  await post('/api/memory', { title: 'Morning on the pier', body: 'Calm. The harbourmaster spoke of lanterns again.' });
  await post('/api/manuscripts', { title: 'Field Notes on Ice', kind: 'essay' });

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const rows = () => page.locator('#finder .fi-hit').evaluateAll((all) => all.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
  const type = async (text) => { if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k'); await page.locator('#finder input').fill(text); if (text.trim().length === 1) await page.waitForTimeout(100); /* one letter waits for a second; anything longer is busy at once */ await page.waitForSelector('.fi-list[aria-busy=false]'); return rows(); };
  const seen = () => page.locator('.fi-see').innerText();
  /** What was found: not the row that offers a note of that name when nothing was. */
  const found = async (text) => { const got = await type(text); return await page.locator('.fi-none').count() ? [] : got; };

  try {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library');
    await dressAll(page); // some checks below put the page in other themes by hand, and count the themes whose sheets are on it
    await checks({ check: runner.check, srv, browser, page, pageErrors, post, book, rows, type, seen, found });
    await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
  } finally { await browser.close(); await srv.stop(); }
  process.exit(runner.finish() ? 1 : 0);
}
