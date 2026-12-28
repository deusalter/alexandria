// Explain in the Reader on Moby-Dick: brief explanation, More expanded, and put away as a quiet sign.
// In Proof (and 1920x1080), uses facing pages at size 20; in scrolled reading, uses the wide left margin.
export default async ({ page, shot, theme, place }) => {
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
          { id: 'claude', name: 'Claude Code', installed: true },
          { id: 'codex', name: 'Codex', installed: false },
          { id: 'antigravity', name: 'Antigravity', installed: false },
        ]),
    }),
  );

  const right = place.includes('right');
  let turnCount = 0;
  const thinking = Promise.withResolvers();
  await page.route('**/api/summon', async (route) => {
    await thinking.promise;
    turnCount += 1;
    const body = route.request().postDataJSON?.() || {};
    const depth = body?.explain?.depth || 'brief';
    const text = right
      ? depth === 'more'
        ? 'They stand as close to the water as they can without falling in. Ishmael sees his own longing in that small detail.'
        : 'The men are staring out to sea. Ishmael calls them water-gazers because the ocean draws them away from their ordinary work.'
      : depth === 'more'
      ? 'He keeps stopping outside coffin shops and following funerals. Those are the signs he watches for. When he catches himself doing it, he knows it is time to get aboard a ship.'
      : 'Ishmael goes to sea when he feels low. He calls it “November in my soul” because the gloom is inside him, whatever the weather outside.';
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
    if (!await page.locator('.book.turned').count()) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned .blk');
    await page.evaluate(() => document.fonts.ready);
  }

  await page.evaluate(async right => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const el = document.querySelector(right ? '[data-block="t-moby-dick-1:2"]' : '[data-block="t-moby-dick-1:1"]');
    const needle = right ? 'water-gazers' : 'whenever it is a damp, drizzly November in my soul';
    const start = Math.max(0, el._text.indexOf(needle));
    const end = start > 0 ? start + needle.length : Math.min(el._text.length, 68);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(rangeOf(el, start, end));
  }, right);

  await page.waitForSelector('.selbar:not([hidden]) button:text-is("Explain")');
  await shot('0-chosen');
  // Hold the last event until the first words have been photographed.
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const response = await send(...args);
      if (!response.url.endsWith('/api/summon')) return response;
      window.fetch = send;
      const frames = await response.text();
      const end = frames.indexOf('event: done');
      const encode = value => new TextEncoder().encode(value);
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encode(frames.slice(0, end)));
          window.finishExplanation = () => {
            controller.enqueue(encode(frames.slice(end)));
            controller.close();
          };
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  await page.click('.selbar button:text-is("Explain")');
  await page.waitForSelector('.ex-turn .ans-pulse');
  await shot('thinking');
  thinking.resolve();
  await page.waitForSelector(':is(.ex-leaf, .ex-card) .ex-turn p');
  await shot('writing');
  await page.evaluate(() => window.finishExplanation());
  await page.waitForSelector(':is(.ex-leaf, .ex-card) .ex-more');
  await shot('1-brief');

  await page.click(':is(.ex-leaf, .ex-card) .ex-more');
  await page.waitForSelector(':is(.ex-leaf, .ex-card) .ex-turn[data-depth="more"] p');
  await shot('2-more');

  await page.keyboard.press('Escape');
  await page.waitForSelector('.ex-sign .ex-sign-btn');
};
