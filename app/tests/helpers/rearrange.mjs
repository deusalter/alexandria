// What the suites of what an agent lays out share (ui-rearrange, -folded and -answers): three books, a draft and an entry of yours,
// a page over them, and the ways to ask for something and to step back from it.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, lettersApart } from '../ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const BOOKS = [
  [
    'The Salt Road',
    'Ann Pell',
    ['The road begins at the harbour and ends where the salt was needed.', 'Nobody who walked it twice wrote about it once.'],
  ],
  [
    'A Winter Ledger',
    'Ivo Marsh',
    ['He entered the snow as a debt, and carried it forward.', 'In March the sum was struck out by the thaw.'],
  ],
  ['Letters to a Tide', 'Thomas Aldridge', ['Every coast begins with a mark cut into stone.', 'The sea has not agreed to any of them.']],
];
export const MINE = 'They counted us twice, and got two numbers.';
const post = (path, body) => send('POST', path, body);
const send = async (method, path, body) => {
  const res = await fetch(srv.baseUrl + path, {
    method,
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: ${await res.text()}`);
  return res.json();
};

/** checks(t) does the checks, one after another: they are about one window. */
export async function rearrangeSuite(checks) {
  try {
    srv = await startRealServer();
    for (const [title, author, body] of BOOKS) {
      const chapters = ['First', 'Second'].map(n => ({
        title: n + ' part of ' + title,
        body: [
          ...body,
          ...Array.from({ length: 40 }, (_, i) => `${n}, line ${i + 1}: set down so that the chapter is longer than a window is high.`),
        ],
      }));
      const res = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': title.replace(/ /g, '-') + '.epub' },
        body: createSampleEpub({ title, author, chapters }),
      });
      if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
    }
    const draft = (await post('/api/manuscripts', { title: 'On Being Counted', kind: 'essay' })).manuscript.id;
    const mine = (await post('/api/memory', { title: 'Tolls', body: MINE })).entry?.id;

    browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
    page.on('pageerror', e => errors.push(e.message));
    // From an empty page, so that the address is the only thing it goes by.
    const at = place => page.goto('about:blank').then(() => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`));
    await at('library');
    await page.waitForFunction(() => window.ALEXANDRIA?.works.length === 3);
    const have = await page.evaluate(async () => {
      const A = ALEXANDRIA,
        { api } = await import('/ui/js/archive.js');
      const books = await Promise.all(
        A.works.map(async w => {
          const got = await api('GET', `/api/works/${w.id}/texts?include=blocks`);
          return {
            id: w.id,
            title: w.title,
            texts: (got.texts || got).map(t => ({ id: t.id, blocks: t.blocks.map(b => ({ id: b.id, text: b.text })) })),
          };
        }),
      );
      return { books };
    });
    const book = title => have.books.find(b => b.title === title);
    const para = (title, words, t = 0) => book(title).texts[t].blocks.find(b => b.text.startsWith(words));
    const [road, ledger, tide] = [
      para('The Salt Road', 'Nobody'),
      para('A Winter Ledger', 'He entered'),
      para('Letters to a Tide', 'The sea'),
    ];

    /** An agent asks for something, as an answer or anything outside does. */
    const direct = (verb, params) =>
      page.evaluate(d => window.alexandria.direct([d]), { agent: 'claude', verb, target: {}, params, reason: 'You asked.' });
    const hash = () => page.evaluate(() => location.hash);
    // The Reader writes where you are on the page into its address.
    const is = want => page.waitForFunction(h => location.hash.split('?')[0] === h, want);
    const quiet = () => lettersApart(page); // a key pressed at once would be taken for typing
    const start = '#reader/' + book('A Winter Ledger').texts[0].id;
    const signed = async () => must((await page.textContent('#stamp .st-name')) === 'Claude Code', 'it is not signed');
    /** Step back, by its key: everything is where it was. */
    const stepBack = async (to, more = false) => {
      await quiet();
      await page.keyboard.press('Backspace');
      await page.waitForFunction(more => document.querySelector('#stamp').hidden !== more, more);
      await is(to);
    };

    await checks({ check: runner.check, srv, ctx, page, errors, post, send, at, book, road, ledger, tide, draft, mine, direct, hash, is, quiet, start, signed, stepBack });
    await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}
