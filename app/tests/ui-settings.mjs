import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const t = await openReader(), { check } = t.runner;
const go = (p, hash) => p.evaluate(hash => window.AX.go(hash), hash);
const book = '#reader/t-moby-dick-1';

await check('Look names the actual faces and the open page follows the Reader', async () => {
  const p = await t.page('#settings/look', { ready: '.look-lectern .look-words', query: '?theme=legenda&light=night&nohint' });
  equal(await p.locator('.set-nav a').allTextContents(), ['Look', 'Agents', 'Archive', 'About'], 'parts');
  const faces = p.locator('.set-face');
  equal(await faces.allTextContents(), ['Junicode', 'Alegreya', 'Bodoni Moda'], 'Legenda');
  const aligned = () => p.evaluate(() => [...document.querySelectorAll('.set-look .set-index .set-line')].every(line => {
    const [name, what] = line.children, a = name.getBoundingClientRect(), b = what.getBoundingClientRect();
    return a.top < b.bottom && b.top < a.bottom;
  }) && [...document.querySelectorAll('.set-face')].every(el => {
    const range = document.createRange(); range.selectNodeContents(el);
    return range.getBoundingClientRect().height < el.clientHeight;
  }));
  ok(await aligned(), 'two lines of choices in Legenda at 1280');
  ok(await p.locator('.set-look .choice button').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 17), 'the size of other settings');
  await p.click('.look[data-id=mordant]');
  await p.waitForSelector('.look[data-id=mordant][aria-checked=true]');
  equal(await faces.allTextContents(), ['Libre Caslon Text', 'Alegreya', 'Alegreya'], 'Mordant');
  await faces.first().click();
  await p.locator('.faces').getByRole('button', { name: 'Literata', exact: true }).click();
  const sample = p.locator('.look-lectern .look-words');
  ok(await sample.evaluate(x => getComputedStyle(x).fontFamily.includes('Literata')), 'the new reading face');
  await p.click('.choice [data-id=turn]');
  const dial = p.locator('.set-look .dial[data-k=size]');
  equal(await dial.getAttribute('aria-valuenow'), '20', 'default type size');
  await dial.locator('button', { hasText: '+' }).click();
  await dial.focus();
  await p.keyboard.press('ArrowUp');
  equal(await dial.getAttribute('aria-valuenow'), '22', 'type size raised via button and arrow key');
  equal(await p.locator('.looks').evaluate(el => el.style.getPropertyValue('--sample-size')), '22', 'open specimen reflects the new type size');
  await go(p, book); await p.waitForSelector('.book .blk');
  ok(await p.evaluate(() => AX.state.page.flow.type.turned), 'Reader opens in pages');
  equal(await p.evaluate(() => AX.state.page.flow.type.size), 22, 'Reader opens at the chosen type size');
  await p.click('.read-foot button:text-is("Type")');
  await p.waitForSelector('.type-sheet:not([hidden]) .dial[data-k=size]');
  equal(await p.locator('.type-sheet .dial[data-k=size]').getAttribute('aria-valuenow'), '22', 'Reader Type shows the same size');
  await p.locator('.type-sheet .dial[data-k=size] button', { hasText: '−' }).click();
  await go(p, '#settings'); await p.waitForSelector('.choice [data-id=turn][aria-checked=true]');
  equal(await p.locator('.set-look .dial[data-k=size]').getAttribute('aria-valuenow'), '21', 'Settings reflects size changed in Reader');
  await p.focus('.choice [data-id=turn]'); await p.keyboard.press('ArrowRight');
  await go(p, book); await p.waitForSelector('.book .blk');
  ok(!await p.evaluate(() => AX.state.page.flow.type.turned), 'Reader scrolls again');
});

await check('Keys opens where you were and every entry is reachable twelve at a time', async () => {
  const p = await t.page('#studio', { ready: '.page', query: '?nohint' });
  await go(p, '#settings/about'); await p.click('.set-about [href="#settings/keys"]');
  await p.waitForSelector('.set-sheet');
  equal(await p.innerText('.set-find h2'), 'Studio', 'where you were');
  const visible = p.locator('.set-sheet dl > div:visible');
  equal(await visible.count(), 12, 'first Studio page');
  const seen = await p.evaluate(() => {
    const all = [...document.querySelectorAll('.set-sheet dl > div')], seen = new Set();
    for (const place of document.querySelectorAll('.set-places button')) {
      place.click();
      const next = document.querySelector('.set-turn button:last-child');
      for (let i = 0; i < all.length; i++) {
        const visible = all.filter(el => el.getClientRects().length);
        if (!visible.length || visible.length > 12 || visible.some(el => seen.has(el))) throw Error(place.textContent);
        visible.forEach(el => seen.add(el));
        if (next.hidden) break;
        next.click();
      }
    }
    return [all.length, seen.size];
  });
  ok(seen[0] >= 99 && seen[0] === seen[1], 'shortcuts ' + seen);
  const field = p.getByPlaceholder('Find a shortcut');
  await field.fill('CHAPTER');
  const groups = await p.locator('.set-sheet section:visible h3').allTextContents();
  ok(groups.includes('Reader') && groups.includes('Studio'), 'cross-place search ' + groups);
  await field.fill('quote');
  equal(await visible.locator('dd').allTextContents(), ['Q'], 'the third page of Studio');
  await field.fill('no such shortcut');
  equal(await visible.count(), 0, 'nothing found');
  await p.locator('.set-places').getByText('Go', { exact: true }).click();
  equal(await field.inputValue(), '', 'choosing a place clears the search');
  await go(p, '#settings/backup'); await p.waitForSelector('.back:not([hidden])');
  equal(await p.innerText('.set-nav .on'), 'Archive', 'old backup address');
});

await check('Archive starts with backup and asks before bringing in a Zotero library', async () => {
  const p = await t.page('#settings/archive', { ready: '.back:not([hidden])' });
  equal(await p.locator('.set-line:visible .set-name').first().innerText(), 'Last backup', 'first line');
  equal(await p.getByText('Obsidian', { exact: true }).getAttribute('href'), '#human-memory/movein', 'Move in');
  const path = '/sample/Zotero', sent = [];
  await p.route('**/api/import/found?only=zotero', r => r.fulfill({ json: { zotero: [{ path }] } }));
  await p.route('**/api/import/found/bring', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { items: [] } }); });
  await p.getByText('Zotero', { exact: true }).click();
  await p.waitForSelector('.set-found button');
  equal(sent, [], 'only discovered');
  await p.click('.set-found button');
  await p.waitForFunction(() => location.hash === '#sources');
  equal(sent, [{ kind: 'zotero', path }], 'only the chosen library');
});

await check('Archive Holds counts both days and notes in folders together', async () => {
  fs.mkdirSync(path.join(t.dir, 'memory', 'yours'), { recursive: true });
  fs.writeFileSync(path.join(t.dir, 'memory', 'yours', '2026-12-20-day.md'), '---\nid: h-2026-12-20\ndate: 2026-12-20\ntitle: A Day\n---\n\nA day entry.\n');
  fs.mkdirSync(path.join(t.dir, 'memory', 'notes', 'Characters'), { recursive: true });
  fs.mkdirSync(path.join(t.dir, 'memory', 'notes', 'Places', 'Harbour'), { recursive: true });
  fs.writeFileSync(path.join(t.dir, 'memory', 'notes', 'Characters', 'One.md'), '# One\n\nFirst note.\n');
  fs.writeFileSync(path.join(t.dir, 'memory', 'notes', 'Places', 'Harbour', 'Two.md'), '# Two\n\nSecond note.\n');
  fs.writeFileSync(path.join(t.dir, 'memory', 'notes', 'Three.txt'), 'Third plain-text note.\n');
  fs.writeFileSync(path.join(t.dir, 'memory', 'notes', 'picture.png'), Buffer.from([137, 80, 78, 71]));
  const p = await t.page('#settings/archive', { ready: '.back:not([hidden])' });
  await p.waitForFunction(() => {
    const row = [...document.querySelectorAll('.set-line')].find(el => el.querySelector('.set-name')?.textContent === 'Holds');
    return row && /\b4 notes\b/.test(row.querySelector('.set-what')?.textContent || '');
  });
  const health = await p.evaluate(() => fetch('/api/health', { headers: { 'X-Alexandria-Token': localStorage.getItem('alexandria.token') } }).then(r => r.json()));
  equal([health.counts.memory, health.counts.notes], [1, 3], 'health counts days and folder notes separately');
});

await check('cached textZoom tracks root font-size changes immediately and Look draws all eleven skins and active line', async () => {
  const p = await t.page('#settings/look', { ready: '.look-lectern i svg', query: '?theme=proof&light=night&nohint' });
  const got = await p.evaluate(async () => {
    const { textZoom } = await import('/ui/js/scale.js');
    const z1 = textZoom();
    document.documentElement.style.fontSize = '200%';
    const z2 = textZoom();
    document.documentElement.style.fontSize = '';
    const z3 = textZoom();
    const cards = [...document.querySelectorAll('.looks .look')];
    const grounds = cards.filter(c => c.style.getPropertyValue('--ground').trim()).length;
    const hasLine = Boolean(document.querySelector('.looks .look-lectern i svg'));
    return { z1, z2, z3, count: cards.length, grounds, hasLine };
  });
  equal([got.z1, got.z2, got.z3], [1, 2, 1], 'textZoom tracks inline font-size synchronously');
  equal([got.count, got.grounds, got.hasLine], [11, 11, true], 'all 11 theme cards skinned and active line drawn');
});

await check('Settings pages draw theme hand rules, tuck rare items behind keyboard-reachable More, and never clip at 1280x800', async () => {
  const p = await t.page('#settings/agents', { ready: '.set-agents .set-rule svg', query: '?theme=mordant&light=day&nohint' });
  await p.route('**/api/agents**', r => r.fulfill({
    json: [
      { id: 'claude', installed: true, signedIn: true, version: '2.1.4', today: { count: 2, large: 0, label: '2 questions' }, models: [{ id: 'haiku', label: 'Haiku' }, { id: 'sonnet', label: 'Sonnet' }] },
      { id: 'codex', installed: true, signedIn: true, version: '0.42.0', models: [] },
      { id: 'antigravity', installed: false, signedIn: false },
    ],
  }));
  await p.route('**/api/mcp/external**', r => r.fulfill({
    json: {
      available: true,
      readable: { summary: '1 book' },
      agents: [
        { id: 'claude', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'codex', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'antigravity', installed: false, connected: false, scope: 'off', projects: [] },
      ],
    },
  }));
  for (const [theme, light] of [['mordant', 'day'], ['proof', 'night'], ['legenda', 'day']]) {
    await p.evaluate(async ([th, li]) => {
      const { wear } = await import('/ui/js/themes.js');
      wear(th, li);
    }, [theme, light]);
    for (const part of ['agents', 'archive', 'backup', 'keys', 'about']) {
      await go(p, '#settings/' + part);
      await p.waitForSelector('.set-part .set-rule svg');
      const m = await p.evaluate(() => {
        const scroller = document.querySelector('.page.settings > .scroller');
        const rules = document.querySelectorAll('.set-part .set-rule svg').length;
        const overflow = scroller ? scroller.scrollWidth - scroller.clientWidth : 0;
        const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return { rules, overflow, docOverflow };
      });
      ok(m.rules >= 1, `${theme}/${light} ${part} draws theme hand rule`);
      equal([m.overflow, m.docOverflow], [0, 0], `${theme}/${light} ${part} has no horizontal clipping`);
    }
  }
  await go(p, '#settings/agents');
  await p.waitForSelector('.set-agents .set-more > summary');
  const summary = p.locator('.set-agents .set-more > summary');
  ok(!(await p.locator('.set-agents .set-more').evaluate(el => el.open)), 'rare Changes starts tucked behind More');
  await summary.focus();
  await p.keyboard.press('Enter');
  ok(await p.locator('.set-agents .set-more').evaluate(el => el.open), 'More opens by keyboard Enter');
  ok(await p.locator('.set-agents .set-more button', { hasText: 'Open the list' }).isVisible(), 'Changes button visible inside More');
});

await check('Settings Look fits cleanly at 1920x1080 without wrapping or cutting off lines in every theme', async () => {
  const p = await t.page('#settings/look', { ready: '.look-lectern .look-words', query: '?theme=fairsheet&light=day&nohint' });
  await p.setViewportSize({ width: 1920, height: 1080 });
  for (const theme of ['mordant', 'legenda', 'proof', 'fairsheet', 'glossa', 'tacet', 'selvedge', 'habitus', 'engine', 'zwischenraum', 'lucubration']) {
    await p.evaluate(async (th) => {
      const { wear } = await import('/ui/js/themes.js');
      wear(th, 'day');
    }, theme);
    await p.waitForFunction((th) => document.documentElement.dataset.theme === th, theme);
    const m = await p.evaluate(() => {
      const scroller = document.querySelector('.page.settings > .scroller');
      const sr = scroller.getBoundingClientRect();
      const look = document.querySelector('.set-look').getBoundingClientRect();
      const groups = [...document.querySelectorAll('.set-look .set-together')];
      // A line is one row: its name, and what is chosen of it across from it, in letters of one size.
      const wrapped = groups.length !== 2 || Math.abs(groups[0].getBoundingClientRect().top - groups[1].getBoundingClientRect().top) > 2 || [...document.querySelectorAll('.set-look .set-index .set-line')].some(line => {
        const [name, what] = line.children, a = name.getBoundingClientRect(), b = what.getBoundingClientRect(), chosen = what.querySelector('.choice button, .set-face, .dial-v');
        return !(a.top < b.bottom && b.top < a.bottom) || Math.abs(parseFloat(getComputedStyle(name).fontSize) - parseFloat(getComputedStyle(chosen).fontSize)) > 1;
      });
      const last = [...document.querySelectorAll('.set-look .set-line')].at(-1)?.getBoundingClientRect();
      return {
        lookW: Math.round(look.width),
        scrollerW: Math.round(sr.width),
        overflowY: Math.round(scroller.scrollHeight - scroller.clientHeight),
        lastBottom: last ? Math.round(last.bottom) : 0,
        scrollerBottom: Math.round(sr.bottom),
        wrapped,
      };
    });
    ok(m.lookW >= m.scrollerW - 64, `${theme}: Look uses full width (${m.lookW} vs ${m.scrollerW})`);
    ok(!m.wrapped, `${theme}: no wrapped row in Look at 1920x1080`);
    ok(m.overflowY <= 2 && m.lastBottom <= m.scrollerBottom, `${theme}: Look fits inside 1920x1080 (${JSON.stringify(m)})`);
  }
});

await check('Look at 1280x800: every line of the index is in the window, name and choices clear of each other, in every theme', async () => {
  const p = await t.page('#settings/look', { ready: '.look-lectern .look-words', query: '?theme=mordant&light=day&nohint' });
  for (const theme of ['mordant', 'legenda', 'proof', 'fairsheet', 'glossa', 'tacet', 'selvedge', 'habitus', 'engine', 'zwischenraum', 'lucubration']) {
    await p.evaluate(async (th) => { (await import('/ui/js/themes.js')).wear(th, 'day'); }, theme);
    await p.waitForFunction((th) => document.documentElement.dataset.theme === th, theme);
    await p.waitForTimeout(150);
    const m = await p.evaluate(() => {
      const scroller = document.querySelector('.page.settings > .scroller').getBoundingClientRect();
      const lines = [...document.querySelectorAll('.set-look .set-index .set-line')];
      const left = (s) => Math.round(document.querySelector(s).getBoundingClientRect().left), right = (s) => Math.round(document.querySelector(s).getBoundingClientRect().right);
      const columns = [...document.querySelectorAll('.set-look .set-index')].map(c => { const b = c.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; });
      // Where the words of the last choice of a line end, which is what the eye sees as its edge.
      const ends = [...document.querySelectorAll('.set-look .set-index')].map(c => [...c.querySelectorAll('.set-what')].map(w => { const last = [...w.querySelectorAll('.choice button, .set-face, .dial button')].at(-1), r = document.createRange(); r.selectNodeContents(last); return Math.round(r.getBoundingClientRect().right); }));
      return {
        edges: [columns, [[left('.look-lectern'), right('.look-lectern')], [left('.look-case'), right('.look-case')]]],
        ragged: ends.filter(e => Math.max(...e) - Math.min(...e) > 2),
        names: lines.map(line => line.firstElementChild.textContent),
        below: lines.filter(line => line.getBoundingClientRect().bottom > scroller.bottom + 1).map(line => line.firstElementChild.textContent),
        over: lines.filter(line => { const [name, what] = line.children, a = name.getBoundingClientRect(), b = what.getBoundingClientRect(); return a.right > b.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1; }).map(line => line.firstElementChild.textContent),
      };
    });
    equal(m.names, ['Light', 'Read', 'Type size', 'Reading', 'Writing', 'Names and buttons', 'Navigation', 'Bar beside chosen words', 'Opens at'], theme + ': the nine lines');
    equal(m.below, [], theme + ': none below the window');
    m.edges[0].forEach((column, i) => column.forEach((x, j) => ok(Math.abs(x - m.edges[1][i][j]) <= 2, `${theme}: the index stands in the columns above it (${JSON.stringify(m.edges)})`)));
    equal(m.ragged, [], theme + ': one right edge for the choices of a column');
    equal(m.over, [], theme + ': no name under its choices');
  }
});

await check('local system font picker hides macOS dot-prefixed private UI fonts and quotes names cleanly', async () => {
  const p = await t.page('#settings/look', { ready: '.look-lectern .look-words' });
  const got = await p.evaluate(async () => {
    const orig = window.queryLocalFonts;
    window.queryLocalFonts = async () => [
      { family: '.AppleSystemUIFont' },
      { family: '.SF NS' },
      { family: '.New York' },
      { family: 'Hoefler Text' },
      { family: 'Hoefler Text' },
      { family: 'Baskerville' },
      { family: 'Iowan Old Style' },
    ];
    try {
      const { localFamilies } = await import('/ui/js/private-face.js');
      return await localFamilies();
    } finally {
      window.queryLocalFonts = orig;
    }
  });
  equal(got, [
    { name: 'Baskerville', family: '"Baskerville"' },
    { name: 'Hoefler Text', family: '"Hoefler Text"' },
    { name: 'Iowan Old Style', family: '"Iowan Old Style"' },
  ], 'private macOS dot-prefixed fonts are omitted and family names use clean CSS string quotes');
});

await check('Look lectern fills with real paragraphs, shows chapter opening, real mark only, whole-line fade, and book/page foot across all 11 themes', async () => {
  // 1. Empty archive (no books yet): welcome Divine Comedy seed with its single built-in mark and p. 1 foot.
  const emptyPage = await t.page('#settings/look', {
    w: 1920,
    h: 1080,
    ready: '.look-lectern .look-words mark.hl',
    query: '?theme=proof&light=night&nohint',
    init: () => {
      const real = window.fetch;
      window.fetch = (u, o) => {
        const url = String(u?.url ?? u);
        if (url.includes('/api/texts/')) return Promise.resolve(Response.json({ error: 'Chapter not found.' }, { status: 404 }));
        return real.call(window, u, o);
      };
    },
  });
  const emptyCheck = await emptyPage.evaluate(() => ({
    text: document.querySelector('.look-lectern .look-words')?.textContent || '',
    footBook: document.querySelector('.look-lectern .look-foot-book')?.textContent || '',
    footPg: document.querySelector('.look-lectern .look-foot-pg')?.textContent || '',
    marks: document.querySelectorAll('.look-lectern mark.hl').length,
  }));
  ok(emptyCheck.text.includes('Midway upon the journey') && emptyCheck.text.includes('So bitter is it'), `welcome fallback fills beyond 6 lines with real seed stanzas: ${JSON.stringify(emptyCheck)}`);
  equal(emptyCheck.footBook, 'The Divine Comedy', 'welcome fallback foot shows book title');
  ok(/\bp\.\s*1\b/.test(emptyCheck.footPg), 'welcome fallback foot shows p. 1');
  equal(emptyCheck.marks, 1, 'welcome fallback may show one mark');

  // 2. Real book without a user mark (Moby-Dick): fills card, NO invented mark, all 11 themes draw chapter opening & whole-line fade.
  const p = await t.page(book, { w: 1920, h: 1080, ready: '.book .blk', query: '?theme=proof&light=night&nohint' });
  await go(p, '#settings/look');
  await p.waitForSelector('.look-lectern .look-words > span');
  for (const theme of ['mordant', 'proof', 'legenda', 'glossa', 'zwischenraum', 'habitus', 'engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration']) {
    await p.evaluate(async (th) => {
      window.AX.userSetTheme(th, { quiet: true });
      window.AX.setLight(th === 'proof' || th === 'lucubration' ? 'night' : 'day', { transient: true });
    }, theme);
    await p.waitForFunction((th) => {
      const o = document.querySelector('.look-head > .opens');
      return document.documentElement.dataset.theme === th && o && o._theme === th && !!o._key;
    }, theme, { timeout: 8000 });
    await p.waitForTimeout(140);
    const m = await p.evaluate(() => {
      const lec = document.querySelector('.look-lectern');
      const words = lec.querySelector('.look-words');
      const foot = lec.querySelector('.look-foot');
      const wr = words.getBoundingClientRect();
      const fr = foot.getBoundingClientRect();
      const lr = lec.getBoundingClientRect();
      let clipped = false;
      const seenTops = [];
      const rg = document.createRange();
      const tw = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
      for (let n; (n = tw.nextNode());) {
        if (!n.nodeValue.trim()) continue;
        rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) {
          if (r.width < 1 || r.height < 1) continue;
          if (r.top < wr.bottom - 1 && r.bottom > wr.bottom + 2) clipped = true;
          if (r.bottom <= wr.bottom + 1.5 && !seenTops.some(t => Math.abs(t - r.top) < 8)) seenTops.push(r.top);
        }
      }
      return {
        lines: seenTops.length,
        clipped,
        hasMask: Boolean(words.style.maskImage || words.style.webkitMaskImage),
        marks: lec.querySelectorAll('mark.hl').length,
        footBook: lec.querySelector('.look-foot-book')?.textContent || '',
        footPg: lec.querySelector('.look-foot-pg')?.textContent || '',
        footFits: fr.bottom <= lr.bottom + 1,
        hasOpens: (lec.querySelector('.look-head > .opens')?.children.length || 0) > 0,
      };
    });
    ok(m.lines >= 4, `${theme}: lectern fills card (${JSON.stringify(m)})`);
    ok(!m.clipped, `${theme}: lectern cuts cleanly at a whole line (${JSON.stringify(m)})`);
    ok(m.hasMask, `${theme}: lectern fades the last whole line when overflowing`);
    equal(m.marks, 0, `${theme}: must not invent a highlight on the person's book when they have no mark`);
    if (theme === 'glossa') equal(m.hasOpens, false, 'glossa: stays quiet in Settings lectern without a stray frame');
    else ok(m.hasOpens, `${theme}: chapter opening is drawn in the lectern`);
    ok(m.footBook.includes('Moby') && /\bp\.\s*\d+/.test(m.footPg) && m.footFits, `${theme}: foot shows book and page (${JSON.stringify(m)})`);
  }

  // 3. Dialogue (short paragraphs kept consecutively + saved place on a short paragraph + real user mark shown),
  //    a poem (one line per block kept consecutively without dropping short lines), and a scan-only picture PDF (falls back to Divine Comedy, never showing app notice).
  const fidelity = await p.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    const savedWorks = A.works.slice(), savedTexts = A.texts.slice(), savedAnns = A.annotations.slice();
    const origLoadText = A.loadText, origLoadWorkTexts = A.loadWorkTexts;
    const extraWorks = [
      { id: 'w-ferry', title: 'The Ferry', short: 'The Ferry', passages: [], toc: [{ textId: 't-ferry-1', label: 'Chapter 1', chars: 500 }], anchorTexts: ['t-ferry-1'] },
      { id: 'w-poem', title: 'Harbour Lines', short: 'Harbour Lines', passages: [], toc: [{ textId: 't-poem-1', label: 'I', chars: 400 }], anchorTexts: ['t-poem-1'] },
      { id: 'w-scan', title: 'Old Atlas Scan', short: 'Old Atlas Scan', passages: [], scanned: true, hasTextLayer: false, toc: [{ textId: 't-scan-1', label: 'Pages', chars: 110 }], anchorTexts: ['t-scan-1'] },
      { id: 'w-reading-in', title: 'Incoming Book', short: 'Incoming Book', passages: [], filled: 0.4, toc: [{ textId: 't-reading-in-1', label: 'One', chars: 200 }], anchorTexts: ['t-reading-in-1'] },
    ];
    const extraTexts = [
      {
        id: 't-ferry-1', workId: 'w-ferry', n: 1, title: 'Chapter 1', _blocksLoaded: true, footnotes: [],
        blocks: [
          { id: 't-ferry-1:1', kind: 'p', text: '“Did the ferry come?”' },
          { id: 't-ferry-1:2', kind: 'p', text: '“No.”' },
          { id: 't-ferry-1:3', kind: 'p', text: '“Not at all?”' },
          { id: 't-ferry-1:4', kind: 'p', text: '“Not once.”' },
          { id: 't-ferry-1:5', kind: 'p', text: 'The keeper shut the ledger and laid the brass key beside the lamp.' },
          { id: 't-ferry-1:6', kind: 'p', text: '“Then he lied.”' },
          { id: 't-ferry-1:7', kind: 'p', text: '“He did.”' },
        ],
      },
      {
        id: 't-poem-1', workId: 'w-poem', n: 1, title: 'I', _blocksLoaded: true, footnotes: [],
        blocks: [
          { id: 't-poem-1:1', kind: 'verse', text: 'Salt.' },
          { id: 't-poem-1:2', kind: 'verse', text: 'Gray water.' },
          { id: 't-poem-1:3', kind: 'verse', text: 'A bell rings from the outer shoal,' },
          { id: 't-poem-1:4', kind: 'verse', text: 'And the tide turns.' },
        ],
      },
      {
        id: 't-scan-1', workId: 'w-scan', n: 1, title: 'Pages', _blocksLoaded: true, footnotes: [],
        blocks: [
          { id: 't-scan-1:1', kind: 'p', text: 'This PDF appears to be scanned pages with no text layer. View the original pages alongside to read it.' },
          { id: 't-scan-1:2', kind: 'pdf-page', text: '' },
        ],
      },
      {
        id: 't-reading-in-1', workId: 'w-reading-in', n: 1, title: 'One', _blocksLoaded: true, footnotes: [],
        blocks: [{ id: 't-reading-in-1:1', kind: 'p', text: 'A chapter whose book is still being read in.' }],
      },
    ];
    const byExtra = new Map([...extraWorks, ...extraTexts].map(x => [x.id, x]));
    A.works.push(...extraWorks);
    A.texts.push(...extraTexts);
    A.reindex();
    A.loadText = async (id, opts) => (byExtra.has(id) ? byExtra.get(id) : origLoadText(id, opts));
    A.loadWorkTexts = async (workId) => {
      const own = extraTexts.filter(t => t.workId === workId);
      return own.length ? own : origLoadWorkTexts(workId);
    };

    const visitLook = async () => {
      window.AX.go('#settings/about');
      await new Promise(r => setTimeout(r, 40));
      window.AX.go('#settings/look');
      await new Promise(r => setTimeout(r, 180));
      const spans = [...document.querySelectorAll('.look-lectern .look-words > span')].map(s => s.textContent);
      const marks = [...document.querySelectorAll('.look-lectern mark.hl')].map(m => m.textContent);
      const footBook = document.querySelector('.look-lectern .look-foot-book')?.textContent || '';
      return { spans, marks, footBook };
    };

    try {
      // Dialogue from start (no user mark) -> keeps "No.", "Not at all?", "Not once." in order, 0 marks
      window.AX.store.set('last.reader', 't-ferry-1', { immediate: true });
      window.AX.store.set('place.w-ferry', null, { immediate: true });
      const dlgStart = await visitLook();

      // Dialogue starting on short paragraph "No." + real user mark on "The keeper shut the ledger"
      window.AX.store.set('place.w-ferry', { textId: 't-ferry-1', block: 't-ferry-1:2' }, { immediate: true });
      A.annotations.push({ id: 'ann-ferry-1', workId: 'w-ferry', textId: 't-ferry-1', quote: 'The keeper shut the ledger' });
      const dlgMid = await visitLook();

      // Poem kept one line per block (including 5-char "Salt.") -> all consecutive lines, no stanza gap between lines
      window.AX.store.set('last.reader', 't-poem-1', { immediate: true });
      const poem = await visitLook();

      // Scanned picture-only PDF -> falls back to Divine Comedy, never shows app notice
      window.AX.store.set('last.reader', 't-scan-1', { immediate: true });
      const scan = await visitLook();

      // Book still being read in (filled < 1) -> falls back to Divine Comedy
      window.AX.store.set('last.reader', 't-reading-in-1', { immediate: true });
      const readingIn = await visitLook();

      return { dlgStart, dlgMid, poem, scan, readingIn };
    } finally {
      A.loadText = origLoadText;
      A.loadWorkTexts = origLoadWorkTexts;
      A.works.length = 0; A.works.push(...savedWorks);
      A.texts.length = 0; A.texts.push(...savedTexts);
      A.annotations.length = 0; A.annotations.push(...savedAnns);
      A.reindex();
    }
  });

  equal(fidelity.dlgStart.spans.slice(0, 5), [
    '“Did the ferry come?”',
    '“No.”',
    '“Not at all?”',
    '“Not once.”',
    'The keeper shut the ledger and laid the brass key beside the lamp.',
  ], 'dialogue keeps every consecutive short paragraph without omission');
  equal(fidelity.dlgStart.marks, [], 'dialogue without user annotation has no invented mark');
  equal(fidelity.dlgMid.spans.slice(0, 2), ['“No.”', '“Not at all?”'], 'saved place on a short paragraph starts at that exact short paragraph');
  equal(fidelity.dlgMid.marks, ['The keeper shut the ledger'], 'real user annotation near the top is highlighted');
  equal(fidelity.poem.spans, ['Salt.', 'Gray water.', 'A bell rings from the outer shoal,', 'And the tide turns.'], 'poem one-line-per-block keeps short lines consecutively without blank gaps');
  equal(fidelity.poem.marks, [], 'poem without user annotation has no invented mark');
  ok(fidelity.scan.footBook === 'The Divine Comedy' && !fidelity.scan.spans.join(' ').includes('scanned pages'), `picture-only PDF must fall back to Divine Comedy, never app notice: ${JSON.stringify(fidelity.scan)}`);
  ok(fidelity.readingIn.footBook === 'The Divine Comedy', `book still being read in must fall back to Divine Comedy: ${JSON.stringify(fidelity.readingIn)}`);

  // 4. Low/narrow laptop viewport (1024x677): sample line in Look preview stands whole (never clipped vertically) and On your page clears the title.
  const lowPage = await t.page(book, { w: 1024, h: 677, ready: '.book .blk', query: '?theme=proof&light=night&nohint' });
  await go(lowPage, '#settings/look');
  await lowPage.waitForSelector('.look-lectern .look-words > span');
  for (const theme of ['mordant', 'proof', 'legenda', 'glossa', 'zwischenraum', 'habitus', 'engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration']) {
    const light = theme === 'proof' || theme === 'lucubration' ? 'night' : 'day';
    await lowPage.evaluate(([th, lt]) => {
      window.AX.userSetTheme(th, { quiet: true });
      window.AX.setLight(lt, { transient: true });
    }, [theme, light]);
    await lowPage.waitForFunction((th) => document.documentElement.dataset.theme === th, theme, { timeout: 8000 });
    await lowPage.waitForTimeout(140);
    const low = await lowPage.evaluate(() => {
      const lec = document.querySelector('.look-lectern');
      const body = lec.querySelector('.look-body');
      const words = lec.querySelector('.look-words');
      const title = lec.querySelector('.look-head b');
      const tryBtn = lec.querySelector('.look-try');
      const foot = lec.querySelector('.look-foot');
      const br = body.getBoundingClientRect();
      const wr = words.getBoundingClientRect();
      const tr = title.getBoundingClientRect();
      const brTry = tryBtn.getBoundingClientRect();
      const fr = foot.getBoundingClientRect();
      const lr = lec.getBoundingClientRect();
      const visBottom = Math.min(br.bottom, wr.bottom);
      let clipped = false;
      const seenTops = [];
      const rg = document.createRange();
      const tw = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
      for (let n; (n = tw.nextNode());) {
        if (!n.nodeValue.trim()) continue;
        rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) {
          if (r.width < 1 || r.height < 1) continue;
          if (r.top < visBottom - 1 && r.bottom > visBottom + 1.5) clipped = true;
          if (r.bottom <= visBottom + 1.5 && !seenTops.some((y) => Math.abs(y - r.top) < 8)) seenTops.push(r.top);
        }
      }
      const tryOverlapsTitle = brTry.right > tr.left + 1 && brTry.left < tr.right - 1 && brTry.bottom > tr.top + 1 && brTry.top < tr.bottom - 1;
      return {
        lines: seenTops.length,
        clipped,
        tryOverlapsTitle,
        footFits: fr.bottom <= lr.bottom + 1,
        bodyH: Math.round(br.height),
      };
    });
    ok(low.lines >= 1, `${theme} 1024x677: at least one whole sample line stands visible (${JSON.stringify(low)})`);
    ok(!low.clipped, `${theme} 1024x677: sample line is whole, not clipped (${JSON.stringify(low)})`);
    ok(!low.tryOverlapsTitle, `${theme} 1024x677: On your page clears theme title (${JSON.stringify(low)})`);
    ok(low.footFits, `${theme} 1024x677: foot fits inside lectern (${JSON.stringify(low)})`);
  }
});

await t.finish();
