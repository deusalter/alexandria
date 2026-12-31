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
  const aligned = () => p.evaluate(() => [...document.querySelectorAll('.set-look .set-together')].every(group => {
    const tops = [...group.children].map(el => el.offsetTop);
    return Math.max(...tops) - Math.min(...tops) < 8;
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
      const wrapped = groups.some(g => {
        const tops = [...g.children].map(el => el.getBoundingClientRect().top);
        return Math.max(...tops) - Math.min(...tops) >= 8;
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

await check('Settings Agents shows last-known rows at once and updates versions quietly without shifting Private or Sent', async () => {
  const p = await t.page('#settings/agents', { ready: '.set-agents .set-rule svg', query: '?theme=mordant&light=day&nohint' });
  await p.setViewportSize({ width: 1920, height: 1080 });
  let releaseProbe = null;
  let holdProbe = false;
  let mockList = [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4', models: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }] },
    { id: 'codex', installed: true, signedIn: true, version: '0.118.0', models: [] },
    { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
  ];
  await p.route('**/api/agents**', async (r) => {
    if (holdProbe) await new Promise((resolve) => { releaseProbe = resolve; });
    await r.fulfill({ json: mockList });
  });
  await p.route('**/api/mcp/external**', (r) => r.fulfill({
    json: {
      available: true,
      readable: { summary: '3 books, 2 notes' },
      agents: [
        { id: 'claude', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'codex', installed: true, connected: false, scope: 'off', projects: [] },
        { id: 'antigravity', installed: false, connected: false, scope: 'off', projects: [] },
      ],
    },
  }));

  // First visit populates last-known agents and commits default taken agents.
  await go(p, '#settings/look');
  await p.waitForSelector('.set-look');
  await go(p, '#settings/agents');
  await p.waitForSelector('.set-lines[data-probed="true"] .set-agent[data-agent="claude"]:not([hidden])');
  await p.waitForFunction(() => document.querySelector('.own-reads span')?.textContent?.includes('3 books'));

  const measure = () => p.evaluate(() => {
    const topOf = (name) => {
      const row = [...document.querySelectorAll('.set-line')].find((el) => el.querySelector('.set-name')?.textContent === name);
      return row ? Math.round(row.getBoundingClientRect().top) : null;
    };
    const visibleAgents = [...document.querySelectorAll('.set-agent:not([hidden])')].map((el) => ({
      id: el.dataset.agent,
      name: el.querySelector('.set-name')?.textContent?.trim(),
      use: el.querySelector('.ag-use')?.textContent?.trim(),
      pressed: el.querySelector('.ag-use')?.getAttribute('aria-pressed'),
      soft: el.querySelector('.set-soft')?.textContent?.trim(),
      ownChoice: el.querySelector('.choice [aria-checked="true"]')?.textContent?.trim() || null,
    }));
    return {
      probed: document.querySelector('.set-lines')?.dataset.probed,
      ownVisible: !document.querySelector('.own-line')?.hidden,
      ownSummary: document.querySelector('.own-reads span')?.textContent?.trim() || '',
      visibleAgents,
      privateTop: topOf('Private'),
      sentTop: topOf('Sent'),
      writingTop: topOf('While you write'),
      activeAgent: document.activeElement?.classList.contains('ag-use') ? document.activeElement.dataset.agent : null,
    };
  });

  // Reload while holding the slow version probe and returning newer versions when released.
  mockList = [
    { id: 'claude', installed: true, signedIn: true, version: '2.2.0', models: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }] },
    { id: 'codex', installed: true, signedIn: true, version: '0.120.0', models: [] },
    { id: 'antigravity', installed: false, signedIn: false, version: null, models: [] },
  ];
  holdProbe = true;
  releaseProbe = null;
  await p.reload();
  await p.waitForSelector('.set-agent[data-agent="claude"]:not([hidden])');
  await p.waitForFunction(() => document.querySelector('.own-reads span')?.textContent?.includes('3 books'));
  await p.locator('.ag-use[data-agent="claude"]').focus();

  const before = await measure();
  equal(before.probed, 'false', 'probe is still in flight');
  equal(before.ownVisible, true, 'own-windows question is shown with rows immediately below it');
  equal(before.ownSummary, '3 books, 2 notes', 'own-windows summary stands immediately');
  equal(
    before.visibleAgents.map((a) => [a.id, a.use, a.pressed, a.soft, a.ownChoice]),
    [
      ['claude', 'Using', 'true', '2.1.4', 'Off'],
      ['codex', 'Using', 'true', '0.118.0', 'Off'],
    ],
    'last-known agent rows stand immediately before the version probe finishes',
  );
  equal(before.activeAgent, 'claude', 'focus rests on Claude Code toggle');

  // Release the slow probe: versions update quietly, focus stays, and nothing below moves.
  holdProbe = false;
  releaseProbe?.();
  await p.waitForSelector('.set-lines[data-probed="true"]');
  const after = await measure();
  equal(
    after.visibleAgents.map((a) => [a.id, a.use, a.pressed, a.soft, a.ownChoice]),
    [
      ['claude', 'Using', 'true', '2.2.0', 'Off'],
      ['codex', 'Using', 'true', '0.120.0', 'Off'],
    ],
    'versions update quietly when the probe answers',
  );
  equal(after.activeAgent, 'claude', 'keyboard focus stays on the toggle while versions update');
  ok(Math.abs(after.privateTop - before.privateTop) <= 1, `Private must not shift (${before.privateTop} -> ${after.privateTop})`);
  ok(Math.abs(after.sentTop - before.sentTop) <= 1, `Sent must not shift (${before.sentTop} -> ${after.sentTop})`);
  if (before.writingTop != null && after.writingTop != null) {
    ok(Math.abs(after.writingTop - before.writingTop) <= 1, `While you write must not shift (${before.writingTop} -> ${after.writingTop})`);
  }
});

await t.finish();
