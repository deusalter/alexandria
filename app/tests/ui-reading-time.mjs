import { openReader, equal, ok } from './helpers/reader.mjs';
import { prepare } from './looks/reading-time.mjs';

const t = await openReader(), { check } = t.runner;
prepare(t.dir);
const chapter = '#reader/t-moby-dick-42';
await check('time beside the place uses only this book, cycles by keyboard and can be put away', async () => {
  const p = await t.page(chapter);
  const text = () => p.textContent('.read-time');
  ok((await text()).endsWith('in this chapter'), await text());
  // When both chapter pages and chapter time are known, they combine into one phrase without repeating "left in this chapter"
  if (await p.locator('.read-time[data-merged]').count()) {
    ok(/\d+\s+pages?,\s+.+left in this chapter$/.test(await text()), 'merged pages + time: ' + await text());
    equal(await p.locator('.read-left:visible').count(), 0, 'separate chapter remainder hidden when merged');
  }
  await p.focus('.read-time');
  await p.keyboard.press('Enter');
  ok((await text()).endsWith('in this book'), await text());
  await p.keyboard.press('Space');
  ok((await text()).endsWith('on this page'), await text());
  await p.click('.read-time');
  equal(await p.locator('.read-door .read-year').count(), 1, 'time left and Your reading share one door');
  await p.keyboard.press('y');
  await p.click('[data-k="time"]');
  await p.keyboard.press('Escape');
  equal(await p.locator('.read-time').count(), 0, 'hidden');
  equal(await p.locator('.read-door .read-year.is-alone').count(), 1, 'door to Your reading stays when time left is hidden');
  await p.keyboard.press('y');
  await p.click('[data-k="time"]');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.read-time');
});
for (const [w, turned] of [[1150, false], [960, true], [2200, true]]) {
  await check('words actually in sight, width ' + w, async () => {
    const p = await t.page(chapter, { w, h: 930 });
    const result = await p.evaluate(async turned => {
      const { inSight } = await import('/ui/reader/in-sight.js');
      const { wordsAt } = await import('/ui/studio/count.js');
      const { rangeOf, headOf } = await import('/ui/reader/offsets.js');
      const f = AX.state.page.flow;
      f.setType({ turned });
      const frame = () => new Promise(requestAnimationFrame);
      await frame(); await frame();
      await f.turn(1); await frame(); await frame();
      const P = f.active, s = (turned ? P.col : document.querySelector('.page-run')).getBoundingClientRect();
      const actual = inSight(f, s);
      // A slower independent census. Look at every word, including each half of a broken paragraph.
      let from, to, length = 0, marked;
      for (const { el, b } of P.blocks.values()) for (const w of wordsAt(el._text || '')) {
        const r = headOf(rangeOf(el, w.at, w.at + 1)), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
        if (x >= s.left && x <= s.right && y >= s.top && y <= s.bottom) { from ??= length; to = length + 1; marked ??= b.id; }
        length++;
      }
      // Making a mark sets a paragraph anew, keeping the same entry in the map.
      const item = P.blocks.get(marked), old = item.el;
      f.replaceBlock(P, marked);
      if (item.el === old) throw new Error('Expected a new paragraph');
      return { actual, after: inSight(f, s), expected: { chapter: P.id, from, to, length }, spread: f.geo.spread };
    }, turned);
    equal(result.spread, w === 2200, 'facing pages');
    ok(result.expected.from > 0 && result.expected.to < result.expected.length, JSON.stringify(result));
    equal(result.actual, result.expected, 'word range');
    equal(result.after, result.expected, 'word range after marking');
  });
}
await check('idle threshold scales with spread size and pace, never under two minutes, and stops pulsing when away', async () => {
  const p = await t.page(chapter);
  const limits = await p.evaluate(async () => {
    const { idleLimit } = await import('/ui/reader/pace.js');
    return {
      shortPage: idleLimit(200, 220, 'read'),
      slowSpread: idleLimit(650, 80, 'read'),
      fastSpread: idleLimit(650, 300, 'read'),
      listening: idleLimit(200, 220, 'listen'),
    };
  });
  equal(limits.shortPage, 120_000, 'never under two minutes');
  ok(limits.slowSpread > 600_000, 'slow reader on large spread gets >10 min: ' + limits.slowSpread);
  ok(limits.fastSpread > 120_000 && limits.fastSpread < limits.slowSpread, 'scales with pace');
  equal(limits.listening, Infinity, 'listening aloud never idles');

  // Verify live pace.js behavior with a paused fake clock installed BEFORE mount so setInterval uses fake time.
  const p2 = await t.page(chapter, { init: () => {
    window.__clockCalls = [];
    window.__clockPace = null;
    window.__paceTicks = 0;
    const origSI = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...a) => {
      if (ms === 5000 && typeof fn === 'function') {
        return origSI((...x) => { window.__paceTicks++; return fn(...x); }, ms, ...a);
      }
      return origSI(fn, ms, ...a);
    };
    const orig = window.fetch;
    window.fetch = async (u, o) => {
      const res = await orig.call(window, u, o);
      if (String(u?.url ?? u).includes('/api/reading/clock') && o?.body) {
        try {
          window.__clockCalls.push(JSON.parse(o.body));
          const ans = await res.clone().json();
          if (ans?.pace) window.__clockPace = ans.pace;
        } catch {}
      }
      return res;
    };
  } });
  await p2.clock.install({ time: new Date('2026-12-26T20:00:00Z') });
  await p2.clock.pauseAt(new Date('2026-12-26T20:00:05Z'));
  await p2.reload();
  await p2.waitForSelector('.book .blk');
  await p2.evaluate(() => document.fonts.ready);
  const waitClock = async (pred, msg) => {
    for (let i = 0; i < 40; i++) {
      const calls = await p2.evaluate(() => window.__clockCalls.slice());
      if (pred(calls)) return calls;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error(msg + ': ' + JSON.stringify(await p2.evaluate(() => window.__clockCalls.slice(-6))));
  };
  await p2.clock.runFor(1000);
  await waitClock(cs => cs.some(c => c.event === 'focus'), 'initial focus');
  // Let any initial post-mount layout settle finish its debounce before measuring the idle window.
  await p2.clock.runFor(500);
  // Find the exact threshold for the currently visible words at the reader's own pace (at least 120s).
  const thresholdMs = await p2.evaluate(async () => {
    const { idleLimit } = await import('/ui/reader/pace.js');
    const last = window.__clockCalls.findLast(c => c.view);
    const words = last?.view ? last.view.to - last.view.from : 200;
    return idleLimit(words, window.__clockPace, 'read');
  });
  ok(thresholdMs >= 120_000, 'threshold never under two minutes: ' + thresholdMs);
  await p2.evaluate(() => { window.__clockCalls.length = 0; });
  // Advance in steps up to just under threshold: pulses still fire while within threshold.
  await p2.clock.fastForward(Math.floor(thresholdMs / 2));
  // On a slow machine the page may still be settling at that very tick, which then passes in silence: the next one pulses.
  const pulsed = () => p2.evaluate(() => window.__clockCalls.some(c => c.event === 'pulse'));
  let more = 0;
  for (let i = 0; i < 20 && !await pulsed(); i++) { await new Promise(r => setTimeout(r, 50)); if (i % 5 === 4) { more += 5000; await p2.clock.runFor(5000); } }
  await waitClock(cs => cs.some(c => c.event === 'pulse'), 'pulses while active within threshold');
  await p2.clock.fastForward(thresholdMs - Math.floor(thresholdMs / 2) - 10_000 - more);
  // Advance past threshold with zero input: emits idle blur and then stops pulsing.
  await p2.clock.fastForward(20_000);
  const afterIdle = await waitClock(
    cs => cs.some(c => c.event === 'blur' && c.idle >= Math.floor(thresholdMs / 1000)),
    'emits idle blur with elapsed seconds since last sign',
  );
  const idleBlur = afterIdle.find(c => c.event === 'blur' && c.idle >= Math.floor(thresholdMs / 1000));
  const blurIdx = afterIdle.indexOf(idleBlur);
  equal(afterIdle.slice(blurIdx + 1).filter(c => c.event === 'pulse').length, 0, 'no pulses after idle blur');
  // Advance another 30s while still idle: remains completely silent (zero pulses AND zero 5s interval wakeups).
  const countAtBlur = afterIdle.length;
  await p2.evaluate(() => { window.__paceTicks = 0; });
  await p2.clock.fastForward(30_000);
  await new Promise(r => setTimeout(r, 150));
  equal(await p2.evaluate(() => window.__clockCalls.length), countAtBlur, 'remains completely silent while idle');
  equal(await p2.evaluate(() => window.__paceTicks), 0, 'zero 5s interval wakeups while idle');
  // Turning the page counts as reading and resumes immediately.
  await p2.evaluate(() => { window.__clockCalls.length = 0; });
  await p2.keyboard.press('ArrowRight');
  await p2.clock.runFor(1000);
  await waitClock(cs => cs.some(c => c.event === 'focus' || c.event === 'move'), 'page turn resumes clock');
  // Blurring the window also stops the 5s interval completely until focus returns.
  await p2.evaluate(() => { window.dispatchEvent(new Event('blur')); window.__paceTicks = 0; window.__clockCalls.length = 0; });
  await p2.clock.fastForward(30_000);
  await new Promise(r => setTimeout(r, 150));
  equal(await p2.evaluate(() => window.__paceTicks), 0, 'zero 5s interval wakeups while blurred');
  equal(await p2.evaluate(() => window.__clockCalls.filter(c => c.event === 'pulse').length), 0, 'no pulses while blurred');
});
await check('one choice stops the clock across windows', async () => {
  const p = await t.page('#settings/archive', { ready: '[aria-label="Reading time"]' });
  const choice = p.locator('[aria-label="Reading time"]');
  await choice.getByText('Do not keep', { exact: true }).click();
  await choice.locator('[aria-checked=true][data-id=no]').waitFor();
  const other = await t.page(chapter);
  const off = await other.evaluate(async () => (await import('/ui/js/archive.js')).api('POST', '/api/reading/clock', { event: 'focus' }));
  equal(off, { off: true }, 'no clock');
  equal(await other.locator('.read-time').count(), 0, 'no pace');
  equal(await other.locator('.read-door').count(), 0, 'no door when recording is off');
});
await t.finish();
