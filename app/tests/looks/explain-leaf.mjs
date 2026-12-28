// Explain in the Reader on Moby-Dick: brief explanation, More expanded, and put away as a quiet sign.
// In Proof (and 1920x1080), uses facing pages at size 20; in scrolled reading, uses the wide left margin.
export default async ({ page, shot, theme }) => {
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        agents: [
          { id: 'claude', name: 'Claude Code', installed: true },
          { id: 'codex', name: 'Codex', installed: false },
          { id: 'antigravity', name: 'Antigravity', installed: false },
        ],
        chosen: ['claude'],
        default: 'claude',
      }),
    }),
  );

  let turnCount = 0;
  await page.route('**/api/summon', (route) => {
    turnCount += 1;
    const body = route.request().postDataJSON?.() || {};
    const depth = body?.explain?.depth || 'brief';
    const text = depth === 'more'
      ? 'Melville builds this opening sentence out of two contrasting impulses: a dry, almost clinical self-diagnosis (“a damp, drizzly November in my soul”) paired with the physical compulsion of stepping off land into the sea.\n\nNotice how Ishmael delays naming his restlessness as grief or despair, instead describing concrete symptoms—pausing before coffin warehouses and bringing up the rear of every funeral—so the ocean reads less like an adventure than a way of staying alive.'
      : 'Ishmael introduces himself by a name he asks you to call him and explains why he goes to sea whenever melancholy overtakes him. Having no money and nothing holding him ashore, he treats sailing as his cure for what he calls “a damp, drizzly November in my soul.”';
    const turnId = `turn-${turnCount * 2}`;
    const thread = {
      id: 's-look-explain',
      kind: 'explain',
      agent: 'claude',
      date: '2026-12-28',
      anchor: body.anchor || { textId: 't-moby-dick-1', block: 't-moby-dick-1:1' },
      explain: { workId: 'w-moby-dick', wholePage: false },
      prompt: 'Explain this passage',
      response: [text],
      turns: [
        { id: 'turn-1', by: 'you', depth: 'brief', text: 'Explain this passage', status: 'done' },
        { id: turnId, by: 'claude', depth, text, status: 'done', knows: { workId: 'w-moby-dick', summary: 'this chapter, the story so far', items: [{ kind: 'chapter', part: 'a', ref: 't-moby-dick-1', label: 'Chapter 1. Loomings', href: '#reader/t-moby-dick-1' }, { kind: 'story', part: 'c', ref: 'kind:story', label: 'The story so far', href: null }] } },
      ],
    };
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: 's-look-explain', turnId, agent: 'claude' })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn: thread.turns[1], knows: thread.turns[1].knows })}\n\n`,
    ].join('');
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  await page.waitForSelector('.book .blk');
  if (theme === 'proof') {
    await page.evaluate(() => {
      localStorage.setItem('alexandria.type', JSON.stringify({ turned: true, size: 20 }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.turned .blk');
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 250))));
  }

  await page.evaluate(async () => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const el = document.querySelector('[data-block="t-moby-dick-1:1"]') || document.querySelector('.book .blk');
    const needle = 'whenever it is a damp, drizzly November in my soul';
    const start = Math.max(0, el._text.indexOf(needle));
    const end = start > 0 ? start + needle.length : Math.min(el._text.length, 68);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(rangeOf(el, start, end));
  });

  await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
  await page.click('.selbar button:text-is("Explain")');
  await page.waitForSelector(':is(.ex-leaf, .ex-card) .ex-turn p');
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 280))));
  await shot('1-brief');

  await page.click(':is(.ex-leaf, .ex-card) .ex-more');
  await page.waitForSelector(':is(.ex-leaf, .ex-card) .ex-turn[data-depth="more"] p');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 220)));
  await shot('2-more');

  await page.keyboard.press('Escape');
  await page.waitForSelector('.ex-sign .ex-sign-btn');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
};
